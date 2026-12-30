#!/usr/bin/env node
'use strict';

const readline = require('readline/promises');
const { stdin: input, stdout: output } = require('process');
const path = require('path');

const {
  G3QClient,
  normalizeMobile,
  maskMobile,
  isValidMobile,
  isValidDateYmd,
  buildAccountCookieBundle,
} = require('./lib/g3qClient');
const { createStorage } = require('./lib/storage');
const { ProxyManager } = require('./lib/proxyManager');
const { runAutoQuiz } = require('./lib/quizRunner');
const { generateRandomProfile } = require('./lib/randomProfile');

async function promptNonEmpty(rl, label, defaultVal = '') {
  while (true) {
    const suffix = defaultVal ? ` [${defaultVal}]` : '';
    const ans = (await rl.question(`${label}${suffix}: `)).trim();
    const val = ans || defaultVal;
    if (val) return val;
    console.log('  Value cannot be empty. Please try again.');
  }
}

async function promptChoiceFromList(rl, title, items, formatItem) {
  console.log(`\n${title}`);
  items.forEach((item, idx) => {
    console.log(`  [${idx + 1}] ${formatItem(item)}`);
  });
  while (true) {
    const raw = (await rl.question(`Enter number (1-${items.length}) [1]: `)).trim();
    const num = raw === '' ? 1 : Number(raw);
    if (Number.isInteger(num) && num >= 1 && num <= items.length) {
      return items[num - 1];
    }
    console.log('  Invalid selection.');
  }
}

async function runCli() {
  const rl = readline.createInterface({ input, output });
  let proxyManagerRef = null;
  const storage = createStorage(path.join(__dirname, 'data'), {
    isEphemeralFn: () => Boolean(proxyManagerRef?.settings?.ephemeralAccountMode ?? true),
  });
  storage.ensureDirsSync();
  proxyManagerRef = new ProxyManager({
    dataDir: storage.dataDir,
    vault: storage.vault,
    atomicWriteFile: storage.atomicWriteFile,
  });
  await proxyManagerRef.ensureLoaded();
  const client = new G3QClient({ proxyManager: proxyManagerRef });

  const proxySummary = proxyManagerRef.getPublicSummary();
  console.log('\n==============================================================');
  console.log('  QUESTION MAKER CLI — Secure Proxy + Fresh FP + Question Saver');
  console.log('==============================================================');
  console.log(
    `  Proxies: ${proxySummary.count} (${proxySummary.settings.rotationMode}) | Strict IP Block: ${proxySummary.settings.strictProxyOnly ? 'ON' : 'OFF'} | Ephemeral: ${proxySummary.settings.ephemeralAccountMode ? 'ON' : 'OFF'}`
  );
  console.log('==============================================================\n');

  try {
    let mobile = '';
    while (true) {
      const raw = await rl.question('Enter 10-digit mobile number: ');
      const norm = normalizeMobile(raw);
      if (isValidMobile(norm)) {
        mobile = norm;
        break;
      }
      console.log('  Invalid 10-digit mobile number. Try again.');
    }

    const initialUsage = await storage.getNumberUsage(mobile);
    console.log(
      `Usage (${maskMobile(mobile)}): ${initialUsage.deleteCount}/${initialUsage.maxDeletes} deletes used (${initialUsage.remainingDeletes} left) • ${initialUsage.playCount} quizzes played`
    );

    let keepPlayingSameNumber = true;
    while (keepPlayingSameNumber) {
      keepPlayingSameNumber = false;
      const usageBeforeCycle = await storage.getNumberUsage(mobile);

      console.log(`\nRequesting OTP for ${maskMobile(mobile)} with fresh synthetic fingerprint...`);
      let otpSession = await client.requestOtp(mobile);
      console.log(
        `  ${otpSession.message} (${otpSession.case === 'signup' ? 'New Number -> Sign Up' : 'Existing -> Login'}) [FP: ${otpSession.device.fingerprint.slice(0, 8)}...]${otpSession.proxyUsed ? ` [Via: ${otpSession.proxyUsed}]` : ''}`
      );

      let verifyRes = null;
      while (true) {
        const otp = (await rl.question('Enter SMS OTP (or type "r" to resend): ')).trim();
        if (otp.toLowerCase() === 'r') {
          otpSession = await client.requestOtp(mobile);
          console.log(`  ${otpSession.message} [New FP: ${otpSession.device.fingerprint.slice(0, 8)}...]`);
          continue;
        }
        try {
          verifyRes = await client.verifyOtp({
            otpToken: otpSession.otpToken,
            otp,
            device: otpSession.device,
          });
          break;
        } catch (err) {
          console.log(`  OTP error: ${err.message}`);
        }
      }

      let token = verifyRes.token || null;
      let user = verifyRes.user || null;
      let authCookies = Array.isArray(verifyRes.setCookies) ? verifyRes.setCookies : [];

      if (verifyRes.needsSignup || !token) {
        console.log('\nOTP verified! This is a new number — Sign Up details:');
        const roleChoice = (
          await rl.question(
            'Account Type — [1] Citizen  [2] College Student  [3] School Student  [4] Random Category [4]: '
          )
        ).trim();
        let role =
          roleChoice === '1'
            ? 'citizen'
            : roleChoice === '2'
            ? 'college'
            : roleChoice === '3'
            ? 'student'
            : 'any';

        let useRandom = role === 'any';
        if (!useRandom) {
          const autoQ = (await rl.question(`Generate random details for ${role}? (Y/n) [Y]: `)).trim().toLowerCase();
          useRandom = autoQ !== 'n' && autoQ !== 'no';
        }

        let fullName = '';
        let surname = '';
        let dateOfBirth = '';
        let gender = 'MALE';
        let grade = '';
        let districtId = null;
        let talukaId = null;
        let instituteId = null;

        if (useRandom) {
          while (true) {
            const profile = await generateRandomProfile({ g3qClient: client, role });
            console.log('\n  Generated Random Sign Up Profile:');
            console.log(`    Category:  ${profile.role}`);
            console.log(`    Name:      ${profile.fullName}${profile.surname ? ' ' + profile.surname : ''}`);
            console.log(`    Gender:    ${profile.gender}`);
            console.log(`    DOB:       ${profile.dateOfBirth}`);
            if (profile.grade) console.log(`    Standard:  ${profile.grade}`);
            console.log(`    District:  ${profile.districtName} (ID: ${profile.districtId})`);
            console.log(`    Taluka:    ${profile.talukaName} (ID: ${profile.talukaId})`);
            if (profile.instituteId) {
              console.log(`    Institute: ${profile.instituteName} (ID: ${profile.instituteId})`);
            }
            const confirm = (
              await rl.question('  Use these details? [Y]es / [r]e-roll / [m]anual [Y]: ')
            )
              .trim()
              .toLowerCase();
            if (confirm === 'r') continue;
            if (confirm === 'm') {
              role = profile.role;
              useRandom = false;
              break;
            }
            role = profile.role;
            fullName = profile.role === 'citizen' ? profile.name : profile.fullName;
            surname = profile.surname || '';
            dateOfBirth = profile.dateOfBirth;
            gender = profile.gender;
            grade = profile.grade || '';
            districtId = profile.districtId;
            talukaId = profile.talukaId;
            instituteId = profile.instituteId;
            break;
          }
        }

        if (!useRandom) {
          if (role === 'any') role = 'citizen';
          fullName = await promptNonEmpty(rl, 'Full Name');
          surname = role === 'citizen' ? (await rl.question('Surname (optional): ')).trim() : '';

          const defaultDob = role === 'student' ? '2009-04-03' : role === 'college' ? '2004-04-04' : '2002-01-01';
          while (true) {
            const dobInput = await promptNonEmpty(rl, 'Date of Birth (YYYY-MM-DD)', defaultDob);
            if (isValidDateYmd(dobInput)) {
              dateOfBirth = dobInput;
              break;
            }
            console.log('  Invalid date format. Use YYYY-MM-DD (e.g. 2002-01-01).');
          }

          while (true) {
            const g = (await promptNonEmpty(rl, 'Gender (MALE / FEMALE / OTHER)', 'MALE')).toUpperCase();
            if (['MALE', 'FEMALE', 'OTHER'].includes(g)) {
              gender = g;
              break;
            }
            console.log('  Enter MALE, FEMALE, or OTHER.');
          }

          if (role === 'student') {
            while (true) {
              const gr = await promptNonEmpty(rl, 'Standard (9, 10, 11, or 12)', '10');
              if (['9', '10', '11', '12'].includes(gr)) {
                grade = gr;
                break;
              }
              console.log('  Standard must be 9, 10, 11, or 12.');
            }
          }

          const distData = await client.getDistricts('en');
          const districts = distData.districts || [];
          const selectedDist = await promptChoiceFromList(
            rl,
            'Select District:',
            districts,
            (d) => `${d.nameEn || d.name} (ID: ${d.id})`
          );
          const selectedTaluka = await promptChoiceFromList(
            rl,
            `Select Taluka in ${selectedDist.nameEn || selectedDist.name}:`,
            selectedDist.talukas || [],
            (t) => `${t.nameEn || t.name} (ID: ${t.id})`
          );
          districtId = selectedDist.id;
          talukaId = selectedTaluka.id;

          if (role === 'college' || role === 'student') {
            const kind = role === 'college' ? 'colleges' : 'schools';
            const q = (await rl.question(`Search ${role} name (leave blank to list in area): `)).trim();
            let institutes = [];
            if (q.length >= 2) {
              const searchRes = await client.searchInstitutes(kind, q, 40);
              institutes = searchRes.items || [];
            }
            if (institutes.length === 0) {
              const areaRes =
                role === 'college'
                  ? await client.getCollegesByDistrict(selectedDist.id)
                  : await client.getSchoolsByTaluka(selectedDist.id, selectedTaluka.id);
              institutes = areaRes.items || [];
            }
            if (institutes.length === 0) {
              throw new Error(`No ${kind} found for that query/area.`);
            }
            const pickedInst = await promptChoiceFromList(
              rl,
              `Select ${role === 'college' ? 'College' : 'School'}:`,
              institutes.slice(0, 40),
              (inst) => `${inst.name} (ID: ${inst.id})`
            );
            instituteId = pickedInst.id;
          }
        }

        let regRes;
        if (role === 'college' || role === 'student') {
          regRes = await client.registerRoster({
            otpToken: verifyRes.otpToken,
            role,
            fullName,
            dateOfBirth,
            gender,
            grade,
            districtId,
            talukaId,
            instituteId,
            device: verifyRes.device,
          });
        } else {
          regRes = await client.registerCitizen({
            otpToken: verifyRes.otpToken,
            name: fullName,
            surname,
            dateOfBirth,
            gender,
            districtId,
            talukaId,
            device: verifyRes.device,
          });
        }

        token = regRes.token;
        user = regRes.user;
        if (Array.isArray(regRes?.setCookies) && regRes.setCookies.length > 0) {
          authCookies = regRes.setCookies;
        }
      }

      await Promise.all([
        client.enrollDevice(token, verifyRes.device),
        storage.saveAccount({ token, user, mobile, device: verifyRes.device, cookies: authCookies }),
      ]);
      const cookieBundle = buildAccountCookieBundle({ token, user, setCookies: authCookies });
      console.log(`\nAuthenticated as: ${user?.name || 'Candidate'} (${user?.role || 'citizen'})`);
      if (cookieBundle?.cookieString) {
        console.log(`  Session Cookie (to open account): ${cookieBundle.cookieString}`);
      }

      const langInput = (await rl.question('Quiz language (en / gu / hi) [en]: ')).trim().toLowerCase();
      const language = ['en', 'gu', 'hi'].includes(langInput) ? langInput : 'en';

      const pacingInput = (await rl.question('Pacing mode (fast / safe50s) [fast]: ')).trim().toLowerCase();
      const pacingMode = pacingInput === 'safe50s' ? 'safe50s' : 'fast';

      let autoDeleteAfter = false;
      if (!usageBeforeCycle.limitReached) {
        const autoDelAns = (
          await rl.question(
            `Auto-delete G3Q account right after saving quiz? (${usageBeforeCycle.deleteCount}/${usageBeforeCycle.maxDeletes} deletes used) (y/N) [N]: `
          )
        )
          .trim()
          .toLowerCase();
        autoDeleteAfter = autoDelAns === 'y' || autoDelAns === 'yes';
      } else {
        console.log('Note: 3/3 deletes already used on this number — auto-delete disabled.');
      }

      console.log('\nStarting quiz and saving every asked question...\n');
      const result = await runAutoQuiz({
        client,
        storage,
        token,
        user,
        mobile,
        language,
        pacingMode,
        autoDeleteAfter,
        onEvent: (ev) => {
          if (ev.type === 'session_started') {
            console.log(`Session Started: ${ev.sessionId} (${ev.quizTitle})`);
            console.log(`Saving session to: ${ev.jsonPath}\n`);
          } else if (ev.type === 'question_saved') {
            const e = ev.entry;
            console.log(
              `[Q${ev.order}/${ev.total}] [${e.type}] ${e.question}\n` +
                `   -> Saved Answer: ${e.answerText || JSON.stringify(e.canonicalAnswer)} (Bank total: ${ev.totalUniqueQuestions})\n`
            );
          } else if (ev.type === 'waiting_submit') {
            console.log(ev.message);
          } else if (ev.type === 'account_deleted') {
            console.log(`\nACCOUNT DELETED: ${ev.message} (${ev.usage?.deleteCount ?? '?'}/${ev.usage?.maxDeletes ?? 3} deletes used)`);
          } else if (ev.type === 'delete_skipped_limit' || ev.type === 'delete_failed') {
            console.log(`\nDELETE NOTICE: ${ev.message}`);
          } else if (ev.type === 'already_played') {
            console.log(`\nNOTE: ${ev.message}`);
          } else if (ev.type === 'completed') {
            console.log('\n==============================================================');
            console.log('  QUIZ COMPLETED & ALL QUESTIONS SAVED!');
            console.log(`  Score:         ${ev.sessionRecord.correctCount}/${ev.sessionRecord.questionCount} (${ev.sessionRecord.percentage}%)`);
            console.log(`  Certificate:   ${ev.sessionRecord.certificateId || 'N/A'}`);
            console.log(`  Session JSON:  ${ev.jsonPath}`);
            console.log(`  Session TXT:   ${ev.txtPath}`);
            console.log(`  Master Bank:   ${ev.bankPath} (${ev.totalUniqueQuestions} unique questions)`);
            if (ev.usage?.tracked) {
              console.log(`  Deletes Used:  ${ev.usage.deleteCount}/${ev.usage.maxDeletes} (${ev.usage.remainingDeletes} left)`);
            }
            console.log('==============================================================\n');
          }
        },
      });

      const currentUsage = result.usage || (await storage.getNumberUsage(mobile));

      if (result.accountDeleted) {
        if (!currentUsage.limitReached) {
          const again = (
            await rl.question(
              `Send fresh OTP on ${maskMobile(mobile)} to re-register and play again? (${currentUsage.remainingDeletes} delete(s) left) (y/N): `
            )
          )
            .trim()
            .toLowerCase();
          keepPlayingSameNumber = again === 'y' || again === 'yes';
        } else {
          const finalAgain = (
            await rl.question(
              '3/3 deletes now used for this number. Send fresh OTP to register one final (non-deletable) time? (y/N): '
            )
          )
            .trim()
            .toLowerCase();
          keepPlayingSameNumber = finalAgain === 'y' || finalAgain === 'yes';
        }
      } else if (!currentUsage.limitReached) {
        const promptLabel = result.alreadyPlayed
          ? `Account already played. Delete G3Q account (${currentUsage.deleteCount}/${currentUsage.maxDeletes} used) and send fresh OTP to play again? (y/N): `
          : `Delete G3Q account now (${currentUsage.deleteCount}/${currentUsage.maxDeletes} used) and send fresh OTP to play again on ${maskMobile(mobile)}? (y/N): `;
        const delChoice = (await rl.question(promptLabel)).trim().toLowerCase();
        if (delChoice === 'y' || delChoice === 'yes') {
          const delRes = await client.deleteAccount(token, {
            consentAccepted: true,
            consentVersion: 'delete-v1',
            verifyFirst: false,
          });
          const [, updatedUsage] = await Promise.all([
            storage.removeAccount({ token, id: user?.id }).catch(() => false),
            storage.recordNumberDelete(mobile),
          ]);
          const speedNote = delRes.durationMs != null ? ` in ${delRes.durationMs}ms` : '';
          console.log(
            `\nAccount deleted cleanly${speedNote} (${delRes.message}). Tracked deletes: ${updatedUsage.deleteCount}/${updatedUsage.maxDeletes} (${updatedUsage.remainingDeletes} left).`
          );
          keepPlayingSameNumber = true;
        }
      } else if (result.alreadyPlayed) {
        console.log(`3/3 delete limit reached for ${maskMobile(mobile)}. Run again with another mobile number.`);
      }
    }
  } catch (err) {
    console.error(`\nError: ${err.message}`);
    process.exitCode = 1;
  } finally {
    rl.close();
  }
}

if (require.main === module) {
  runCli();
}
