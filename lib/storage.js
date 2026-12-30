'use strict';

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { createVault } = require('./vault');
const {
  cleanPromptForMatch,
  extractServerAnswer,
  extractAnswerLabels,
  formatAnswerText,
} = require('./questionSolver');

const MAX_DELETES_PER_NUMBER = 3;

function normalizeDigitsForHash(mobile) {
  let digits = String(mobile || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return /^\d{10}$/.test(digits) ? digits : '';
}

function maskMobileValue(mobile) {
  const digits = String(mobile || '').replace(/\D/g, '');
  if (!digits) return 'redacted';
  return `••••••${digits.slice(-4)}`;
}

function maskMobileForFilename(mobile) {
  const digits = String(mobile || '').replace(/\D/g, '');
  if (!digits) return 'anon';
  return `x${digits.slice(-4)}`;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function sanitizeFileSegment(val, fallback = 'unknown') {
  const clean = String(val || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean || fallback;
}

function formatTimestampForFilename(ts = Date.now()) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_` +
    `${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`
  );
}

function csvEscape(val) {
  const str = String(val ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function getReadableOptionLabel(rawKey, index, useNumeric = false) {
  const k = String(rawKey || '').trim();
  if (/^[a-z]$/i.test(k)) return k.toUpperCase();
  if (/^\d{1,2}$/.test(k)) return k;
  if (useNumeric) return String(index + 1);
  return String.fromCharCode(65 + (index % 26));
}

function getCorrectKeySetForTxt(entry) {
  const set = new Set();
  const ans = entry.canonicalAnswer !== undefined ? entry.canonicalAnswer : entry.answer?.value;
  if (Array.isArray(ans)) {
    for (const v of ans) set.add(String(v));
  } else if (ans && typeof ans === 'object') {
    for (const v of Object.values(ans)) set.add(String(v));
  } else if (ans != null) {
    set.add(String(ans));
  }
  return set;
}

function formatQuestionLinesForTxt(entry, displayNumber) {
  const lines = [];
  const dept = entry.department ? ` (${entry.department})` : '';
  lines.push(`Q${displayNumber} [ID: ${entry.id}] [${entry.type}]${dept}`);
  lines.push(entry.question || entry.prompt || '');

  const correctKeys = getCorrectKeySetForTxt(entry);
  const labelByRawKey = new Map();

  if (entry.targets && typeof entry.targets === 'object' && !Array.isArray(entry.targets)) {
    lines.push('  Left Targets:');
    Object.entries(entry.targets).forEach(([k, v], i) => {
      const lbl = getReadableOptionLabel(k, i, true);
      lines.push(`    ${lbl}. ${v}`);
    });
  }

  if (entry.options && typeof entry.options === 'object') {
    const label = entry.targets ? '  Right Options:' : '  Options:';
    const isOrder = String(entry.type || '').toLowerCase() === 'drag_drop';
    lines.push(label);
    const entries = Array.isArray(entry.options)
      ? entry.options.map((opt, i) => [
          typeof opt === 'object' ? opt.id : String.fromCharCode(97 + i),
          typeof opt === 'object' ? (opt.label || opt.text || '') : String(opt),
        ])
      : Object.entries(entry.options).map(([k, v]) => [
          k,
          typeof v === 'object' && v !== null ? (v.label || v.text || '') : String(v ?? ''),
        ]);

    entries.forEach(([k, text], i) => {
      const lbl = getReadableOptionLabel(k, i, isOrder);
      labelByRawKey.set(String(k), `${lbl}. ${text}`);
      const mark = !isOrder && correctKeys.has(String(k)) ? '  [✓]' : '';
      lines.push(`    ${lbl}. ${text}${mark}`);
    });
  }

  if (entry.selectedAnswer !== undefined && entry.selectedAnswer !== null) {
    lines.push(`  Selected Answer: ${JSON.stringify(entry.selectedAnswer)}`);
  }

  const answerText = entry.answerText || formatAnswerText(entry.answerLabels, entry.canonicalAnswer);
  if (answerText || entry.answer) {
    let prettyAns = answerText;
    if (correctKeys.size === 1) {
      const onlyKey = Array.from(correctKeys)[0];
      if (labelByRawKey.has(onlyKey)) prettyAns = labelByRawKey.get(onlyKey);
    }
    const rawVal = entry.answer?.value !== undefined ? JSON.stringify(entry.answer.value) : JSON.stringify(entry.canonicalAnswer ?? null);
    lines.push(`  Correct Answer:  ${prettyAns || '(see raw)'}  [raw: ${rawVal}]`);
  } else {
    lines.push('  Correct Answer:  (pending / not yet revealed)');
  }

  if (typeof entry.correct === 'boolean') {
    lines.push(`  Result:          ${entry.correct ? 'CORRECT' : 'WRONG'}`);
  }
  if (entry.timeSpentMs != null) {
    lines.push(`  Time Spent:      ${entry.timeSpentMs} ms`);
  }
  if (entry.explanation) {
    lines.push(`  Explanation:     ${entry.explanation}`);
  }

  lines.push('-'.repeat(72));
  return lines;
}

function buildSessionTxt(sessionRecord) {
  const lines = [];
  lines.push('='.repeat(72));
  lines.push(`${sessionRecord.quizTitle || 'G3Q Quiz'} (${String(sessionRecord.language || 'en').toUpperCase()})`);
  lines.push(
    `Session: ${sessionRecord.sessionId} | Mobile: ${sessionRecord.mobile || 'N/A'} | User: ${sessionRecord.user?.name || 'Candidate'} (${sessionRecord.user?.role || 'citizen'})`
  );
  const scorePart =
    sessionRecord.correctCount != null
      ? `Score: ${sessionRecord.correctCount}/${sessionRecord.questionCount || sessionRecord.questions?.length || 15} (${sessionRecord.percentage ?? ''}% )`
      : `Captured: ${sessionRecord.questions?.length || 0}/${sessionRecord.questionCount || 15}`;
  lines.push(
    `Status: ${sessionRecord.status || 'in_progress'} | ${scorePart} | Certificate: ${sessionRecord.certificateId || 'N/A'}`
  );
  lines.push(`Started: ${sessionRecord.startedAtIso || ''} | Updated: ${sessionRecord.updatedAt || ''}`);
  lines.push('='.repeat(72));
  lines.push('');

  const questions = Array.isArray(sessionRecord.questions) ? sessionRecord.questions : [];
  questions.forEach((q, idx) => {
    lines.push(...formatQuestionLinesForTxt(q, q.order || idx + 1));
  });

  return lines.join('\n') + '\n';
}

function createStorage(baseDataDir = path.join(__dirname, '..', 'data'), options = {}) {
  const dataDir = path.resolve(baseDataDir);
  const sessionsDir = path.join(dataDir, 'quiz_sessions');
  const bankPath = path.join(dataDir, 'questions_bank.json');
  const jsonlPath = path.join(dataDir, 'all_asked_questions.jsonl');
  const accountsEncPath = path.join(dataDir, 'accounts.enc.json');
  const accountsUndoEncPath = path.join(dataDir, 'accounts.undo.enc.json');
  const legacyAccountsPath = path.join(dataDir, 'accounts.json');
  const usageEncPath = path.join(dataDir, 'number_usage.enc.json');
  const vault = options.vault || createVault(dataDir);
  const isEphemeralFn = typeof options.isEphemeralFn === 'function' ? options.isEphemeralFn : () => true;

  const queues = new Map();

  function enqueue(key, task) {
    const prev = queues.get(key) || Promise.resolve();
    const next = prev.then(task, task);
    queues.set(key, next.catch(() => {}));
    return next;
  }

  function ensureDirsSync() {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(sessionsDir, { recursive: true });
  }

  async function atomicWriteFile(targetPath, content) {
    await fsp.mkdir(path.dirname(targetPath), { recursive: true });
    const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
    await fsp.writeFile(tmpPath, content, 'utf8');

    let lastErr = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        await fsp.rename(tmpPath, targetPath);
        return;
      } catch (err) {
        lastErr = err;
        if (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES') {
          await sleep(25 * (attempt + 1));
          continue;
        }
        break;
      }
    }

    // Fallback: direct copy/write if rename still fails on locked file
    try {
      await fsp.writeFile(targetPath, content, 'utf8');
      await fsp.unlink(tmpPath).catch(() => {});
      return;
    } catch {
      await fsp.unlink(tmpPath).catch(() => {});
      throw lastErr;
    }
  }

  async function readJsonSafe(filePath, fallbackValue) {
    try {
      const raw = await fsp.readFile(filePath, 'utf8');
      return JSON.parse(raw);
    } catch (err) {
      if (err.code === 'ENOENT') return fallbackValue;
      // If file somehow got corrupted externally, back it up and return fallback rather than crashing
      if (err instanceof SyntaxError) {
        await fsp.copyFile(filePath, `${filePath}.corrupt.${Date.now()}.bak`).catch(() => {});
        return fallbackValue;
      }
      throw err;
    }
  }

  function getBankSync() {
    ensureDirsSync();
    if (!fs.existsSync(bankPath)) {
      return { updatedAt: null, totalUniqueQuestions: 0, questions: {} };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(bankPath, 'utf8'));
      return {
        updatedAt: parsed.updatedAt || null,
        totalUniqueQuestions: Object.keys(parsed.questions || {}).length,
        questions: parsed.questions && typeof parsed.questions === 'object' ? parsed.questions : {},
      };
    } catch {
      return { updatedAt: null, totalUniqueQuestions: 0, questions: {} };
    }
  }

  async function getBank() {
    ensureDirsSync();
    const parsed = await readJsonSafe(bankPath, {
      updatedAt: null,
      totalUniqueQuestions: 0,
      questions: {},
    });
    const questions = parsed && typeof parsed.questions === 'object' && parsed.questions !== null
      ? parsed.questions
      : {};
    return {
      updatedAt: parsed?.updatedAt || null,
      totalUniqueQuestions: Object.keys(questions).length,
      questions,
    };
  }

  function buildQuestionRecord(rawQuestion, meta = {}) {
    const qId = String(rawQuestion.id || '');
    const language = String(meta.language || rawQuestion.language || 'en').toLowerCase();
    const promptText = String(rawQuestion.question || rawQuestion.prompt || '');
    const canonicalAnswer = extractServerAnswer(rawQuestion);
    const answerLabels =
      canonicalAnswer != null ? extractAnswerLabels(rawQuestion, canonicalAnswer) : null;
    const answerText = formatAnswerText(answerLabels, canonicalAnswer);

    return {
      id: qId,
      language,
      order: rawQuestion.order != null ? Number(rawQuestion.order) : (meta.order ?? null),
      type: String(rawQuestion.type || 'single_choice'),
      department: rawQuestion.department || '',
      question: promptText,
      options: rawQuestion.options ?? null,
      targets: rawQuestion.targets ?? rawQuestion.left ?? null,
      bg: rawQuestion.bg || null,
      backgroundStyle: rawQuestion.backgroundStyle || null,
      answer: rawQuestion.answer || null,
      canonicalAnswer,
      answerLabels,
      answerText,
      explanation: rawQuestion.explanation || '',
      week: meta.week ?? null,
    };
  }

  async function upsertBankQuestion(rawQuestion, meta = {}) {
    if (!rawQuestion || !rawQuestion.id) return null;
    return enqueue('bank', async () => {
      const bank = await getBank();
      const rec = buildQuestionRecord(rawQuestion, meta);
      const lang = rec.language;
      const isNumericId = /^\d+$/.test(rec.id);

      let storageKey = `${rec.id}__${lang}`;
      if (!isNumericId) {
        const cleanIncoming = cleanPromptForMatch(rec.question);
        if (cleanIncoming.length >= 12) {
          const existingMatch = Object.entries(bank.questions).find(
            ([, item]) =>
              item &&
              item.language === lang &&
              String(item.type || '').toLowerCase() === String(rec.type || '').toLowerCase() &&
              cleanPromptForMatch(item.question) === cleanIncoming
          );
          if (existingMatch) {
            storageKey = existingMatch[0];
          }
        }
      }

      const prev = bank.questions[storageKey] || {};
      const nowIso = new Date().toISOString();
      const sessionIds = Array.isArray(prev.sessionIds) ? [...prev.sessionIds] : [];
      if (meta.sessionId && !sessionIds.includes(meta.sessionId)) {
        sessionIds.push(meta.sessionId);
      }

      const seenIds = Array.isArray(prev.seenIds) ? [...prev.seenIds] : [];
      if (rec.id && !seenIds.includes(rec.id)) {
        seenIds.push(rec.id);
      }

      const merged = {
        key: storageKey,
        id: prev.id || rec.id,
        seenIds,
        language: lang,
        type: rec.type || prev.type || '',
        department: rec.department || prev.department || '',
        question: rec.question || prev.question || '',
        options: rec.options || prev.options || null,
        targets: rec.targets || prev.targets || null,
        bg: rec.bg || prev.bg || null,
        backgroundStyle: rec.backgroundStyle || prev.backgroundStyle || null,
        answer: rec.answer || prev.answer || null,
        canonicalAnswer: rec.canonicalAnswer ?? prev.canonicalAnswer ?? null,
        answerLabels: rec.answerLabels || prev.answerLabels || null,
        answerText: rec.answerText || prev.answerText || '',
        explanation: rec.explanation || prev.explanation || '',
        week: rec.week ?? prev.week ?? null,
        askedCount: meta.incrementAskedCount ? (Number(prev.askedCount) || 0) + 1 : (Number(prev.askedCount) || 1),
        firstAskedAt: prev.firstAskedAt || nowIso,
        lastAskedAt: nowIso,
        sessionIds,
      };

      bank.questions[storageKey] = merged;
      const updatedBank = {
        updatedAt: nowIso,
        totalUniqueQuestions: Object.keys(bank.questions).length,
        questions: bank.questions,
      };

      await atomicWriteFile(bankPath, JSON.stringify(updatedBank, null, 2));
      return { key: storageKey, record: merged, totalUniqueQuestions: updatedBank.totalUniqueQuestions };
    });
  }

  async function appendAskedLog(entry) {
    return enqueue('jsonl', async () => {
      ensureDirsSync();
      const safeEntry = { ...entry };
      if ('mobile' in safeEntry) {
        safeEntry.mobile = maskMobileValue(safeEntry.mobile);
      }
      delete safeEntry.token;
      const line = JSON.stringify({
        loggedAt: new Date().toISOString(),
        ...safeEntry,
      });
      await fsp.appendFile(jsonlPath, `${line}\n`, 'utf8');
    });
  }

  function createSessionFilePaths(sessionId, mobile = '', startedAt = Date.now()) {
    ensureDirsSync();
    const stamp = formatTimestampForFilename(startedAt);
    const safeMob = sanitizeFileSegment(maskMobileForFilename(mobile), 'anon');
    const safeSid = sanitizeFileSegment(sessionId, 'session');
    const baseName = `${stamp}_${safeMob}_${safeSid}`;
    return {
      baseName,
      jsonPath: path.join(sessionsDir, `${baseName}.json`),
      txtPath: path.join(sessionsDir, `${baseName}.txt`),
    };
  }

  async function writeSessionSnapshot(filePaths, sessionRecord) {
    return enqueue(`session:${filePaths.baseName}`, async () => {
      const payload = {
        ...sessionRecord,
        mobile: maskMobileValue(sessionRecord.mobile),
        updatedAt: new Date().toISOString(),
      };
      await atomicWriteFile(filePaths.jsonPath, JSON.stringify(payload, null, 2));
      await atomicWriteFile(filePaths.txtPath, buildSessionTxt(payload));
      return payload;
    });
  }

  async function listSessions() {
    ensureDirsSync();
    const files = await fsp.readdir(sessionsDir).catch(() => []);
    const jsonFiles = files.filter((f) => f.endsWith('.json')).sort().reverse();
    const summaries = [];
    for (const fileName of jsonFiles) {
      const fullPath = path.join(sessionsDir, fileName);
      const data = await readJsonSafe(fullPath, null);
      if (!data) continue;
      summaries.push({
        fileName,
        txtFileName: fileName.replace(/\.json$/, '.txt'),
        jsonPath: fullPath,
        txtPath: fullPath.replace(/\.json$/, '.txt'),
        sessionId: data.sessionId || '',
        quizTitle: data.quizTitle || 'G3Q Quiz',
        week: data.week ?? null,
        language: data.language || 'en',
        mobile: data.mobile || '',
        userName: data.user?.name || 'Candidate',
        userRole: data.user?.role || 'citizen',
        status: data.status || 'in_progress',
        questionCount: data.questionCount || (data.questions?.length ?? 0),
        capturedCount: Array.isArray(data.questions) ? data.questions.length : 0,
        correctCount: data.correctCount ?? null,
        wrongCount: data.wrongCount ?? null,
        percentage: data.percentage ?? null,
        totalTimeMs: data.totalTimeMs ?? null,
        certificateId: data.certificateId || null,
        startedAt: data.startedAt || null,
        startedAtIso: data.startedAtIso || null,
        updatedAt: data.updatedAt || null,
      });
    }
    return summaries;
  }

  async function readSessionFile(fileName) {
    const safeName = path.basename(String(fileName || ''));
    if (!safeName || !safeName.endsWith('.json')) return null;
    const target = path.join(sessionsDir, safeName);
    return readJsonSafe(target, null);
  }

  async function getAccounts() {
    ensureDirsSync();
    const parsed = await vault.readEncryptedJson(accountsEncPath, null);
    if (parsed && Array.isArray(parsed.accounts)) {
      return parsed.accounts;
    }
    if (fs.existsSync(legacyAccountsPath)) {
      const legacy = await readJsonSafe(legacyAccountsPath, { accounts: [] });
      return Array.isArray(legacy?.accounts) ? legacy.accounts : [];
    }
    return [];
  }

  async function getPublicAccounts() {
    const accounts = await getAccounts();
    return accounts.map((a) => ({
      id: a.id,
      maskedMobile: a.maskedMobile || maskMobileValue(a.mobile),
      name: a.name || 'Candidate',
      role: a.role || 'citizen',
      district: a.district || null,
      taluka: a.taluka || null,
      institute: a.institute || null,
      grade: a.grade || null,
      source: a.source || 'manual',
      hasToken: Boolean(a.token),
      hasCookies: Array.isArray(a.cookies) && a.cookies.length > 0,
      quizRunsCount: Number(a.quizRunsCount) || 0,
      createdAt: a.createdAt || null,
      lastLoginAt: a.lastLoginAt || null,
      lastQuizAt: a.lastQuizAt || null,
    }));
  }

  async function findAccountById(id) {
    if (!id) return null;
    const accounts = await getAccounts();
    return accounts.find((a) => String(a.id) === String(id)) || null;
  }

  async function getUndoBatches() {
    ensureDirsSync();
    const parsed = await vault.readEncryptedJson(accountsUndoEncPath, null);
    return Array.isArray(parsed?.batches) ? parsed.batches : [];
  }

  async function getUndoCount() {
    const batches = await getUndoBatches();
    if (batches.length === 0) return 0;
    const latest = batches[0];
    return Array.isArray(latest?.accounts) ? latest.accounts.length : 0;
  }

  async function clearAccounts() {
    return enqueue('accounts', async () => {
      await fsp.unlink(accountsEncPath).catch(() => {});
      await fsp.unlink(accountsUndoEncPath).catch(() => {});
      await fsp.unlink(legacyAccountsPath).catch(() => {});
    });
  }

  async function removeAccount({ token = null, id = null } = {}) {
    if (!token && !id) return false;
    return enqueue('accounts', async () => {
      const accounts = await getAccounts();
      const filtered = accounts.filter(
        (a) => !((id && a.id && String(a.id) === String(id)) || (token && a.token === token))
      );
      if (filtered.length === accounts.length) return false;
      await vault.writeEncryptedJson(
        accountsEncPath,
        { updatedAt: new Date().toISOString(), accounts: filtered },
        atomicWriteFile
      );
      return true;
    });
  }

  async function removeAccountsBatch({ ids = [], tokens = [], saveUndo = true } = {}) {
    const idSet = new Set((ids || []).filter(Boolean).map(String));
    const tokSet = new Set((tokens || []).filter(Boolean).map(String));
    if (idSet.size === 0 && tokSet.size === 0) {
      return { removedCount: 0, undoCount: await getUndoCount() };
    }
    return enqueue('accounts', async () => {
      const accounts = await getAccounts();
      const removed = [];
      const kept = [];
      for (const a of accounts) {
        const match = (a.id && idSet.has(String(a.id))) || (a.token && tokSet.has(String(a.token)));
        if (match) removed.push(a);
        else kept.push(a);
      }
      if (removed.length === 0) {
        return { removedCount: 0, undoCount: await getUndoCount() };
      }

      if (saveUndo) {
        const prevBatches = await getUndoBatches();
        const nextBatches = [
          { removedAt: new Date().toISOString(), accounts: removed },
          ...prevBatches,
        ].slice(0, 10);
        await vault.writeEncryptedJson(
          accountsUndoEncPath,
          { updatedAt: new Date().toISOString(), batches: nextBatches },
          atomicWriteFile
        );
      }

      await vault.writeEncryptedJson(
        accountsEncPath,
        { updatedAt: new Date().toISOString(), accounts: kept },
        atomicWriteFile
      );
      return {
        removedCount: removed.length,
        undoCount: await getUndoCount(),
      };
    });
  }

  async function restoreLastRemovedAccounts() {
    return enqueue('accounts', async () => {
      const batches = await getUndoBatches();
      if (batches.length === 0) {
        return { restoredCount: 0, undoCount: 0, accounts: await getPublicAccounts() };
      }
      const [latest, ...restBatches] = batches;
      const toRestore = Array.isArray(latest?.accounts) ? latest.accounts : [];
      const current = await getAccounts();
      const seenIds = new Set(current.map((a) => a.id).filter(Boolean).map(String));
      const seenToks = new Set(current.map((a) => a.token).filter(Boolean).map(String));

      let restoredCount = 0;
      const merged = [...current];
      for (const acc of toRestore) {
        if (!acc?.token) continue;
        if ((acc.id && seenIds.has(String(acc.id))) || seenToks.has(String(acc.token))) continue;
        merged.push(acc);
        if (acc.id) seenIds.add(String(acc.id));
        seenToks.add(String(acc.token));
        restoredCount += 1;
      }

      await vault.writeEncryptedJson(
        accountsEncPath,
        { updatedAt: new Date().toISOString(), accounts: merged },
        atomicWriteFile
      );

      if (restBatches.length > 0) {
        await vault.writeEncryptedJson(
          accountsUndoEncPath,
          { updatedAt: new Date().toISOString(), batches: restBatches },
          atomicWriteFile
        );
      } else {
        await fsp.unlink(accountsUndoEncPath).catch(() => {});
      }

      return {
        restoredCount,
        undoCount: restBatches[0]?.accounts?.length || 0,
        accounts: await getPublicAccounts(),
      };
    });
  }

  function formatUsageEntry(raw = null, maskedMobile = '') {
    const deleteCount = Number(raw?.deleteCount) || 0;
    const playCount = Number(raw?.playCount) || 0;
    return {
      tracked: Boolean(raw),
      maskedMobile: raw?.maskedMobile || maskedMobile || '',
      deleteCount,
      maxDeletes: MAX_DELETES_PER_NUMBER,
      remainingDeletes: Math.max(0, MAX_DELETES_PER_NUMBER - deleteCount),
      limitReached: deleteCount >= MAX_DELETES_PER_NUMBER,
      playCount,
      lastDeletedAt: raw?.lastDeletedAt || null,
      lastPlayedAt: raw?.lastPlayedAt || null,
    };
  }

  async function getUsageMap() {
    ensureDirsSync();
    const parsed = await vault.readEncryptedJson(usageEncPath, null);
    return parsed && typeof parsed.numbers === 'object' && parsed.numbers !== null
      ? parsed.numbers
      : {};
  }

  async function getNumberUsage(mobile) {
    const digits = normalizeDigitsForHash(mobile);
    if (!digits) return formatUsageEntry(null, maskMobileValue(mobile));
    const hash = vault.hashIdentifier(digits);
    const map = await getUsageMap();
    return formatUsageEntry(map[hash] || null, maskMobileValue(digits));
  }

  async function updateNumberUsage(mobile, mutator) {
    const digits = normalizeDigitsForHash(mobile);
    if (!digits) return formatUsageEntry(null, maskMobileValue(mobile));
    return enqueue('number_usage', async () => {
      const hash = vault.hashIdentifier(digits);
      const map = await getUsageMap();
      const prev = map[hash] || {
        maskedMobile: maskMobileValue(digits),
        deleteCount: 0,
        playCount: 0,
        lastDeletedAt: null,
        lastPlayedAt: null,
      };
      const updated = mutator({ ...prev, maskedMobile: maskMobileValue(digits) });
      map[hash] = updated;
      await vault.writeEncryptedJson(
        usageEncPath,
        { updatedAt: new Date().toISOString(), numbers: map },
        atomicWriteFile
      );
      return formatUsageEntry(updated, maskMobileValue(digits));
    });
  }

  function recordNumberPlay(mobile) {
    return updateNumberUsage(mobile, (entry) => ({
      ...entry,
      playCount: (Number(entry.playCount) || 0) + 1,
      lastPlayedAt: new Date().toISOString(),
    }));
  }

  function recordNumberDelete(mobile) {
    return updateNumberUsage(mobile, (entry) => ({
      ...entry,
      deleteCount: (Number(entry.deleteCount) || 0) + 1,
      lastDeletedAt: new Date().toISOString(),
    }));
  }

  async function clearNumberUsage() {
    return enqueue('number_usage', async () => {
      await fsp.unlink(usageEncPath).catch(() => {});
    });
  }

  async function saveAccount({ token, user, mobile = '', device = null, cookies = null, source = null, forcePersist = false }) {
    if (!token) return null;
    const ephemeral = !forcePersist && Boolean(isEphemeralFn());
    const maskedMob = user?.mobile || maskMobileValue(mobile);
    if (ephemeral) {
      return {
        ephemeral: true,
        savedToDisk: false,
        id: user?.id ? String(user.id) : null,
        maskedMobile: maskedMob,
        name: user?.name || 'Candidate',
        role: user?.role || 'citizen',
        district: user?.district || null,
        taluka: user?.taluka || null,
        institute: user?.institute || null,
        grade: user?.grade || null,
        source: source || 'manual',
      };
    }

    return enqueue('accounts', async () => {
      const accounts = await getAccounts();
      const nowIso = new Date().toISOString();
      const userId = user?.id ? String(user.id) : null;
      const digits = normalizeDigitsForHash(mobile);
      const mobileHash = digits ? vault.hashIdentifier(digits) : null;

      const idx = accounts.findIndex(
        (a) =>
          (userId && a.id && String(a.id) === userId) ||
          (mobileHash && a.mobileHash && a.mobileHash === mobileHash) ||
          a.token === token
      );

      const prev = idx >= 0 ? accounts[idx] : {};
      const mergedCookies = (() => {
        const byName = new Map();
        for (const list of [prev.cookies, cookies]) {
          if (!Array.isArray(list)) continue;
          for (const c of list) {
            if (c && c.name && c.value != null) {
              byName.set(String(c.name), {
                name: String(c.name),
                value: String(c.value),
                pair: c.pair || `${c.name}=${c.value}`,
              });
            }
          }
        }
        return Array.from(byName.values());
      })();
      const cleanDevice = device && typeof device === 'object'
        ? {
            fingerprint: device.fingerprint || prev.device?.fingerprint || null,
            userAgent: device.userAgent || prev.device?.userAgent || null,
          }
        : (prev.device || null);

      const entry = {
        id: userId || prev.id || `acc_${Date.now()}`,
        maskedMobile: maskedMob,
        mobileHash: mobileHash || prev.mobileHash || null,
        name: user?.name || prev.name || 'Candidate',
        role: user?.role || prev.role || 'citizen',
        district: user?.district || prev.district || null,
        taluka: user?.taluka || prev.taluka || null,
        institute: user?.institute || prev.institute || null,
        grade: user?.grade || prev.grade || null,
        source: source || prev.source || 'manual',
        cookies: mergedCookies,
        device: cleanDevice,
        token,
        createdAt: prev.createdAt || nowIso,
        lastLoginAt: nowIso,
        lastQuizAt: prev.lastQuizAt || null,
        quizRunsCount: Number(prev.quizRunsCount) || 0,
      };

      if (idx >= 0) {
        accounts[idx] = entry;
      } else {
        accounts.unshift(entry);
      }

      await vault.writeEncryptedJson(
        accountsEncPath,
        { updatedAt: nowIso, accounts },
        atomicWriteFile
      );
      if (fs.existsSync(legacyAccountsPath)) {
        await fsp.unlink(legacyAccountsPath).catch(() => {});
      }
      return { ...entry, savedToDisk: true };
    });
  }

  async function incrementAccountQuizCount({ token, id }) {
    if (!fs.existsSync(accountsEncPath) && isEphemeralFn()) return;
    return enqueue('accounts', async () => {
      const accounts = await getAccounts();
      const idx = accounts.findIndex(
        (a) =>
          (id && a.id && String(a.id) === String(id)) ||
          (token && a.token === token)
      );
      if (idx < 0) return;
      accounts[idx].quizRunsCount = (Number(accounts[idx].quizRunsCount) || 0) + 1;
      accounts[idx].lastQuizAt = new Date().toISOString();
      await vault.writeEncryptedJson(
        accountsEncPath,
        { updatedAt: new Date().toISOString(), accounts },
        atomicWriteFile
      );
    });
  }

  async function exportAllQuestionsCsv() {
    const bank = await getBank();
    const rows = Object.values(bank.questions);
    const headers = [
      'ID',
      'Language',
      'Type',
      'Department',
      'Question',
      'Options JSON',
      'Targets JSON',
      'Answer Text',
      'Raw Answer JSON',
      'Explanation',
      'Week',
      'Asked Count',
      'Last Asked At',
    ];

    const lines = [headers.map(csvEscape).join(',')];
    for (const q of rows) {
      lines.push(
        [
          q.id,
          q.language,
          q.type,
          q.department || '',
          q.question || '',
          q.options ? JSON.stringify(q.options) : '',
          q.targets ? JSON.stringify(q.targets) : '',
          q.answerText || '',
          q.answer ? JSON.stringify(q.answer) : '',
          q.explanation || '',
          q.week ?? '',
          q.askedCount ?? 1,
          q.lastAskedAt || '',
        ]
          .map(csvEscape)
          .join(',')
      );
    }

    // Include UTF-8 BOM so Excel displays Gujarati/Hindi characters cleanly
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }

  async function exportAllQuestionsTxt() {
    const bank = await getBank();
    const rows = Object.values(bank.questions);
    const lines = [
      '='.repeat(72),
      `QUESTION MAKER — SAVED QUESTIONS BANK (${rows.length} Unique Questions)`,
      `Updated: ${bank.updatedAt || new Date().toISOString()}`,
      '='.repeat(72),
      '',
    ];
    rows.forEach((q, idx) => {
      lines.push(...formatQuestionLinesForTxt(q, idx + 1));
    });
    return lines.join('\n') + '\n';
  }

  return {
    dataDir,
    sessionsDir,
    bankPath,
    jsonlPath,
    accountsPath: accountsEncPath,
    vault,
    atomicWriteFile,
    ensureDirsSync,
    getBankSync,
    getBank,
    buildQuestionRecord,
    upsertBankQuestion,
    appendAskedLog,
    createSessionFilePaths,
    writeSessionSnapshot,
    listSessions,
    readSessionFile,
    getAccounts,
    getPublicAccounts,
    findAccountById,
    removeAccount,
    removeAccountsBatch,
    restoreLastRemovedAccounts,
    getUndoCount,
    clearAccounts,
    getNumberUsage,
    recordNumberPlay,
    recordNumberDelete,
    clearNumberUsage,
    saveAccount,
    incrementAccountQuizCount,
    exportAllQuestionsCsv,
    exportAllQuestionsTxt,
    buildSessionTxt,
  };
}

module.exports = {
  createStorage,
  sanitizeFileSegment,
  formatTimestampForFilename,
};
