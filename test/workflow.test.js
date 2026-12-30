'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { G3QClient, normalizeMobile, extractTokenFromInput } = require('../lib/g3qClient');
const { extractOtpFromSmsText } = require('../lib/smsWebhook');
const { createStorage } = require('../lib/storage');
const { chooseAnswerForQuestion, extractAnswerLabels, formatAnswerText } = require('../lib/questionSolver');
const {
  generateRandomProfile,
  MALE_FIRST_NAMES,
  FEMALE_FIRST_NAMES,
  MIDDLE_NAMES,
  SURNAMES,
} = require('../lib/randomProfile');
const { createApp } = require('../server');

function makeSampleQuestions() {
  return [
    {
      id: '101',
      order: 1,
      type: 'single_choice',
      question: 'Which Indian astronaut flew on Axiom-4?',
      department: 'Science',
      options: { a: 'Rakesh Sharma', b: 'Shubhanshu Shukla', c: 'Abhilash Tomy', d: 'Kalpana Chawla' },
      answer: { mode: 'single', value: 'b' },
      explanation: 'Shubhanshu Shukla flew on Axiom-4.',
    },
    {
      id: '102',
      order: 2,
      type: 'true_false',
      question: 'G3Q supports digital India awareness.',
      department: 'Digital India',
      options: { a: 'True', b: 'False' },
      answer: { mode: 'single', value: 'a' },
      explanation: 'It promotes digital governance.',
    },
    {
      id: '103',
      order: 3,
      type: 'true_false',
      question: 'Sun rises in the west.',
      department: 'General',
      options: { a: 'A', b: 'B' },
      answer: { mode: 'single', value: 'b' },
      explanation: 'It rises in the east.',
    },
    {
      id: '104',
      order: 4,
      type: 'drag_drop',
      question: 'Arrange the DFC broad-gauge steps in order.',
      department: 'Railways',
      options: {
        I2: 'DFC uses broad gauge.',
        I3: 'Carries heavy freight.',
        I1: 'Broad gauge is the railway base.',
        I4: 'Trains run safely.',
      },
      answer: { mode: 'sequence', value: ['I1', 'I2', 'I3', 'I4'] },
      explanation: 'Logical progression from base to safe operation.',
    },
    {
      id: '105',
      order: 5,
      type: 'drag_into_blanks',
      question: 'PM Gati Shakti has {{B1}} main engines covering {{B2}}.',
      department: 'Infrastructure',
      options: {
        W2: 'Five',
        W1: 'Seven',
        W3: 'Three',
        W4: 'logistics & transport',
      },
      answer: { mode: 'map', value: { B1: 'W1', B2: 'W4' } },
      explanation: 'Seven engines cover logistics & transport.',
    },
    {
      id: '106',
      order: 6,
      type: 'match_following',
      question: 'Match the scheme facts.',
      department: 'Health',
      targets: {
        L1: 'ABHA ID',
        L2: 'PM-JAY',
      },
      options: {
        R2: 'Health insurance cover',
        R1: 'Digital health records',
      },
      answer: { mode: 'map', value: { L1: 'R1', L2: 'R2' } },
      explanation: 'ABHA is digital ID; PM-JAY is health cover.',
    },
    {
      id: '107',
      order: 7,
      type: 'drag_into_blanks',
      question: 'Randomized blank {{blk_x1}} test.',
      department: 'Testing',
      options: {
        w_a: 'Alpha',
        w_b: 'Beta',
      },
      answer: { mode: 'map', value: { blk_x1: 'w_b' } },
      explanation: 'Beta fills randomized blank.',
    },
  ];
}

async function startMockG3QServer() {
  const sampleQuestions = makeSampleQuestions();
  const sessions = new Map();
  const existingUsers = new Map([
    [
      '9876543210',
      {
        id: 'user_existing_1',
        role: 'citizen',
        name: 'Existing Tester',
        districtId: 1,
        talukaId: 269,
        district: 'Ahmedabad',
        taluka: 'Ahmedabad City (Corporation)',
        mobile: '••••••3210',
      },
    ],
  ]);
  const otpSessions = new Map();
  const alreadyPlayedTokens = new Set();
  const deleteCountsByMobile = new Map();
  const deleteRequestsLog = [];
  const counters = { getMeCalls: 0 };

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url, 'http://localhost');
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const rawBody = Buffer.concat(chunks).toString('utf8');
    const body = rawBody ? JSON.parse(rawBody) : {};

    const send = (code, data) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };

    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';

    if (req.method === 'POST' && urlObj.pathname === '/api/auth/otp/request') {
      const mobile = body.mobile;
      const isExisting = existingUsers.has(mobile);
      const otpToken = `otp_${mobile}_${Date.now()}`;
      otpSessions.set(otpToken, { mobile, isExisting });
      return send(200, {
        success: true,
        message: 'OTP Sended successfully.',
        otp_token: otpToken,
        maskedMobile: `••••••${mobile.slice(-4)}`,
        resendSeconds: 0,
        case: isExisting ? 'login' : 'signup',
      });
    }

    if (req.method === 'POST' && urlObj.pathname === '/api/auth/otp/verify') {
      const sess = otpSessions.get(body.otp_token);
      if (!sess || body.otp !== '1234') {
        return send(400, { success: false, message: 'Invalid OTP.' });
      }
      if (!sess.isExisting) {
        return send(200, {
          success: true,
          message: 'Completed successfully.',
          needsSignup: true,
          needsProfile: false,
          otp_token: body.otp_token,
          mobile: sess.mobile,
        });
      }
      const user = existingUsers.get(sess.mobile);
      const userToken = `tok_${sess.mobile}`;
      res.setHeader('Set-Cookie', `g3q_sid=sid_${sess.mobile}; Path=/; HttpOnly`);
      return send(200, {
        success: true,
        message: 'Completed successfully.',
        user,
        token: userToken,
        existing: true,
        needsProfile: false,
        needsSignup: false,
      });
    }

    if (req.method === 'POST' && urlObj.pathname === '/api/auth/citizen/register') {
      const sess = otpSessions.get(body.otp_token);
      if (!sess) return send(400, { success: false, message: 'Invalid otp_token.' });
      const user = {
        id: `cit_${sess.mobile}`,
        role: 'citizen',
        name: body.name,
        surname: body.surname || null,
        gender: body.gender,
        dateOfBirth: body.dateOfBirth,
        districtId: body.districtId,
        talukaId: body.talukaId,
        district: 'Ahmedabad',
        taluka: 'Ahmedabad City (Corporation)',
        mobile: `••••••${sess.mobile.slice(-4)}`,
      };
      existingUsers.set(sess.mobile, user);
      res.setHeader('Set-Cookie', `g3q_sid=sid_${sess.mobile}; Path=/; HttpOnly`);
      return send(200, { success: true, user, token: `tok_${sess.mobile}` });
    }

    if (req.method === 'POST' && urlObj.pathname === '/api/auth/roster/register') {
      const sess = otpSessions.get(body.otp_token);
      if (!sess) return send(400, { success: false, message: 'Invalid otp_token.' });
      const user = {
        id: `ros_${sess.mobile}`,
        role: body.role,
        name: body.fullName,
        gender: body.gender,
        grade: body.grade || '',
        instituteId: body.instituteId,
        institute: body.role === 'college' ? 'Mock College' : 'Mock High School',
        dateOfBirth: body.dateOfBirth,
        districtId: body.districtId,
        talukaId: body.talukaId,
        mobile: `••••••${sess.mobile.slice(-4)}`,
      };
      existingUsers.set(sess.mobile, user);
      return send(200, { success: true, user, token: `tok_${sess.mobile}` });
    }

    if (req.method === 'POST' && urlObj.pathname === '/api/auth/device/enroll') {
      return send(200, { success: true, enrolled: true });
    }

    if (req.method === 'GET' && urlObj.pathname === '/api/geography/districts') {
      return send(200, {
        success: true,
        districts: [
          {
            id: 1,
            name: 'Ahmedabad',
            nameEn: 'Ahmedabad',
            talukas: [{ id: 269, districtId: 1, name: 'Ahmedabad City', nameEn: 'Ahmedabad City' }],
          },
        ],
      });
    }

    if (req.method === 'GET' && urlObj.pathname === '/api/geography/colleges') {
      return send(200, {
        success: true,
        total: 1,
        hasMore: false,
        items: [{ id: 818, districtId: 1, name: 'Mock Engineering College' }],
      });
    }

    if (req.method === 'GET' && urlObj.pathname === '/api/geography/schools') {
      return send(200, {
        success: true,
        total: 1,
        hasMore: false,
        items: [{ id: 3685, districtId: 1, name: 'Mock Secondary School' }],
      });
    }

    if (req.method === 'GET' && urlObj.pathname === '/api/users/me') {
      counters.getMeCalls += 1;
      const mobile = token.replace(/^tok_/, '');
      const user = existingUsers.get(mobile);
      if (!user) return send(401, { success: false, message: 'Unauthorized' });
      return send(200, { success: true, ...user });
    }

    if (req.method === 'DELETE' && urlObj.pathname === '/api/users/me') {
      const mobile = token.replace(/^tok_/, '');
      const user = existingUsers.get(mobile);
      if (!user) return send(401, { success: false, message: 'Unauthorized' });
      if (body.consentAccepted !== true || body.consentVersion !== 'delete-v1') {
        return send(400, { success: false, message: 'Consent confirmation is required to delete account.' });
      }
      const prevDeletes = deleteCountsByMobile.get(mobile) || 0;
      if (prevDeletes >= 3) {
        return send(400, {
          success: false,
          message: 'Maximum 3 account deletions per mobile number reached on G3Q.',
        });
      }
      deleteCountsByMobile.set(mobile, prevDeletes + 1);
      deleteRequestsLog.push({ mobile, countAfter: prevDeletes + 1, consentVersion: body.consentVersion });
      existingUsers.delete(mobile);
      alreadyPlayedTokens.delete(token);
      return send(200, {
        success: true,
        ok: true,
        message: 'Account deleted cleanly.',
      });
    }

    if (req.method === 'GET' && urlObj.pathname === '/api/sessions/current') {
      if (alreadyPlayedTokens.has(token)) {
        return send(200, {
          success: true,
          currentWeek: 7,
          session: {
            sessionId: 'sess_done',
            status: 'submitted',
            correctCount: 7,
            questionCount: sampleQuestions.length,
            week: 7,
          },
        });
      }
      return send(200, { success: true, currentWeek: 7, session: null });
    }

    if (req.method === 'POST' && urlObj.pathname === '/api/sessions') {
      if (alreadyPlayedTokens.has(token)) {
        return send(400, { success: false, message: 'Candidate has already participated in Week 7.' });
      }
      const sessionId = `sess_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`;
      const startedAt = Date.now();
      sessions.set(sessionId, {
        sessionId,
        token,
        language: body.language || 'en',
        startedAt,
        index: 0,
        status: 'in_progress',
        answers: {},
        timings: {},
      });
      return send(201, {
        success: true,
        sessionId,
        status: 'in_progress',
        questionCount: sampleQuestions.length,
        language: body.language || 'en',
        startedAt,
        week: 7,
        quizTitle: 'G3Q Quiz - Week 7',
        quizSubtitle: 'Mock Quiz',
      });
    }

    const openMatch = urlObj.pathname.match(/^\/api\/sessions\/([^/]+)\/open$/);
    if (req.method === 'POST' && openMatch) {
      const s = sessions.get(openMatch[1]);
      if (!s) return send(404, { success: false, message: 'Session not found' });
      return send(200, { success: true, sessionId: s.sessionId, status: s.status });
    }

    const getMatch = urlObj.pathname.match(/^\/api\/sessions\/([^/]+)$/);
    if (req.method === 'GET' && getMatch) {
      const s = sessions.get(getMatch[1]);
      if (!s) return send(404, { success: false, message: 'Session not found' });
      return send(200, {
        success: true,
        sessionId: s.sessionId,
        status: s.status,
        questionCount: sampleQuestions.length,
        startedAt: s.startedAt,
        week: 7,
        quizTitle: 'G3Q Quiz - Week 7',
        questions: [],
        progress: { answers: s.answers, timings: s.timings },
      });
    }

    const nextMatch = urlObj.pathname.match(/^\/api\/sessions\/([^/]+)\/next$/);
    if (req.method === 'POST' && nextMatch) {
      const s = sessions.get(nextMatch[1]);
      if (!s) return send(404, { success: false, message: 'Session not found' });
      if (s.index >= sampleQuestions.length) {
        return send(200, { success: true, sessionId: s.sessionId, done: true, status: s.status });
      }
      const q = sampleQuestions[s.index];
      s.index += 1;
      const publicQ = {
        id: q.id,
        order: q.order,
        type: q.type,
        question: q.question,
        department: q.department,
        options: q.options,
        ...(q.targets ? { targets: q.targets } : {}),
      };
      return send(200, {
        success: true,
        sessionId: s.sessionId,
        status: 'in_progress',
        done: false,
        index: s.index - 1,
        questionCount: sampleQuestions.length,
        question: publicQ,
      });
    }

    const progMatch = urlObj.pathname.match(/^\/api\/sessions\/([^/]+)\/questions\/([^/]+)\/progress$/);
    if (req.method === 'POST' && progMatch) {
      const s = sessions.get(progMatch[1]);
      if (!s) return send(404, { success: false, message: 'Session not found' });
      const q = sampleQuestions.find((item) => item.id === progMatch[2]);
      if (!q) return send(404, { success: false, message: 'Question not found' });

      // Validate answer shape strictly like real server
      if (q.type === 'drag_into_blanks') {
        const expectedKeys = Object.keys(q.answer.value);
        assert.equal(typeof body.selectedAnswer, 'object');
        for (const k of expectedKeys) {
          assert.ok(body.selectedAnswer[k], `Missing blank key ${k}`);
        }
      } else if (q.type === 'match_following') {
        for (const k of Object.keys(q.targets)) {
          assert.ok(body.selectedAnswer[k], `Missing target key ${k}`);
        }
      } else if (q.type === 'drag_drop') {
        assert.ok(Array.isArray(body.selectedAnswer) && body.selectedAnswer.length === 4);
      } else {
        assert.ok(Array.isArray(body.selectedAnswer) && body.selectedAnswer.length === 1);
      }

      s.answers[q.id] = body.selectedAnswer;
      s.timings[q.id] = body.timeSpentMs;

      const isCorrect = JSON.stringify(body.selectedAnswer) === JSON.stringify(
        q.answer.mode === 'single' ? [q.answer.value] : q.answer.value
      );

      return send(200, {
        success: true,
        questionId: q.id,
        saved: true,
        correct: isCorrect,
        selectedAnswer: body.selectedAnswer,
        timeSpentMs: body.timeSpentMs,
        question: q,
      });
    }

    const subMatch = urlObj.pathname.match(/^\/api\/sessions\/([^/]+)\/submit$/);
    if (req.method === 'POST' && subMatch) {
      const s = sessions.get(subMatch[1]);
      if (!s) return send(404, { success: false, message: 'Session not found' });
      s.status = 'submitted';
      alreadyPlayedTokens.add(s.token);
      let correctCount = 0;
      for (const q of sampleQuestions) {
        const expected = q.answer.mode === 'single' ? [q.answer.value] : q.answer.value;
        if (JSON.stringify(s.answers[q.id]) === JSON.stringify(expected)) {
          correctCount += 1;
        }
      }
      return send(200, {
        success: true,
        sessionId: s.sessionId,
        status: 'submitted',
        questionCount: sampleQuestions.length,
        correctCount,
        wrongCount: sampleQuestions.length - correctCount,
        percentage: Math.round((correctCount / sampleQuestions.length) * 100),
        totalTimeMs: Object.values(s.timings).reduce((a, b) => a + b, 0),
        certificateId: 'G3QTEST123456',
        week: 7,
      });
    }

    return send(404, { success: false, message: 'Unknown mock route' });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${addr.port}/api`,
    deleteCountsByMobile,
    deleteRequestsLog,
    counters,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function reqJson(baseUrl, pathname, options = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const data = await res.json();
  return { status: res.status, data };
}

test('Question Maker end-to-end: login, signup (citizen/college/school), auto quiz, interactive quiz, exports, isolation', async () => {
  const mock = await startMockG3QServer();
  const tempDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'qm-test-'));

  const g3qClient = new G3QClient({
    apiBaseUrl: mock.baseUrl,
    quizBaseUrl: mock.baseUrl,
  });
  const { server, storage } = createApp({ dataDir: tempDataDir, g3qClient });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const appUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Mobile normalization
    assert.equal(normalizeMobile('+91 98765-43210'), '9876543210');
    assert.equal(normalizeMobile('09876543210'), '9876543210');

    // 2. Existing user login flow -> auto quiz -> saves all 7 diverse questions
    const otpReq1 = await reqJson(appUrl, '/api/auth/otp/request', {
      method: 'POST',
      body: JSON.stringify({ mobile: '9876543210' }),
    });
    assert.equal(otpReq1.status, 200);
    assert.equal(otpReq1.data.case, 'login');

    const otpVer1 = await reqJson(appUrl, '/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({
        otpToken: otpReq1.data.otpToken,
        otp: '1234',
        device: otpReq1.data.device,
        mobile: '9876543210',
      }),
    });
    assert.equal(otpVer1.status, 200);
    assert.equal(otpVer1.data.needsSignup, false);
    assert.ok(otpVer1.data.token);

    const runRes = await reqJson(appUrl, '/api/quiz/auto-run', {
      method: 'POST',
      body: JSON.stringify({
        token: otpVer1.data.token,
        user: otpVer1.data.user,
        mobile: '9876543210',
        language: 'en',
        pacingMode: 'fast',
        perQuestionDelayMs: 10,
      }),
    });
    assert.equal(runRes.status, 200);
    assert.ok(runRes.data.runId);

    // Wait for completion
    let statusRes = null;
    for (let i = 0; i < 60; i++) {
      statusRes = await reqJson(appUrl, `/api/quiz/run-status?runId=${encodeURIComponent(runRes.data.runId)}`);
      if (statusRes.data.status !== 'running') break;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(statusRes.data.status, 'completed');
    assert.equal(statusRes.data.capturedCount, 7);
    assert.equal(statusRes.data.result.sessionRecord.certificateId, 'G3QTEST123456');

    // Verify all files on disk
    assert.ok(fs.existsSync(storage.bankPath));
    assert.ok(fs.existsSync(storage.jsonlPath));
    assert.ok(fs.existsSync(statusRes.data.jsonPath));
    assert.ok(fs.existsSync(statusRes.data.txtPath));

    const bankData = JSON.parse(fs.readFileSync(storage.bankPath, 'utf8'));
    assert.equal(bankData.totalUniqueQuestions, 7);
    assert.equal(bankData.questions['101__en'].answerText, 'Shubhanshu Shukla');
    assert.equal(bankData.questions['103__en'].answerText, 'False');
    assert.equal(bankData.questions['107__en'].answerText, 'blk_x1: Beta');

    const jsonlLines = fs.readFileSync(storage.jsonlPath, 'utf8').trim().split('\n');
    assert.equal(jsonlLines.length, 7);

    // Verify alreadyPlayed handling if same account runs again
    const runAgain = await reqJson(appUrl, '/api/quiz/auto-run', {
      method: 'POST',
      body: JSON.stringify({
        token: otpVer1.data.token,
        user: otpVer1.data.user,
        mobile: '9876543210',
      }),
    });
    let againStatus = null;
    for (let i = 0; i < 40; i++) {
      againStatus = await reqJson(appUrl, `/api/quiz/run-status?runId=${encodeURIComponent(runAgain.data.runId)}`);
      if (againStatus.data.status !== 'running') break;
      await new Promise((r) => setTimeout(r, 40));
    }
    assert.equal(againStatus.data.status, 'already_played');

    // 3. New Citizen Sign Up -> Interactive Q1 -> Auto-Finish Remaining
    const otpReq2 = await reqJson(appUrl, '/api/auth/otp/request', {
      method: 'POST',
      body: JSON.stringify({ mobile: '8111111111' }),
    });
    assert.equal(otpReq2.data.case, 'signup');

    const otpVer2 = await reqJson(appUrl, '/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({
        otpToken: otpReq2.data.otpToken,
        otp: '1234',
        device: otpReq2.data.device,
        mobile: '8111111111',
      }),
    });
    assert.equal(otpVer2.data.needsSignup, true);

    const reg2 = await reqJson(appUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        otpToken: otpVer2.data.otpToken,
        mobile: '8111111111',
        role: 'citizen',
        fullName: 'New Citizen',
        surname: 'Patel',
        dateOfBirth: '2001-05-15',
        gender: 'MALE',
        districtId: 1,
        talukaId: 269,
        device: otpVer2.data.device,
      }),
    });
    assert.equal(reg2.status, 200);
    assert.ok(reg2.data.token);

    // Interactive start
    const interStart = await reqJson(appUrl, '/api/quiz/interactive/start', {
      method: 'POST',
      body: JSON.stringify({
        token: reg2.data.token,
        user: reg2.data.user,
        mobile: '8111111111',
        language: 'en',
      }),
    });
    assert.equal(interStart.status, 200);
    assert.equal(interStart.data.currentQuestion.id, '101');
    // Saved bank should already suggest the right answer!
    assert.deepEqual(interStart.data.suggestedAnswer, ['b']);

    const interAns = await reqJson(appUrl, '/api/quiz/interactive/answer', {
      method: 'POST',
      body: JSON.stringify({
        interactiveId: interStart.data.interactiveId,
        questionId: '101',
        selectedAnswer: ['b'],
        timeSpentMs: 1200,
      }),
    });
    assert.equal(interAns.status, 200);
    assert.equal(interAns.data.savedEntry.correct, true);
    assert.equal(interAns.data.nextQuestion.id, '102');

    const autoFinish = await reqJson(appUrl, '/api/quiz/interactive/auto-finish', {
      method: 'POST',
      body: JSON.stringify({
        interactiveId: interStart.data.interactiveId,
        pacingMode: 'fast',
      }),
    });
    assert.equal(autoFinish.status, 200);

    let finishStatus = null;
    for (let i = 0; i < 80; i++) {
      finishStatus = await reqJson(appUrl, `/api/quiz/run-status?runId=${encodeURIComponent(autoFinish.data.runId)}`);
      if (finishStatus.data.status !== 'running') break;
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(finishStatus.data.status, 'completed');
    assert.equal(finishStatus.data.capturedCount, 7);
    assert.equal(finishStatus.data.result.sessionRecord.correctCount, 7); // All 7 right from saved bank!

    // 4. School Student Sign Up validation & success
    const otpReq3 = await reqJson(appUrl, '/api/auth/otp/request', {
      method: 'POST',
      body: JSON.stringify({ mobile: '8222222222' }),
    });
    const otpVer3 = await reqJson(appUrl, '/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({
        otpToken: otpReq3.data.otpToken,
        otp: '1234',
        device: otpReq3.data.device,
        mobile: '8222222222',
      }),
    });
    // Missing grade should return clean 400 error
    const badSchool = await reqJson(appUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        otpToken: otpVer3.data.otpToken,
        mobile: '8222222222',
        role: 'student',
        fullName: 'School Kid',
        dateOfBirth: '2009-04-03',
        gender: 'FEMALE',
        grade: '8',
        districtId: 1,
        talukaId: 269,
        instituteId: 3685,
      }),
    });
    assert.equal(badSchool.status, 400);
    assert.match(badSchool.data.message, /Standard/i);

    const goodSchool = await reqJson(appUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        otpToken: otpVer3.data.otpToken,
        mobile: '8222222222',
        role: 'student',
        fullName: 'School Kid',
        dateOfBirth: '2009-04-03',
        gender: 'FEMALE',
        grade: '10',
        districtId: 1,
        talukaId: 269,
        instituteId: 3685,
        device: otpVer3.data.device,
      }),
    });
    assert.equal(goodSchool.status, 200);
    assert.equal(goodSchool.data.user.role, 'student');

    // 4b. College Student Sign Up + SSE streaming run
    const otpReq4 = await reqJson(appUrl, '/api/auth/otp/request', {
      method: 'POST',
      body: JSON.stringify({ mobile: '8333333333' }),
    });
    const otpVer4 = await reqJson(appUrl, '/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({
        otpToken: otpReq4.data.otpToken,
        otp: '1234',
        device: otpReq4.data.device,
        mobile: '8333333333',
      }),
    });
    const goodCollege = await reqJson(appUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        otpToken: otpVer4.data.otpToken,
        mobile: '8333333333',
        role: 'college',
        fullName: 'College Student',
        dateOfBirth: '2004-04-04',
        gender: 'MALE',
        districtId: 1,
        talukaId: 269,
        instituteId: 818,
        device: otpVer4.data.device,
      }),
    });
    assert.equal(goodCollege.status, 200);
    assert.equal(goodCollege.data.user.role, 'college');

    const runSse = await reqJson(appUrl, '/api/quiz/auto-run', {
      method: 'POST',
      body: JSON.stringify({
        token: goodCollege.data.token,
        user: goodCollege.data.user,
        mobile: '8333333333',
        language: 'en',
        pacingMode: 'fast',
        perQuestionDelayMs: 5,
      }),
    });
    const sseRes = await fetch(`${appUrl}/api/quiz/run-events?runId=${encodeURIComponent(runSse.data.runId)}`);
    assert.equal(sseRes.status, 200);
    const sseBody = await sseRes.text();
    assert.ok(sseBody.includes('"type":"session_started"'));
    assert.ok(sseBody.includes('"type":"question_saved"'));
    assert.ok(sseBody.includes('"type":"completed"'));

    // 5. Remapping answer with randomized option IDs
    const remapped = chooseAnswerForQuestion(
      {
        id: 'rand_999',
        type: 'single_choice',
        question: 'Which Indian astronaut flew on Axiom-4?',
        options: { x9: 'Rakesh Sharma', k2: 'Shubhanshu Shukla', m1: 'Abhilash Tomy' },
      },
      bankData.questions,
      'en'
    );
    assert.equal(remapped.source, 'saved_bank');
    assert.deepEqual(remapped.answer, ['k2']);

    // 6. Export endpoints (CSV, TXT, JSON) & Sessions list
    const csvRes = await fetch(`${appUrl}/api/export?format=csv`);
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes('Shubhanshu Shukla'));

    const txtRes = await fetch(`${appUrl}/api/export?format=txt`);
    assert.equal(txtRes.status, 200);
    const txtText = await txtRes.text();
    assert.ok(txtText.includes('PM Gati Shakti'));

    const sessionsRes = await reqJson(appUrl, '/api/sessions');
    assert.equal(sessionsRes.status, 200);
    assert.equal(sessionsRes.data.sessions.length, 3);

    // 7. Label extraction sanity
    const labels = extractAnswerLabels(makeSampleQuestions()[3], ['I1', 'I2', 'I3', 'I4']);
    assert.ok(formatAnswerText(labels).includes('1. Broad gauge is the railway base.'));

    // 8. Random profile generation for ALL categories (citizen, college, student, any) & actual registration
    for (const [idx, targetRole] of ['citizen', 'college', 'student'].entries()) {
      const randRes = await reqJson(appUrl, `/api/auth/random-profile?role=${targetRole}`);
      assert.equal(randRes.status, 200);
      const p = randRes.data.profile;
      assert.equal(p.role, targetRole);
      assert.ok(p.fullName && p.fullName.length > 2);
      assert.match(p.dateOfBirth, /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(['MALE', 'FEMALE'].includes(p.gender));
      assert.ok(p.districtId > 0 && p.talukaId > 0);
      if (targetRole === 'citizen') {
        assert.ok(p.surname && p.surname.length > 1);
      } else {
        assert.ok(p.instituteId > 0);
        assert.ok(Array.isArray(p.institutes) && p.institutes.length > 0);
      }
      if (targetRole === 'student') {
        assert.ok(['9', '10', '11', '12'].includes(p.grade));
      }

      // Verify generated random details register cleanly with zero validation error
      const mob = `844444440${idx}`;
      const rOtp = await reqJson(appUrl, '/api/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ mobile: mob }),
      });
      const rVer = await reqJson(appUrl, '/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ otpToken: rOtp.data.otpToken, otp: '1234', device: rOtp.data.device, mobile: mob }),
      });
      const rReg = await reqJson(appUrl, '/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          otpToken: rVer.data.otpToken,
          mobile: mob,
          role: p.role,
          name: p.name,
          fullName: p.fullName,
          surname: p.surname,
          dateOfBirth: p.dateOfBirth,
          gender: p.gender,
          grade: p.grade,
          districtId: p.districtId,
          talukaId: p.talukaId,
          instituteId: p.instituteId,
          device: rVer.data.device,
        }),
      });
      assert.equal(rReg.status, 200);
      assert.equal(rReg.data.user.role, targetRole);
    }

    const randAny = await reqJson(appUrl, '/api/auth/random-profile?role=any');
    assert.equal(randAny.status, 200);
    assert.ok(['citizen', 'college', 'student'].includes(randAny.data.profile.role));

    const randInvalid = await reqJson(appUrl, '/api/auth/random-profile?role=invalid_role');
    assert.equal(randInvalid.status, 400);

    // Verify large expanded name pools across male, female, middle, and surname lists
    assert.ok(MALE_FIRST_NAMES.length >= 120);
    assert.ok(FEMALE_FIRST_NAMES.length >= 120);
    assert.ok(MIDDLE_NAMES.length >= 70);
    assert.ok(SURNAMES.length >= 100);

    // Search fallback when taluka school lookup is empty
    const fallbackClient = {
      async getDistricts() {
        return { districts: [{ id: 1, nameEn: 'D1', talukas: [{ id: 10, nameEn: 'T1' }] }] };
      },
      async getSchoolsByTaluka() {
        return { items: [] };
      },
      async searchInstitutes(kind, q) {
        if (kind === 'schools' && q === 'school') {
          return { items: [{ id: 777, districtId: 1, name: 'Fallback School' }] };
        }
        return { items: [] };
      },
    };
    const fallbackProfile = await generateRandomProfile({ g3qClient: fallbackClient, role: 'student' });
    assert.equal(fallbackProfile.instituteId, 777);

    // 9. Isolation sanity: runtime files in Question Maker do not import parent project
    const runtimeFiles = ['server.js', 'cli.js', 'lib/g3qClient.js', 'lib/questionSolver.js', 'lib/storage.js', 'lib/quizRunner.js', 'lib/randomProfile.js', 'lib/vault.js', 'lib/proxyManager.js'];
    for (const rel of runtimeFiles) {
      const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
      assert.equal(/require\(['"]\.\.\//.test(src), false, `${rel} must not require parent project files`);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await mock.close();
    await fsp.rm(tempDataDir, { recursive: true, force: true });
  }
});

test('Delete Account & Max 3x Replay System: auto-delete, manual delete+re-OTP, 3/3 limit enforcement, and zero raw PII', async () => {
  const mock = await startMockG3QServer();
  const tempDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'qm-delete-test-'));
  const g3qClient = new G3QClient({
    apiBaseUrl: mock.baseUrl,
    quizBaseUrl: mock.baseUrl,
  });
  const { server, storage } = createApp({ dataDir: tempDataDir, g3qClient });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const appUrl = `http://127.0.0.1:${addr.port}`;
  const targetMobile = '9123456789';

  async function registerFreshViaApi(otpOverride = null, otpTokenOverride = null, deviceOverride = null) {
    let otpToken = otpTokenOverride;
    let device = deviceOverride;
    if (!otpToken) {
      const otpReq = await reqJson(appUrl, '/api/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ mobile: targetMobile }),
      });
      assert.equal(otpReq.status, 200);
      assert.equal(otpReq.data.case, 'signup');
      otpToken = otpReq.data.otpToken;
      device = otpReq.data.device;
    }

    const ver = await reqJson(appUrl, '/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ otpToken, otp: otpOverride || '1234', device, mobile: targetMobile }),
    });
    assert.equal(ver.status, 200);
    assert.equal(ver.data.needsSignup, true);

    const randProf = await reqJson(appUrl, '/api/auth/random-profile?role=citizen');
    assert.equal(randProf.status, 200);
    const p = randProf.data.profile;

    const reg = await reqJson(appUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        otpToken: ver.data.otpToken,
        mobile: targetMobile,
        role: 'citizen',
        name: p.name,
        fullName: p.fullName,
        surname: p.surname,
        dateOfBirth: p.dateOfBirth,
        gender: p.gender,
        districtId: p.districtId,
        talukaId: p.talukaId,
        device: ver.data.device,
      }),
    });
    assert.equal(reg.status, 200);
    assert.ok(reg.data.token);
    return reg.data;
  }

  async function runAutoAndWait({ token, user, autoDeleteAfter = false }) {
    const startRes = await reqJson(appUrl, '/api/quiz/auto-run', {
      method: 'POST',
      body: JSON.stringify({
        token,
        user,
        mobile: targetMobile,
        language: 'en',
        pacingMode: 'fast',
        perQuestionDelayMs: 5,
        autoDeleteAfter,
      }),
    });
    assert.equal(startRes.status, 200);
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 40));
      const st = await reqJson(appUrl, `/api/quiz/run-status?runId=${startRes.data.runId}`);
      if (st.data.status !== 'running') return st.data;
    }
    throw new Error('Timed out waiting for auto-run quiz');
  }

  try {
    // 0. Guardrails on G3QClient.deleteAccount (missing consent & expired JWT before network)
    await assert.rejects(
      () => g3qClient.deleteAccount('tok_9123456789', { consentAccepted: false }),
      (err) => err.status === 400
    );
    const expiredHeader = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const expiredPayload = Buffer.from(JSON.stringify({ id: 'u1', exp: Math.floor(Date.now() / 1000) - 120 })).toString('base64url');
    await assert.rejects(
      () => g3qClient.deleteAccount(`${expiredHeader}.${expiredPayload}.sig`, { consentAccepted: true }),
      (err) => err.status === 401
    );

    // Enable vault persistence temporarily so we verify removeAccount cleanup on deletion too
    await reqJson(appUrl, '/api/privacy/settings', {
      method: 'POST',
      body: JSON.stringify({ ephemeralAccountMode: false }),
    });

    // Initial usage lookup -> 0 / 3
    const usage0 = await reqJson(appUrl, `/api/auth/number-usage?mobile=${targetMobile}`);
    assert.equal(usage0.status, 200);
    assert.equal(usage0.data.usage.deleteCount, 0);
    assert.equal(usage0.data.usage.remainingDeletes, 3);
    assert.equal(usage0.data.usage.limitReached, false);

    // Cycle 1: Sign Up -> Auto-Quiz with autoDeleteAfter: true -> 1 / 3 deletes used
    const reg1 = await registerFreshViaApi();
    const accs1 = await reqJson(appUrl, '/api/accounts');
    assert.equal(accs1.data.accounts.length, 1);

    const run1 = await runAutoAndWait({ token: reg1.token, user: reg1.user, autoDeleteAfter: true });
    assert.equal(run1.status, 'completed');
    assert.equal(run1.capturedCount, 7);
    assert.equal(run1.accountDeleted, true);
    assert.equal(run1.usage.deleteCount, 1);
    assert.equal(run1.usage.remainingDeletes, 2);
    assert.equal(run1.usage.playCount, 1);
    assert.equal(run1.usage.limitReached, false);
    assert.equal(mock.deleteCountsByMobile.get(targetMobile), 1);

    // Local saved account was removed upon deletion
    const accsAfterDel1 = await reqJson(appUrl, '/api/accounts');
    assert.equal(accsAfterDel1.data.accounts.length, 0);

    // Cycle 2: Sign Up (fresh fingerprint) -> Play WITHOUT auto-delete -> confirm alreadyPlayed -> Manual Delete + Request New OTP -> 2 / 3
    const reg2 = await registerFreshViaApi();
    assert.notEqual(reg2.device.fingerprint, reg1.device.fingerprint);

    const run2 = await runAutoAndWait({ token: reg2.token, user: reg2.user, autoDeleteAfter: false });
    assert.equal(run2.status, 'completed');
    assert.equal(run2.accountDeleted, false);
    assert.equal(run2.usage.deleteCount, 1);
    assert.equal(run2.usage.playCount, 2);

    // Starting again on same token hits already_played with tracked usage attached
    const already2 = await runAutoAndWait({ token: reg2.token, user: reg2.user, autoDeleteAfter: false });
    assert.equal(already2.status, 'already_played');
    assert.equal(already2.usage.deleteCount, 1);

    // Manual delete + requestNewOtp: true prepares next signup cycle immediately
    const del2 = await reqJson(appUrl, '/api/auth/delete-account', {
      method: 'POST',
      body: JSON.stringify({
        token: reg2.token,
        mobile: targetMobile,
        consentAccepted: true,
        requestNewOtp: true,
      }),
    });
    assert.equal(del2.status, 200);
    assert.equal(del2.data.deleted, true);
    assert.equal(del2.data.usage.deleteCount, 2);
    assert.equal(del2.data.usage.remainingDeletes, 1);
    assert.equal(del2.data.usage.limitReached, false);
    assert.equal(del2.data.otpResult.case, 'signup');
    assert.ok(del2.data.otpResult.otpToken);
    assert.notEqual(del2.data.otpResult.device.fingerprint, reg2.device.fingerprint);

    // Cycle 3: Use OTP returned from delete-account -> Register -> Auto-Quiz with autoDeleteAfter: true -> 3 / 3 (LIMIT REACHED)
    const reg3 = await registerFreshViaApi('1234', del2.data.otpResult.otpToken, del2.data.otpResult.device);
    const run3 = await runAutoAndWait({ token: reg3.token, user: reg3.user, autoDeleteAfter: true });
    assert.equal(run3.status, 'completed');
    assert.equal(run3.accountDeleted, true);
    assert.equal(run3.usage.deleteCount, 3);
    assert.equal(run3.usage.remainingDeletes, 0);
    assert.equal(run3.usage.playCount, 3);
    assert.equal(run3.usage.limitReached, true);
    assert.equal(mock.deleteCountsByMobile.get(targetMobile), 3);

    // Cycle 4: Register final 4th account -> autoDeleteAfter skips deletion cleanly (`delete_skipped_limit`), manual delete is blocked at 3/3
    const reg4 = await registerFreshViaApi();
    const run4 = await runAutoAndWait({ token: reg4.token, user: reg4.user, autoDeleteAfter: true });
    assert.equal(run4.status, 'completed');
    assert.equal(run4.accountDeleted, false);
    assert.equal(run4.deleteResult.skippedLimit, true);
    assert.equal(run4.deleteResult.deleted, false);
    assert.equal(run4.usage.deleteCount, 3);
    assert.equal(run4.usage.limitReached, true);
    // Upstream delete was NOT called a 4th time
    assert.equal(mock.deleteCountsByMobile.get(targetMobile), 3);

    // Manual delete blocked locally at 3/3
    const del4Blocked = await reqJson(appUrl, '/api/auth/delete-account', {
      method: 'POST',
      body: JSON.stringify({
        token: reg4.token,
        mobile: targetMobile,
        consentAccepted: true,
      }),
    });
    assert.equal(del4Blocked.status, 400);
    assert.equal(del4Blocked.data.limitReached, true);

    // Force-bypass local guard tests upstream server 400 rejection safely
    const del4Upstream = await reqJson(appUrl, '/api/auth/delete-account', {
      method: 'POST',
      body: JSON.stringify({
        token: reg4.token,
        mobile: targetMobile,
        consentAccepted: true,
        force: true,
      }),
    });
    assert.equal(del4Upstream.status, 400);
    assert.match(del4Upstream.data.message, /Maximum 3/i);

    // Privacy check: raw 10-digit mobile NEVER appears anywhere in number_usage.enc.json or bank files
    const usageFilePath = path.join(tempDataDir, 'number_usage.enc.json');
    const usageRawFile = fs.readFileSync(usageFilePath, 'utf8');
    assert.equal(usageRawFile.includes(targetMobile), false, 'Raw mobile must never appear in number_usage.enc.json');
    const bankRawFile = fs.readFileSync(storage.bankPath, 'utf8');
    assert.equal(bankRawFile.includes(targetMobile), false, 'Raw mobile must never appear in questions bank');

    // Wipe usage counters endpoint clears tracked counts
    const wipeRes = await reqJson(appUrl, '/api/privacy/usage', { method: 'DELETE' });
    assert.equal(wipeRes.status, 200);
    const usageAfterWipe = await reqJson(appUrl, `/api/auth/number-usage?mobile=${targetMobile}`);
    assert.equal(usageAfterWipe.data.usage.tracked, false);
    assert.equal(usageAfterWipe.data.usage.deleteCount, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await mock.close();
    await fsp.rm(tempDataDir, { recursive: true, force: true });
  }
});

test('Cookie / Session Opening, Visible Accounts, and Ultra-Fast Single-Call Delete', async () => {
  const mock = await startMockG3QServer();
  const tempDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'qm-cookie-test-'));
  const g3qClient = new G3QClient({
    apiBaseUrl: mock.baseUrl,
    quizBaseUrl: mock.baseUrl,
  });
  const { server } = createApp({ dataDir: tempDataDir, g3qClient });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const appUrl = `http://127.0.0.1:${server.address().port}`;
  const targetMobile = '9222333444';

  try {
    // 1. Cookie & token extraction formats
    assert.equal(extractTokenFromInput('Bearer eyJaaa.bbb.ccc'), 'eyJaaa.bbb.ccc');
    assert.equal(extractTokenFromInput('foo=1; token=eyJ111.222.333; auth_token=eyJ111.222.333'), 'eyJ111.222.333');
    assert.equal(
      extractTokenFromInput(JSON.stringify({ state: { token: 'eyJjson.tok.val', isAuthenticated: true } })),
      'eyJjson.tok.val'
    );
    assert.throws(() => extractTokenFromInput('_ga=GA1.2.123456'), /Google Analytics/i);

    // 2. Enable Encrypted Vault persistence so accounts remain visible across reloads & requests
    await reqJson(appUrl, '/api/privacy/settings', {
      method: 'POST',
      body: JSON.stringify({ ephemeralAccountMode: false }),
    });

    // 3. Sign up new account -> returns sessionBundle with Set-Cookie + token + localStorage script
    const otpReq = await reqJson(appUrl, '/api/auth/otp/request', {
      method: 'POST',
      body: JSON.stringify({ mobile: targetMobile }),
    });
    const otpVer = await reqJson(appUrl, '/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ otpToken: otpReq.data.otpToken, otp: '1234', device: otpReq.data.device, mobile: targetMobile }),
    });
    const randProf = await reqJson(appUrl, '/api/auth/random-profile?role=citizen');
    const p = randProf.data.profile;
    const reg = await reqJson(appUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        otpToken: otpVer.data.otpToken,
        mobile: targetMobile,
        role: 'citizen',
        name: p.name,
        fullName: p.fullName,
        surname: p.surname,
        dateOfBirth: p.dateOfBirth,
        gender: p.gender,
        districtId: p.districtId,
        talukaId: p.talukaId,
        device: otpVer.data.device,
      }),
    });
    assert.equal(reg.status, 200);
    assert.ok(reg.data.sessionBundle);
    assert.ok(reg.data.sessionBundle.cookieString.includes(`token=${reg.data.token}`));
    assert.ok(reg.data.sessionBundle.cookieString.includes(`g3q_sid=sid_${targetMobile}`));
    assert.ok(reg.data.sessionBundle.consoleLoginScript.includes('ggq:v1:session'));
    assert.ok(reg.data.sessionBundle.bookmarkletHref.startsWith('javascript:'));

    // 4. Saved account is visible in /api/accounts (masked, without exposing raw token directly)
    const accList = await reqJson(appUrl, '/api/accounts');
    assert.equal(accList.status, 200);
    assert.equal(accList.data.accounts.length, 1);
    assert.equal(accList.data.accounts[0].hasToken, true);
    assert.equal(accList.data.accounts[0].token, undefined);

    // 5. Fetch sessionBundle & live status for saved account
    const sessInspect = await reqJson(appUrl, '/api/accounts/session', {
      method: 'POST',
      body: JSON.stringify({ accountId: accList.data.accounts[0].id, inspectLive: true }),
    });
    assert.equal(sessInspect.status, 200);
    assert.ok(sessInspect.data.sessionBundle.cookieString.includes(`g3q_sid=sid_${targetMobile}`));
    assert.equal(sessInspect.data.currentSession, null);

    // 6. Open existing account directly via pasted cookie string (/api/auth/token-login)
    const cookieLogin = await reqJson(appUrl, '/api/auth/token-login', {
      method: 'POST',
      body: JSON.stringify({
        cookie: 'g3q_sid=sid_9876543210; token=tok_9876543210; auth_token=tok_9876543210',
        mobile: '9876543210',
      }),
    });
    assert.equal(cookieLogin.status, 200);
    assert.equal(cookieLogin.data.user.name, 'Existing Tester');
    assert.ok(cookieLogin.data.sessionBundle.cookieString.includes('token=tok_9876543210'));

    // 7. Fast Single-Call Delete: verify GET /api/users/me is NOT called before DELETE /api/users/me
    const getMeBeforeDelete = mock.counters.getMeCalls;
    const delFast = await reqJson(appUrl, '/api/auth/delete-account', {
      method: 'POST',
      body: JSON.stringify({
        accountId: accList.data.accounts[0].id,
        mobile: targetMobile,
        consentAccepted: true,
      }),
    });
    assert.equal(delFast.status, 200);
    assert.equal(delFast.data.deleted, true);
    assert.equal(typeof delFast.data.durationMs, 'number');
    assert.equal(mock.counters.getMeCalls, getMeBeforeDelete, 'Fast delete must skip redundant pre-check GET /users/me');

    // Only non-deleted account (Existing Tester) remains visible!
    const accAfterDelete = await reqJson(appUrl, '/api/accounts');
    assert.equal(accAfterDelete.data.accounts.length, 1);
    assert.equal(accAfterDelete.data.accounts[0].name, 'Existing Tester');

    // 8. 404 Already-Deleted Resilience in G3QClient.deleteAccount
    const res404Client = new G3QClient({
      apiBaseUrl: mock.baseUrl,
      fetchImpl: async () =>
        new Response(JSON.stringify({ success: false, message: 'Account not found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        }),
    });
    const delGone = await res404Client.deleteAccount('tok_gone', { consentAccepted: true });
    assert.equal(delGone.success, true);
    assert.equal(delGone.alreadyGone, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await mock.close();
    await fsp.rm(tempDataDir, { recursive: true, force: true });
  }
});

test('Multi-Account Batch Queue & Parallel Quiz Runner: bulk OTP, bulk cookie import, concurrent quizzes & error isolation', async () => {
  const mock = await startMockG3QServer();
  const tempDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'qm-batch-test-'));
  const g3qClient = new G3QClient({
    apiBaseUrl: mock.baseUrl,
    quizBaseUrl: mock.baseUrl,
  });
  const { server, storage } = createApp({ dataDir: tempDataDir, g3qClient });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const appUrl = `http://127.0.0.1:${server.address().port}`;
  const mobiles = ['9311111111', '9322222222', '9333333333'];

  try {
    // 1. Bulk OTP request across 3 user-owned numbers concurrently
    const bulkOtp = await reqJson(appUrl, '/api/auth/bulk-otp-request', {
      method: 'POST',
      body: JSON.stringify({ mobiles, concurrency: 3 }),
    });
    assert.equal(bulkOtp.status, 200);
    assert.equal(bulkOtp.data.total, 3);
    assert.equal(bulkOtp.data.results.filter((r) => r.ok).length, 3);

    // Register all 3 numbers
    const tokens = [];
    for (let i = 0; i < mobiles.length; i++) {
      const r = bulkOtp.data.results[i];
      const ver = await reqJson(appUrl, '/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ otpToken: r.otpToken, otp: '1234', device: r.device, mobile: mobiles[i] }),
      });
      const randProf = await reqJson(appUrl, '/api/auth/random-profile?role=citizen');
      const p = randProf.data.profile;
      const reg = await reqJson(appUrl, '/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          otpToken: ver.data.otpToken,
          mobile: mobiles[i],
          role: 'citizen',
          name: p.name,
          fullName: p.fullName,
          surname: p.surname,
          dateOfBirth: p.dateOfBirth,
          gender: p.gender,
          districtId: p.districtId,
          talukaId: p.talukaId,
          device: ver.data.device,
        }),
      });
      assert.equal(reg.status, 200);
      tokens.push(reg.data.token);
    }

    // 2. Bulk cookie/token import (2 valid lines + 1 bad line -> partial success without crashing)
    const bulkTok = await reqJson(appUrl, '/api/auth/bulk-token-login', {
      method: 'POST',
      body: JSON.stringify({
        rawText: `${mobiles[0]}|token=${tokens[0]}; auth_token=${tokens[0]}\nBearer ${tokens[1]}\n_ga=GA1.2.9999`,
        concurrency: 3,
      }),
    });
    assert.equal(bulkTok.status, 200);
    assert.equal(bulkTok.data.openedCount, 2);
    assert.equal(bulkTok.data.failedCount, 1);

    // 3. Start Parallel Batch Quiz Run with 3 valid accounts + 1 invalid token (error isolation!)
    const batchStart = await reqJson(appUrl, '/api/quiz/batch-run', {
      method: 'POST',
      body: JSON.stringify({
        concurrency: 3,
        language: 'en',
        pacingMode: 'fast',
        perQuestionDelayMs: 5,
        autoDeleteAfter: true,
        items: [
          { token: tokens[0], mobile: mobiles[0], label: 'Acc 1' },
          { token: tokens[1], mobile: mobiles[1], label: 'Acc 2' },
          { token: tokens[2], mobile: mobiles[2], label: 'Acc 3' },
          { cookie: '_ga=GA1.2.invalid', label: 'Bad Cookie' },
        ],
      }),
    });
    assert.equal(batchStart.status, 200);
    assert.ok(batchStart.data.batchId);

    let batchState = null;
    for (let i = 0; i < 80; i++) {
      await new Promise((r) => setTimeout(r, 40));
      const st = await reqJson(appUrl, `/api/quiz/batch-status?batchId=${encodeURIComponent(batchStart.data.batchId)}`);
      if (st.data.status !== 'running') {
        batchState = st.data;
        break;
      }
    }
    assert.ok(batchState, 'Batch should complete within timeout');
    assert.equal(batchState.status, 'completed');
    assert.equal(batchState.total, 4);
    assert.equal(batchState.completed, 3);
    assert.equal(batchState.deleted, 3);
    assert.equal(batchState.failed, 1);
    assert.equal(batchState.totalUniqueQuestions, 7);

    // Verify all 3 mobiles recorded 1 delete & 1 play safely without race corruption
    for (const m of mobiles) {
      const u = await storage.getNumberUsage(m);
      assert.equal(u.deleteCount, 1);
      assert.equal(u.playCount, 1);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await mock.close();
    await fsp.rm(tempDataDir, { recursive: true, force: true });
  }
});

test('Authorized Own-Device SMS Webhook: secret auth, OTP parsing, mobile matching, toggle & secret rotation', async () => {
  const tempDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'qm-webhook-test-'));
  const { server } = createApp({ dataDir: tempDataDir });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const appUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. OTP extraction accuracy (including CP-KCGGUJ-S "@ t p" obfuscated format & date/year noise)
    assert.equal(extractOtpFromSmsText('4821 is your G3Q verification code.'), '4821');
    assert.equal(extractOtpFromSmsText('Your OTP for Gujarat Quiz in 2026 is 739104. Rs. 1500 prize'), '739104');
    assert.equal(
      extractOtpFromSmsText(
        'CP-KCGGUJ-S\n16-12-2026 | 07:39 pm\nYour verification @ t p  is 4821. Enter this code to complete your registration. Welcome to Gujarat Gyan Guru Quiz 2026!',
        'CP-KCGGUJ-S'
      ),
      '4821'
    );
    assert.equal(
      extractOtpFromSmsText(
        'Your verification @ t p  is 2048. Enter this code to complete your registration. Welcome to Gujarat Gyan Guru Quiz 2026!'
      ),
      '2048'
    );
    assert.equal(extractOtpFromSmsText('XX-ANYTITLE: Use 5839 to proceed. 16-12-2026 07:39 pm', 'XX-ANYTITLE'), '5839');
    assert.equal(extractOtpFromSmsText('Hi 9876543210, 7412 is your secret access value.'), '7412');
    assert.equal(extractOtpFromSmsText('No digits here'), null);

    // 2. Load initial webhook config
    const cfg1 = await reqJson(appUrl, '/api/sms-webhook/config');
    assert.equal(cfg1.status, 200);
    assert.equal(cfg1.data.enabled, true);
    assert.ok(cfg1.data.secret && cfg1.data.secret.length >= 16);
    const secret1 = cfg1.data.secret;

    // 3. Reject missing / invalid secret
    const badPush = await reqJson(appUrl, '/api/sms-webhook/push', {
      method: 'POST',
      body: JSON.stringify({ message: 'Your G3Q OTP is 1234', mobile: '9455551234' }),
    });
    assert.equal(badPush.status, 401);

    // 4. Valid POST push with header secret + addressed mobile
    const goodPush = await reqJson(appUrl, '/api/sms-webhook/push', {
      method: 'POST',
      headers: { 'x-qm-webhook-secret': secret1 },
      body: JSON.stringify({
        message: 'Your G3Q OTP is 4821. Valid for 5 minutes.',
        mobile: '9455551234',
        sender: 'VM-G3Q',
      }),
    });
    assert.equal(goodPush.status, 200);
    assert.equal(goodPush.data.entry.otp, '4821');
    assert.equal(goodPush.data.entry.maskedMobile, '••••••1234');

    // Polling matches the addressed number and does not leak to another number
    const pollMatch = await reqJson(appUrl, '/api/sms-webhook/poll?mobile=9455551234');
    assert.equal(pollMatch.data.otpEntry.otp, '4821');
    const pollOther = await reqJson(appUrl, '/api/sms-webhook/poll?mobile=9499999999');
    assert.equal(pollOther.data.otpEntry, null);

    // 5. GET push (unaddressed) works for simple Android shortcuts
    const getPush = await fetch(
      `${appUrl}/api/sms-webhook/push?secret=${encodeURIComponent(secret1)}&message=${encodeURIComponent('G3Q code 7392')}`
    );
    assert.equal(getPush.status, 200);
    const getPushJson = await getPush.json();
    assert.equal(getPushJson.entry.otp, '7392');

    const pollUnaddressed = await reqJson(appUrl, '/api/sms-webhook/poll?mobile=9499999999');
    assert.equal(pollUnaddressed.data.otpEntry.otp, '7392');

    // 5b. Last 3-4 messages checking: when newer generic SMS arrive after G3Q SMS, poll?limit=4 returns up to 4 and prioritizes G3Q
    await reqJson(appUrl, '/api/sms-webhook/push', {
      method: 'POST',
      headers: { 'x-qm-webhook-secret': secret1 },
      body: JSON.stringify({ message: 'Bank alert code 5555', mobile: '9455551234', sender: 'HDFC' }),
    });
    await reqJson(appUrl, '/api/sms-webhook/push', {
      method: 'POST',
      headers: { 'x-qm-webhook-secret': secret1 },
      body: JSON.stringify({ message: 'Promo code 8888', mobile: '9455551234', sender: 'SHOP' }),
    });
    const pollMulti = await reqJson(appUrl, '/api/sms-webhook/poll?mobile=9455551234&limit=4');
    assert.equal(pollMulti.data.checkedCount, 4);
    assert.equal(pollMulti.data.otpEntries.length, 4);
    assert.equal(pollMulti.data.otpEntry.otp, '4821'); // G3Q message prioritized over newer non-G3Q messages!

    // Batch `messages` array (last 4 messages where 1st/last have no OTP) extracts G3Q OTP cleanly
    const batchMsgRes = await reqJson(appUrl, '/api/sms-webhook/push', {
      method: 'POST',
      headers: { 'x-qm-webhook-secret': secret1 },
      body: JSON.stringify({
        mobile: '9455551234',
        messages: [
          { message: 'Welcome message without code', sender: 'INFO' },
          { message: 'Your G3Q OTP is 6190', sender: 'VM-G3Q' },
          { message: 'Other code 9999', sender: 'OTHER' },
          { message: 'Thank you!', sender: 'CARRIER' },
        ],
      }),
    });
    assert.equal(batchMsgRes.status, 200);
    assert.equal(batchMsgRes.data.entry.otp, '6190');

    // 6. Toggle disable blocks pushes cleanly
    await reqJson(appUrl, '/api/sms-webhook/toggle', {
      method: 'POST',
      body: JSON.stringify({ enabled: false }),
    });
    const disabledPush = await reqJson(appUrl, '/api/sms-webhook/push', {
      method: 'POST',
      headers: { 'x-qm-webhook-secret': secret1 },
      body: JSON.stringify({ message: 'OTP 1111' }),
    });
    assert.equal(disabledPush.status, 403);
    await reqJson(appUrl, '/api/sms-webhook/toggle', {
      method: 'POST',
      body: JSON.stringify({ enabled: true }),
    });

    // 7. Rotate secret invalidates old secret
    const rot = await reqJson(appUrl, '/api/sms-webhook/rotate-secret', { method: 'POST', body: '{}' });
    assert.equal(rot.status, 200);
    assert.notEqual(rot.data.secret, secret1);
    const staleSecretPush = await reqJson(appUrl, '/api/sms-webhook/push', {
      method: 'POST',
      headers: { 'x-qm-webhook-secret': secret1 },
      body: JSON.stringify({ message: 'OTP 2222' }),
    });
    assert.equal(staleSecretPush.status, 401);

    // 8. Clear inbox & confirm zero raw mobile stored in sms_webhook.enc.json
    await reqJson(appUrl, '/api/sms-webhook/inbox', { method: 'DELETE' });
    const pollEmpty = await reqJson(appUrl, '/api/sms-webhook/poll?mobile=9455551234');
    assert.equal(pollEmpty.data.otpEntry, null);

    const cfgFileRaw = fs.readFileSync(path.join(tempDataDir, 'sms_webhook.enc.json'), 'utf8');
    assert.equal(cfgFileRaw.includes('9455551234'), false);
    assert.equal(cfgFileRaw.includes(rot.data.secret), false, 'Webhook secret must be encrypted on disk');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fsp.rm(tempDataDir, { recursive: true, force: true });
  }
});
