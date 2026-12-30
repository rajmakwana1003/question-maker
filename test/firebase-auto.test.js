'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const { createApp } = require('../server');
const { G3QClient } = require('../lib/g3qClient');
const {
  cleanIndianPhone,
  phonesFromDevice,
  phonesFromMessagesRanked,
  phoneFromMessages,
  probePanel,
  extractDevicesFromPanel,
  getLastMsgKey,
  waitForOtp,
} = require('../lib/firebasePanel');

test('Firebase Panel Scanner, Device Extractor, and Parallel Auto-Engine end-to-end', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'qm-fb-test-'));
  let otpRequested = false;

  const mockFirebase = http.createServer((req, res) => {
    const urlPath = req.url.split('?')[0];
    res.setHeader('Content-Type', 'application/json');

    if (urlPath === '/.json') {
      res.end(JSON.stringify({ clients: true, messages: true }));
      return;
    }
    if (urlPath === '/clients.json') {
      res.end(JSON.stringify({
        dev_offline: { status: 'offline', mobNo: '9876543210' },
        dev_online: { status: 'online', sims: [{ phoneNumber: '+91 9825012345' }] },
      }));
      return;
    }
    if (urlPath === '/messages/dev_online.json') {
      const base = { '1001': { sender: 'BANK', body: 'Rs 500 debited' } };
      if (otpRequested) {
        base['1002'] = { sender: 'G3Q', body: 'Your G3Q Quiz verification OTP is 5678' };
      }
      res.end(JSON.stringify(base));
      return;
    }
    if (urlPath === '/messages/dev_offline.json') {
      res.end(JSON.stringify({ '1001': { sender: 'INFO', body: 'Hello' } }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify(null));
  });

  const mockG3q = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
    res.setHeader('Content-Type', 'application/json');

    if (req.url === '/api/auth/otp/request') {
      if (body.mobile === '9825012345') {
        setTimeout(() => { otpRequested = true; }, 120);
      }
      res.end(JSON.stringify({ success: true, otp_token: `tok_${body.mobile}`, maskedMobile: '••••••2345' }));
      return;
    }
    if (req.url === '/api/auth/otp/verify') {
      if (body.otp === '5678') {
        res.end(JSON.stringify({ success: true, needsSignup: true, otp_token: body.otp_token }));
      } else {
        res.statusCode = 400;
        res.end(JSON.stringify({ success: false, message: 'Invalid OTP' }));
      }
      return;
    }
    if (req.url.startsWith('/api/geography/districts')) {
      res.end(JSON.stringify({
        success: true,
        districts: [{ id: 1, name: 'Ahmedabad', talukas: [{ id: 269, name: 'Ahmedabad City' }] }],
      }));
      return;
    }
    if (req.url === '/api/auth/citizen/register') {
      const payload = Buffer.from(JSON.stringify({ id: 999, role: 'citizen' })).toString('base64url');
      const token = `eyJhbGciOiJIUzI1NiJ9.${payload}.sig`;
      res.end(JSON.stringify({
        success: true,
        token,
        user: { id: 999, name: `${body.name} ${body.surname}`, role: 'citizen', district: 'Ahmedabad', taluka: 'Ahmedabad City' },
      }));
      return;
    }
    if (req.url === '/api/auth/device/enroll') {
      res.end(JSON.stringify({ success: true }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ success: false }));
  });

  await Promise.all([
    new Promise((r) => mockFirebase.listen(0, '127.0.0.1', r)),
    new Promise((r) => mockG3q.listen(0, '127.0.0.1', r)),
  ]);

  const fbUrl = `http://127.0.0.1:${mockFirebase.address().port}/`;
  const g3qBase = `http://127.0.0.1:${mockG3q.address().port}/api`;

  const g3qClient = new G3QClient({ apiBaseUrl: g3qBase, quizBaseUrl: g3qBase });
  const { server } = createApp({ dataDir: tmpDir, g3qClient });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const appBase = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Scan panel
    const scanRes = await fetch(`${appBase}/api/firebase/panels`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'scan', urlsText: fbUrl }),
    }).then((r) => r.json());
    assert.equal(scanRes.success, true);
    assert.equal(scanRes.aliveCount, 1);

    // 2. Extract devices (online first)
    const extRes = await fetch(`${appBase}/api/firebase/devices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: [fbUrl] }),
    }).then((r) => r.json());
    assert.equal(extRes.success, true);
    assert.equal(extRes.devices.length, 2);
    assert.equal(extRes.devices[0].phone, '9825012345');
    assert.equal(extRes.devices[0].source, 'device');

    // 3. Run Firebase Auto-Engine on the online device
    const startRes = await fetch(`${appBase}/api/firebase/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'start',
        devices: [extRes.devices[0]],
        concurrency: 2,
        otpTimeoutSec: 5,
        signupRole: 'citizen',
        quizMode: 'none',
      }),
    }).then((r) => r.json());
    assert.equal(startRes.success, true);

    // Poll until completed
    let finalRun = null;
    for (let i = 0; i < 40; i++) {
      const st = await fetch(`${appBase}/api/firebase/run?runId=${encodeURIComponent(startRes.run.runId)}`).then((r) => r.json());
      if (st.run && st.run.status !== 'running') {
        finalRun = st.run;
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }

    assert.ok(finalRun);
    assert.equal(finalRun.status, 'completed');
    assert.equal(finalRun.stats.success, 1, JSON.stringify(finalRun.logs));
    assert.equal(finalRun.stats.registered, 1);
    assert.equal(finalRun.stats.failed, 0);
  } finally {
    await Promise.all([
      new Promise((r) => server.close(r)),
      new Promise((r) => mockFirebase.close(r)),
      new Promise((r) => mockG3q.close(r)),
    ]);
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('Firebase Auto-Engine 3x cycle replay: already-played auto-delete, OTP cooldown wait, and 3x signup + quiz + delete loop', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'qm-fb-3x-'));
  let msgSeq = 1797500000000;
  const firebaseMsgs = {
    zzzzzzzz_panelxlucky: { __pinned: true, pinned: true, timestamp: 9999999999999, message: 'Banner 9999' },
  };
  let otpCounter = 0;
  let cooldownTriggered = false;
  let accountExists = true;
  let accountPlayed = true;
  let mockDeleteCount = 0;
  let currentOtp = null;
  let currentOtpToken = null;

  const qmHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const qmJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.ok(qmHtml.includes('id="select-fb-cycles"'));
  assert.ok(qmHtml.includes('id="chk-auto-replay-3x"'));
  assert.ok(qmJs.includes('cyclesPerNumber'));

  const mockFirebase = http.createServer((req, res) => {
    const p = req.url.split('?')[0];
    res.setHeader('Content-Type', 'application/json');
    if (p === '/.json') return res.end(JSON.stringify({ devices: true, messages: true }));
    if (p === '/devices.json') {
      return res.end(JSON.stringify({
        cid_replay: { status: 'online', mobNo: '9825099999' },
      }));
    }
    if (p === '/messages/cid_replay.json') {
      return res.end(JSON.stringify(firebaseMsgs));
    }
    res.end('null');
  });

  const mockG3q = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
    res.setHeader('Content-Type', 'application/json');

    if (req.url.startsWith('/api/geography/districts')) {
      return res.end(JSON.stringify({
        success: true,
        districts: [{ id: 1, nameEn: 'Ahmedabad', talukas: [{ id: 11, nameEn: 'City' }] }],
      }));
    }
    if (req.url === '/api/auth/otp/request') {
      otpCounter += 1;
      if (otpCounter === 2 && !cooldownTriggered) {
        cooldownTriggered = true;
        res.statusCode = 429;
        return res.end(JSON.stringify({ success: false, message: 'Please wait 1 seconds', resendSeconds: 1 }));
      }
      currentOtp = String(4100 + otpCounter);
      currentOtpToken = `otp_tok_${otpCounter}`;
      msgSeq += 1000;
      const key = String(msgSeq);
      setTimeout(() => {
        firebaseMsgs[key] = {
          type: 'incoming',
          sender: 'VM-G3Q',
          timestamp: msgSeq,
          message: `Your G3Q verification OTP is ${currentOtp}.`,
        };
      }, 80);
      return res.end(JSON.stringify({
        success: true,
        otp_token: currentOtpToken,
        case: accountExists ? 'login' : 'signup',
        resendSeconds: 30,
      }));
    }
    if (req.url === '/api/auth/otp/verify') {
      if (body.otp !== currentOtp) {
        res.statusCode = 400;
        return res.end(JSON.stringify({ success: false, message: 'Invalid OTP' }));
      }
      if (!accountExists) {
        return res.end(JSON.stringify({ success: true, needsSignup: true, otp_token: `signup_${otpCounter}` }));
      }
      return res.end(JSON.stringify({
        success: true,
        token: `tok_${otpCounter}`,
        user: { id: `u_${otpCounter}`, name: 'Existing User', role: 'citizen', mobile: '••••••9999' },
      }));
    }
    if (req.url === '/api/auth/citizen/register') {
      accountExists = true;
      accountPlayed = false;
      return res.end(JSON.stringify({
        success: true,
        token: `tok_${otpCounter}`,
        user: { id: `u_${otpCounter}`, name: body.name || 'Fresh', role: 'citizen', mobile: '••••••9999' },
      }));
    }
    if (req.url === '/api/auth/device/enroll') {
      return res.end(JSON.stringify({ success: true }));
    }
    if (req.url === '/api/users/me' && req.method === 'DELETE') {
      if (mockDeleteCount >= 3) {
        res.statusCode = 400;
        return res.end(JSON.stringify({ success: false, message: 'Maximum 3 account deletions allowed.' }));
      }
      mockDeleteCount += 1;
      accountExists = false;
      accountPlayed = false;
      return res.end(JSON.stringify({ success: true, ok: true }));
    }
    if (req.url === '/api/sessions' && req.method === 'POST') {
      if (accountPlayed) {
        res.statusCode = 400;
        return res.end(JSON.stringify({ success: false, message: 'Already participated in this week quiz.' }));
      }
      return res.end(JSON.stringify({
        success: true,
        sessionId: `sess_${otpCounter}`,
        questionCount: 1,
        startedAt: Date.now() - 51000,
        week: 7,
        quizTitle: 'Week 7 Test',
      }));
    }
    if (req.url === '/api/sessions/current') {
      return res.end(JSON.stringify({
        success: true,
        session: accountPlayed ? { sessionId: 'old_s', status: 'submitted', correctCount: 1, questionCount: 1, week: 7 } : null,
      }));
    }
    if (/^\/api\/sessions\/[^/]+\/open$/.test(req.url)) return res.end(JSON.stringify({ success: true }));
    if (/^\/api\/sessions\/[^/]+$/.test(req.url)) return res.end(JSON.stringify({ success: true, status: 'in_progress', questions: [], progress: {} }));
    if (/^\/api\/sessions\/[^/]+\/next$/.test(req.url)) {
      return res.end(JSON.stringify({
        success: true,
        done: false,
        question: { id: `q_${otpCounter}`, order: 1, type: 'true_false', question: `Cycle question ${otpCounter}?`, options: { a: 'True', b: 'False' } },
      }));
    }
    if (/^\/api\/sessions\/[^/]+\/questions\/[^/]+\/progress$/.test(req.url)) {
      return res.end(JSON.stringify({
        success: true,
        correct: true,
        selectedAnswer: ['a'],
        question: {
          id: `q_${otpCounter}`,
          order: 1,
          type: 'true_false',
          question: `Cycle question ${otpCounter}?`,
          options: { a: 'True', b: 'False' },
          answer: { mode: 'single', value: 'a' },
        },
      }));
    }
    if (/^\/api\/sessions\/[^/]+\/submit$/.test(req.url)) {
      accountPlayed = true;
      return res.end(JSON.stringify({ success: true, status: 'submitted', correctCount: 1, questionCount: 1, percentage: 100 }));
    }
    if (/^\/api\/sessions\/[^/]+\/result$/.test(req.url)) {
      return res.end(JSON.stringify({ success: true, status: 'submitted', correctCount: 1, questionCount: 1, percentage: 100 }));
    }
    res.end(JSON.stringify({ success: true }));
  });

  await Promise.all([
    new Promise((r) => mockFirebase.listen(0, '127.0.0.1', r)),
    new Promise((r) => mockG3q.listen(0, '127.0.0.1', r)),
  ]);

  const fbUrl = `http://127.0.0.1:${mockFirebase.address().port}/`;
  const g3qBase = `http://127.0.0.1:${mockG3q.address().port}/api`;
  const g3qClient = new G3QClient({ apiBaseUrl: g3qBase, quizBaseUrl: g3qBase });
  const { server, storage } = createApp({ dataDir: tmpDir, g3qClient });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const appBase = `http://127.0.0.1:${server.address().port}`;

  try {
    const extRes = await fetch(`${appBase}/api/firebase/devices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: [fbUrl] }),
    }).then((r) => r.json());
    assert.equal(extRes.success, true);
    assert.equal(extRes.devices.length, 1);

    const startRes = await fetch(`${appBase}/api/firebase/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'start',
        devices: extRes.devices,
        concurrency: 1,
        otpTimeoutSec: 5,
        signupRole: 'citizen',
        quizMode: 'fast',
        autoDeleteAfter: true,
        cyclesPerNumber: 3,
      }),
    }).then((r) => r.json());
    assert.equal(startRes.success, true);
    assert.equal(startRes.run.config.cyclesPerNumber, 3);

    let finalRun = null;
    for (let i = 0; i < 80; i++) {
      const st = await fetch(`${appBase}/api/firebase/run?runId=${encodeURIComponent(startRes.run.runId)}`).then((r) => r.json());
      if (st.run && st.run.status !== 'running') {
        finalRun = st.run;
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }

    assert.ok(finalRun, '3x cycle run should finish cleanly');
    assert.equal(finalRun.status, 'completed', JSON.stringify(finalRun.logs));
    assert.equal(finalRun.stats.success, 1, JSON.stringify(finalRun.logs));
    assert.equal(finalRun.stats.cyclesCompleted, 3, JSON.stringify(finalRun.logs));
    assert.equal(finalRun.stats.quizCompleted, 3);
    assert.equal(finalRun.stats.alreadyPlayed, 1);
    assert.equal(finalRun.stats.deleted, 3);
    assert.equal(finalRun.stats.failed, 0, JSON.stringify(finalRun.logs));
    assert.equal(cooldownTriggered, true, 'Should handle OTP resendSeconds cooldown cleanly');
    assert.equal(mockDeleteCount, 3, 'Exactly 3 account deletes must execute');

    const usage = await storage.getNumberUsage('9825099999');
    assert.equal(usage.deleteCount, 3);
    assert.equal(usage.playCount, 3);
    assert.equal(usage.limitReached, true);
  } finally {
    await Promise.all([
      new Promise((r) => server.close(r)),
      new Promise((r) => mockFirebase.close(r)),
      new Promise((r) => mockG3q.close(r)),
    ]);
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('lib/firebasePanel cleans numbers, avoids SMS helpline false positives, and falls back to SMS in probePanel & extractDevicesFromPanel', async () => {
  // 1. Number normalization & filtering
  assert.equal(cleanIndianPhone('09876543210'), '9876543210');
  assert.equal(cleanIndianPhone('9109876543210'), '9876543210');
  assert.equal(cleanIndianPhone('0091-9825012345'), '9825012345');
  assert.equal(cleanIndianPhone('+91 98250 12345'), '9825012345');
  assert.equal(cleanIndianPhone('Unknown'), null);
  assert.equal(cleanIndianPhone('9999999999'), null);
  assert.equal(cleanIndianPhone('5876543210'), null);

  // 2. Device fields when SIM1 is Unknown & SIM2 is valid, plus alternate fields
  assert.deepEqual(
    phonesFromDevice({
      mobNo: 'Unknown',
      sims: [{ phoneNumber: 'Unknown', carrierName: 'Jio' }, { phoneNumber: '09811122334' }],
      sim1Number: '9822233445',
    }),
    ['9811122334', '9822233445']
  );

  // 3. SMS false positives rejected vs multilingual carrier messages
  const noisyMsgs = {
    m1: { type: '1', body: 'Rs 1,200 debited via UPI Ref 912345678901. If not you, SMS BLOCK to 9215676766 or call helpline 9800001111.' },
    m2: { type: '2', body: 'Sent msg with number 9876500000' },
    m3: { type: '1', body: 'Missed call alert from +919876511111 is now available to take calls' },
    m4: { type: '1', body: 'Call forwarding is active, forwarded to +91-9876522222' },
    m5: { type: '1', body: 'आपके Jio नंबर +919825098765 का डेटा 90% समाप्त हो गया है।' },
  };
  assert.equal(phoneFromMessages(noisyMsgs), '9825098765');
  const ranked = phonesFromMessagesRanked(noisyMsgs);
  assert.deepEqual(ranked.map((x) => x.phone), ['9825098765']);
  assert.ok(ranked[0].score >= 50);

  // 4. Mock RTDB with /clients missing phone fields (0 device numbers) and /messages holding SIM numbers
  const mockFb = http.createServer((req, res) => {
    const reqUrl = new URL(req.url, 'http://127.0.0.1');
    const urlPath = reqUrl.pathname;
    const isShallow = reqUrl.searchParams.get('shallow') === 'true';
    res.setHeader('Content-Type', 'application/json');

    if (urlPath === '/.json') {
      res.end(JSON.stringify({ clients: true, messages: true }));
      return;
    }
    if (urlPath === '/clients.json') {
      res.end(JSON.stringify({
        cid_unknown: { status: 'online', mobNo: 'Unknown', sims: [{ phoneNumber: 'Unknown', carrierName: 'Vi' }] },
        cid_sms_only: { status: 'offline' },
      }));
      return;
    }
    if (urlPath === '/messages.json' && isShallow) {
      res.end(JSON.stringify({ cid_unknown: true, cid_sms_only: true }));
      return;
    }
    if (urlPath === '/messages/cid_unknown.json') {
      res.end(JSON.stringify({
        m1: { type: '1', body: 'Aapke Vi number 9810012345 par recharge safal raha.' },
      }));
      return;
    }
    if (urlPath === '/messages/cid_sms_only.json') {
      res.end(JSON.stringify({
        m1: { type: '1', body: 'Jio number: +91 9820054321 plan expiring soon.' },
      }));
      return;
    }
    res.end('null');
  });

  await new Promise((r) => mockFb.listen(0, '127.0.0.1', r));
  const fbUrl = `http://127.0.0.1:${mockFb.address().port}/`;
  try {
    const probe = await probePanel(fbUrl);
    assert.equal(probe.status, 'alive');
    assert.equal(probe.rootKey, 'clients');
    assert.equal(probe.total, 2);
    assert.equal(probe.online, 1);
    assert.equal(probe.phones, 2);
    assert.ok(probe.note.includes('(SMS)'));

    const extracted = await extractDevicesFromPanel(fbUrl);
    assert.equal(extracted.total, 2);
    assert.equal(extracted.onlineCount, 1);
    assert.equal(extracted.devices.length, 2);
    const byId = Object.fromEntries(extracted.devices.map((d) => [d.clientId, d]));
    assert.equal(byId.cid_unknown.phone, '9810012345');
    assert.equal(byId.cid_unknown.source, 'sms');
    assert.equal(byId.cid_sms_only.phone, '9820054321');
    assert.equal(byId.cid_sms_only.source, 'sms');
  } finally {
    await new Promise((r) => mockFb.close(r));
  }
});

test('FIRELINE_V2 number patch resolves device fields, root fallback, SMS numbers, and copies without +91', async () => {
  const htmlPath = path.join(__dirname, '..', 'FIRELINE_V2.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const match = html.match(/<script id="fireline-number-patch">([\s\S]*?)<\/script>/);
  assert.ok(match, 'FIRELINE_V2.html should contain <script id="fireline-number-patch">');

  // Also sanity-check Question Maker panel list UI markers
  const qmHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const qmApp = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.ok(qmHtml.includes('id="fb-extracted-list"'));
  assert.ok(qmApp.includes('function renderFbExtractedDevices'));

  const mockFb = http.createServer((req, res) => {
    const reqUrl = new URL(req.url, 'http://127.0.0.1');
    const p = reqUrl.pathname;
    const isShallow = reqUrl.searchParams.get('shallow') === 'true';
    res.setHeader('Content-Type', 'application/json');

    // Empty /clients forces fallback to /devices
    if (p === '/.json' && isShallow) {
      res.end(JSON.stringify({ devices: true, user_sms: true }));
      return;
    }
    if (p === '/clients.json') {
      res.end('null');
      return;
    }
    if (p === '/devices.json') {
      res.end(JSON.stringify({
        dev_sim2: {
          status: 'online',
          mobNo: 'Unknown',
          sims: [{ phoneNumber: 'Unknown', carrierName: 'Airtel' }, { phoneNumber: '09876543210', carrierName: 'Jio' }],
        },
        dev_sms: {
          status: 'online',
          mobNo: 'Unknown',
          sims: [{ phoneNumber: 'Unknown', carrierName: 'Jio' }],
        },
        dev_prefixed: {
          status: 'offline',
          phone: '9109811223344',
        },
      }));
      return;
    }
    if (p === '/messages.json' && isShallow) {
      res.end(JSON.stringify({}));
      return;
    }
    if (p === '/user_sms.json' && isShallow) {
      res.end(JSON.stringify({ dev_sms: true }));
      return;
    }
    if (p === '/user_sms/dev_sms.json') {
      res.end(JSON.stringify({
        s1: { type: '1', body: 'SMS BLOCK to 9215676766 if unauthorized' },
        s2: { type: '1', body: 'आपके Jio नंबर +919825077777 का रिचार्ज सफल हुआ।' },
      }));
      return;
    }
    res.end('null');
  });

  await new Promise((r) => mockFb.listen(0, '127.0.0.1', r));
  const fbBase = `http://127.0.0.1:${mockFb.address().port}`;

  // Minimal DOM mock supporting FIRELINE_V2 number patch selectors & mutations
  function makeEl(tag, opts = {}) {
    const el = {
      tagName: String(tag || 'DIV').toUpperCase(),
      className: opts.className || '',
      textContent: opts.textContent != null ? opts.textContent : '',
      style: {},
      children: [],
      parentNode: null,
      _attrs: Object.assign({}, opts.attrs || {}),
      _innerHTML: '',
      classList: {
        contains: (c) => el.className.split(/\s+/).includes(c),
      },
      getAttribute(k) { return el._attrs[k] != null ? el._attrs[k] : null; },
      appendChild(child) {
        child.parentNode = el;
        el.children.push(child);
        return child;
      },
      insertBefore(newChild, refChild) {
        newChild.parentNode = el;
        const idx = el.children.indexOf(refChild);
        if (idx === -1) el.children.push(newChild);
        else el.children.splice(idx, 0, newChild);
        return newChild;
      },
      querySelector(sel) {
        return el.querySelectorAll(sel)[0] || null;
      },
      querySelectorAll(sel) {
        const classes = sel.split('.').filter(Boolean);
        const byTag = !sel.startsWith('.');
        const out = [];
        function walk(node) {
          for (const ch of node.children) {
            const match = byTag
              ? ch.tagName.toLowerCase() === sel.toLowerCase()
              : classes.every((c) => ch.classList.contains(c));
            if (match) out.push(ch);
            walk(ch);
          }
        }
        walk(el);
        return out;
      },
      get innerHTML() { return el._innerHTML; },
      set innerHTML(v) { el._innerHTML = String(v || ''); el.children = []; },
    };
    return el;
  }

  const els = {
    sbList: makeEl('div'),
    ovTbody: makeEl('tbody'),
    'pane-overview': makeEl('div', { className: 'pane active' }),
    detCont: makeEl('div'),
    ms1n: makeEl('span', { textContent: '—' }),
    ms1c: makeEl('span', { textContent: '—' }),
    ms2n: makeEl('span', { textContent: 'No SIM' }),
    ms2c: makeEl('span', { textContent: '—' }),
    mcp1: makeEl('button'),
    mcp2: makeEl('button'),
    sn1: makeEl('span', { textContent: '—' }),
    sn2: makeEl('span', { textContent: 'No SIM' }),
    sb2: makeEl('button'),
    cp1: makeEl('button'),
    cp2: makeEl('button'),
  };

  const copied = [];
  const activeTimers = new Set();
  const activeIntervals = new Set();
  const sandbox = {
    window: null,
    document: {
      getElementById: (id) => els[id] || null,
      createElement: (tag) => makeEl(tag),
    },
    fetch,
    AbortSignal,
    URL,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Math,
    Date,
    RegExp,
    Promise,
    encodeURIComponent,
    setTimeout: (fn, ms) => {
      const id = setTimeout(() => { activeTimers.delete(id); fn(); }, Math.min(ms || 0, 50));
      activeTimers.add(id);
      return id;
    },
    clearTimeout: (id) => { activeTimers.delete(id); clearTimeout(id); },
    setInterval: (fn, ms) => {
      const id = setInterval(fn, ms);
      activeIntervals.add(id);
      return id;
    },
    clearInterval: (id) => { activeIntervals.delete(id); clearInterval(id); },
    esc: (s) => String(s || ''),
    toast: () => {},
    clip: (val) => { copied.push(val); },
    FB_URL: fbBase,
    FB_KEY: '',
    allDevices: [],
    selDev: null,
    allMsgs: [],
    curMsgDev: null,
    lastKeys: new Set(),
    amCache: {},
    amFetch: {},
    dPoll: null,
    noteC: {},
    pinC: {},
    fmtPh(r) {
      if (!r) return '—';
      const d = String(r).replace(/\D/g, '');
      return d.length === 10 ? '+91' + d : '+' + d;
    },
    stripIndiaCode(p) { return String(p || '').replace(/^\+91/, ''); },
    parseDevs(data) {
      return Object.keys(data || {}).map((id) => {
        const raw = data[id] || {};
        const sims = Array.isArray(raw.sims) ? raw.sims : [];
        return {
          id,
          status: raw.status === 'online',
          batteryRaw: 80,
          note: '',
          sims,
          serviceProvider: raw.serviceProvider || '',
          mobNo: sandbox.fmtPh(raw.mobNo || (sims[0] && sims[0].phoneNumber) || ''),
        };
      });
    },
    loadDevs: async () => {},
    startDP: () => {},
    stopDP() {
      if (sandbox.dPoll) {
        sandbox.clearInterval(sandbox.dPoll);
        sandbox.dPoll = null;
      }
    },
    renderStats: () => {},
    renderSB() {
      els.sbList.children = [];
      for (const d of sandbox.allDevices) {
        const item = makeEl('div', { className: 'dev-item', attrs: { onclick: `selDev2('${d.id}')` } });
        const info = makeEl('div', { className: 'dev-i', textContent: d.mobNo || '—' });
        item.appendChild(info);
        els.sbList.appendChild(item);
      }
    },
    renderOV() {
      els.ovTbody.children = [];
      for (const d of sandbox.allDevices) {
        const tr = makeEl('tr', { attrs: { onclick: `selDev2('${d.id}')` } });
        const numTd = makeEl('td', { textContent: d.mobNo || '—' });
        tr.appendChild(makeEl('td'));
        tr.appendChild(makeEl('td'));
        tr.appendChild(makeEl('td'));
        tr.appendChild(numTd);
        els.ovTbody.appendChild(tr);
      }
    },
    async renderDet() {
      els.detCont.children = [];
      if (!sandbox.selDev) return;
      const ph = makeEl('div', { className: 'ic-v phone', textContent: sandbox.selDev.mobNo || '—' });
      const hdr = makeEl('div', { className: 'sec-hdr', textContent: 'Device Info' });
      els.detCont.appendChild(ph);
      els.detCont.appendChild(hdr);
    },
    updSimBar() {
      els.ms1n.textContent = '—';
      els.ms1c.textContent = '—';
      els.ms2n.textContent = 'No SIM';
      els.ms2c.textContent = '—';
    },
    updDD() {
      els.sn1.textContent = '—';
      els.sn2.textContent = 'No SIM';
    },
    cpSim(slot) { copied.push(`origSim${slot}`); },
    cpSN(slot) { copied.push(`origSN${slot}`); },
    preloadMsgs: async () => {},
    refreshMsgs: async () => {},
    rebuild: () => {},
    disconnect() { sandbox.stopDP(); sandbox.FB_URL = ''; },
  };
  sandbox.window = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(match[1], ctx, { filename: 'fireline-number-patch.js' });

  try {
    // Format & clean helpers
    assert.equal(ctx.fmtPh('09876543210'), '+919876543210');
    assert.equal(ctx.fmtPh('9109811223344'), '+919811223344');
    assert.equal(ctx.fmtPh('Unknown'), '—');
    assert.equal(ctx.stripIndiaCode('+91 9876543210'), '9876543210');

    // loadDevs falls back to /devices, resolves SIM2 & 910-prefixed numbers, and resolves SMS in background
    await ctx.loadDevs();
    const byId = () => Object.fromEntries(ctx.allDevices.map((d) => [d.id, d]));

    assert.equal(byId().dev_sim2.mobNo, '+919876543210');
    assert.equal(byId().dev_sim2._phoneSource, 'device');
    assert.equal(byId().dev_prefixed.mobNo, '+919811223344');

    // Wait briefly for background SMS scan to populate dev_sms
    for (let i = 0; i < 40; i++) {
      if (byId().dev_sms && byId().dev_sms.mobNo === '+919825077777') break;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(byId().dev_sms.mobNo, '+919825077777');
    assert.equal(byId().dev_sms._phoneSource, 'sms');

    // Cached SMS phone survives subsequent parseDevs polls
    const reparsed = ctx.parseDevs({
      dev_sms: { status: 'online', mobNo: 'Unknown', sims: [{ phoneNumber: 'Unknown' }] },
    });
    assert.equal(reparsed[0].mobNo, '+919825077777');
    assert.equal(reparsed[0]._phoneSource, 'sms');

    // UI renderers & copy helpers
    ctx.selDev = byId().dev_sms;
    ctx.renderSB();
    ctx.renderOV();
    await ctx.renderDet();
    ctx.updSimBar();
    ctx.updDD();

    assert.ok(els.sbList.querySelectorAll('.fl-sms-tag').length >= 1, 'Sidebar should tag SMS-resolved number');
    assert.ok(els.ovTbody.querySelectorAll('.fl-sms-tag').length >= 1, 'Overview table should tag SMS-resolved number');
    assert.equal(els.ms1n.textContent, '+919825077777');
    assert.equal(els.sn1.textContent, '+919825077777');
    assert.ok(els.detCont.innerHTML !== undefined);
    assert.ok(els.detCont.children.some((ch) => (ch._innerHTML || '').includes('+919825077777')));

    ctx.cpSim(1);
    ctx.cpSN(1);
    assert.deepEqual(copied, ['9825077777', '9825077777']);

    // Disconnect clears timers & cache cleanly
    ctx.startDP();
    assert.ok(ctx.dPoll !== null);
    ctx.disconnect();
    assert.equal(ctx.dPoll, null);
    const afterDisconnect = ctx.parseDevs({ dev_sms: { mobNo: 'Unknown' } });
    assert.equal(afterDisconnect[0].mobNo, '—');
  } finally {
    ctx.disconnect();
    for (const id of activeTimers) clearTimeout(id);
    for (const id of activeIntervals) clearInterval(id);
    await new Promise((r) => mockFb.close(r));
  }
});

test('Firebase extractor merges /clients + /devices, ignores sentinel pin keys when waiting for OTP, and tolerates partial panel errors', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'qm-fb-sentinel-'));
  let phase = 'before_otp';

  const mockPanel = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;
    const shallow = u.searchParams.get('shallow') === 'true';
    res.setHeader('Content-Type', 'application/json');

    if (p === '/.json' && shallow) {
      res.end(JSON.stringify({ clients: true, devices: true, messages: true, notifications: true }));
      return;
    }
    // /clients only has stub + status without mobNo/sims, while /devices has full devices + SIM numbers
    if (p === '/clients.json') {
      res.end(JSON.stringify({
        __test_pin: { name: 'Pin Stub', status: 'offline' },
        cid_1: { status: 'online' },
      }));
      return;
    }
    if (p === '/devices.json') {
      res.end(JSON.stringify({
        cid_1: { status: 'online', mobNo: '9825011223' },
        cid_2: { status: 'offline', sims: [{ phoneNumber: '09825033445' }] },
      }));
      return;
    }
    if (p === '/notifications/cid_1.json') {
      res.end(JSON.stringify({ n1: { message: 'Battery low alert' } }));
      return;
    }
    if (p === '/messages/cid_1.json') {
      const base = {
        '1797259012712': { type: 'incoming', message: 'Old promo 1111', timestamp: 1797259012712 },
        zzzzzzzz_panelxlucky: { __pinned: true, isPinned: true, pinned: true, timestamp: 9999999999999, dateTime: '30-12-2099 | 11:59:59 pm', message: 'OTP 9999 pinned banner' },
        '~pin_msg_box': { pinned: true, timestamp: 1797448832472, body: 'Pinned card 8888' },
      };
      if (phase === 'after_otp') {
        base['1797450000001'] = { type: 'incoming', message: 'Your G3Q OTP is 4729.', timestamp: 1797450000001, sender: 'VM-G3Q' };
      }
      res.end(JSON.stringify(base));
      return;
    }
    res.end('null');
  });

  const brokenPanel = http.createServer((req, res) => {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Panel temporarily unavailable' }));
  });

  await Promise.all([
    new Promise((r) => mockPanel.listen(0, '127.0.0.1', r)),
    new Promise((r) => brokenPanel.listen(0, '127.0.0.1', r)),
  ]);

  const panelUrl = `http://127.0.0.1:${mockPanel.address().port}/`;
  const brokenUrl = `http://127.0.0.1:${brokenPanel.address().port}/`;
  const { server } = createApp({ dataDir: tmpDir });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const appBase = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. probePanel and extractDevicesFromPanel merge /clients + /devices and ignore __test_pin
    const probe = await probePanel(panelUrl);
    assert.equal(probe.status, 'alive');
    assert.equal(probe.rootKey, 'devices');
    assert.equal(probe.total, 2);
    assert.equal(probe.online, 1);
    assert.equal(probe.phones, 2);

    const ext = await extractDevicesFromPanel(panelUrl);
    assert.equal(ext.devices.length, 2);
    const byId = Object.fromEntries(ext.devices.map((d) => [d.clientId, d]));
    assert.equal(byId.cid_1.phone, '9825011223');
    assert.equal(byId.cid_1.online, true);
    assert.equal(byId.cid_2.phone, '9825033445');

    // 2. getLastMsgKey ignores sentinel/pin keys & waitForOtp still grabs numeric OTP arriving below zzzzzzzz_panelxlucky / ~pin_msg_box
    const snap = await getLastMsgKey(panelUrl, 'cid_1');
    assert.equal(snap.lastKey, '1797259012712');
    assert.ok(!String(snap.lastKey).includes('pin'));

    setTimeout(() => {
      phase = 'after_otp';
    }, 150);

    const grabbed = await waitForOtp(panelUrl, 'cid_1', snap.lastKey, {
      activeSubpath: snap.activeSubpath,
      seenKeys: snap.seenKeys,
      matchedSubpaths: snap.matchedSubpaths,
      seenBySubpath: snap.seenBySubpath,
      lastKeyBySubpath: snap.lastKeyBySubpath,
      timeoutMs: 4000,
      pollIntervalMs: 80,
    });
    assert.ok(grabbed, 'waitForOtp should grab new OTP even with sentinel/pin keys in /messages');
    assert.equal(grabbed.otp, '4729');

    // 3. Partial panel failure on /api/firebase/devices still returns working panel's phones cleanly
    const apiExt = await fetch(`${appBase}/api/firebase/devices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: [panelUrl, brokenUrl] }),
    }).then((r) => r.json());
    assert.equal(apiExt.success, true);
    assert.equal(apiExt.totalDevices, 2);
  } finally {
    await Promise.all([
      new Promise((r) => server.close(r)),
      new Promise((r) => mockPanel.close(r)),
      new Promise((r) => brokenPanel.close(r)),
    ]);
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('Select All UI controls, Firebase Login & Save Session Only mode, and Session Export endpoint', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'qm-login-save-'));
  let msgSeq = 1797600000000;
  let quizCalls = 0;
  let deleteCalls = 0;
  const msgsByCid = {
    cid_exist: {},
    cid_new: {},
  };
  const otpByPhone = new Map();
  const phoneByOtpTok = new Map();

  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  for (const id of [
    'btn-fb-panels-all',
    'btn-fb-panels-alive',
    'btn-fb-panels-invert',
    'btn-fb-panels-clear',
    'btn-fb-dev-all',
    'btn-fb-dev-unused',
    'btn-fb-dev-online',
    'btn-fb-dev-best',
    'btn-fb-dev-invert',
    'btn-fb-dev-clear',
    'btn-fb-dev-copy',
    'btn-fb-login-save',
    'btn-accounts-select-all',
    'btn-accounts-select-none',
    'btn-accounts-export-sessions',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `HTML missing #${id}`);
  }
  assert.ok(html.includes('Deselect All'));
  assert.ok(html.includes('id="input-fb-workers" type="number" min="1" max="50" value="25"'));
  assert.ok(html.includes('<option value="50">50 Parallel</option>'));
  assert.ok(html.includes('<option value="college" selected>College Student</option>'));
  assert.ok(html.includes('value="login_only"'));
  assert.ok(appJs.includes('/api/accounts/export-sessions'));
  assert.ok(appJs.includes('selectedDeviceKeys'));
  assert.ok(appJs.includes('selectedAccountKeys'));

  const mockFirebase = http.createServer((req, res) => {
    const p = req.url.split('?')[0];
    res.setHeader('Content-Type', 'application/json');
    if (p === '/.json') return res.end(JSON.stringify({ devices: true, messages: true }));
    if (p === '/devices.json') {
      return res.end(JSON.stringify({
        cid_exist: { status: 'online', mobNo: '9825077771' },
        cid_new: { status: 'online', mobNo: '9825077772' },
      }));
    }
    if (p === '/messages/cid_exist.json') return res.end(JSON.stringify(msgsByCid.cid_exist));
    if (p === '/messages/cid_new.json') return res.end(JSON.stringify(msgsByCid.cid_new));
    res.end('null');
  });

  const mockG3q = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
    res.setHeader('Content-Type', 'application/json');

    if (req.url.startsWith('/api/geography/districts')) {
      return res.end(JSON.stringify({
        success: true,
        districts: [{ id: 1, nameEn: 'Ahmedabad', talukas: [{ id: 11, nameEn: 'City' }] }],
      }));
    }
    if (req.url === '/api/auth/otp/request') {
      const mobile = String(body.mobile || '').slice(-10);
      const otp = mobile.endsWith('1') ? '6101' : mobile.endsWith('2') ? '6102' : '6103';
      const otpToken = `otp_${mobile}`;
      otpByPhone.set(mobile, otp);
      phoneByOtpTok.set(otpToken, mobile);
      const cid = mobile.endsWith('1') ? 'cid_exist' : 'cid_new';
      msgSeq += 1000;
      const key = String(msgSeq);
      if (msgsByCid[cid]) {
        setTimeout(() => {
          msgsByCid[cid][key] = {
            type: 'incoming',
            sender: 'VM-G3Q',
            timestamp: msgSeq,
            message: `Your G3Q verification OTP is ${otp}.`,
          };
        }, 70);
      }
      return res.end(JSON.stringify({
        success: true,
        otp_token: otpToken,
        case: mobile.endsWith('2') ? 'signup' : 'login',
      }));
    }
    if (req.url === '/api/auth/otp/verify') {
      const mobile = phoneByOtpTok.get(body.otp_token || body.otpToken);
      if (!mobile || otpByPhone.get(mobile) !== body.otp) {
        res.statusCode = 400;
        return res.end(JSON.stringify({ success: false, message: 'Invalid OTP' }));
      }
      if (mobile.endsWith('2')) {
        return res.end(JSON.stringify({ success: true, needsSignup: true, otp_token: `signup_${mobile}` }));
      }
      const payload = Buffer.from(JSON.stringify({ id: `u_${mobile}`, role: 'citizen' })).toString('base64url');
      const token = `eyJhbGciOiJIUzI1NiJ9.${payload}.sig_${mobile}`;
      res.setHeader('Set-Cookie', `g3q_sid=sid_${mobile}; Path=/; HttpOnly`);
      return res.end(JSON.stringify({
        success: true,
        token,
        user: { id: `u_${mobile}`, name: `Existing ${mobile.slice(-4)}`, role: 'citizen', mobile: `••••••${mobile.slice(-4)}` },
      }));
    }
    if (req.url === '/api/auth/citizen/register') {
      const mobile = String(body.otp_token || body.otpToken || '').replace('signup_', '');
      const payload = Buffer.from(JSON.stringify({ id: `u_${mobile}`, role: 'citizen' })).toString('base64url');
      const token = `eyJhbGciOiJIUzI1NiJ9.${payload}.sig_${mobile}`;
      res.setHeader('Set-Cookie', `g3q_sid=sid_${mobile}; Path=/; HttpOnly`);
      return res.end(JSON.stringify({
        success: true,
        token,
        user: { id: `u_${mobile}`, name: `${body.name || 'NewUser'}`, role: 'citizen', mobile: `••••••${mobile.slice(-4)}` },
      }));
    }
    if (req.url === '/api/auth/device/enroll') return res.end(JSON.stringify({ success: true }));
    if (req.url === '/api/sessions') {
      quizCalls += 1;
      return res.end(JSON.stringify({ success: true, sessionId: 'unexpected' }));
    }
    if (req.url === '/api/users/me' && req.method === 'DELETE') {
      deleteCalls += 1;
      return res.end(JSON.stringify({ success: true }));
    }
    res.end(JSON.stringify({ success: true }));
  });

  await Promise.all([
    new Promise((r) => mockFirebase.listen(0, '127.0.0.1', r)),
    new Promise((r) => mockG3q.listen(0, '127.0.0.1', r)),
  ]);

  const fbUrl = `http://127.0.0.1:${mockFirebase.address().port}/`;
  const g3qBase = `http://127.0.0.1:${mockG3q.address().port}/api`;
  const g3qClient = new G3QClient({ apiBaseUrl: g3qBase, quizBaseUrl: g3qBase });
  const { server } = createApp({ dataDir: tmpDir, g3qClient });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const appBase = `http://127.0.0.1:${server.address().port}`;

  try {
    // Ephemeral mode stays default true, yet explicit Login & Save Session Only must still save sessions cleanly
    const extRes = await fetch(`${appBase}/api/firebase/devices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: [fbUrl] }),
    }).then((r) => r.json());
    assert.equal(extRes.devices.length, 2);

    const startRes = await fetch(`${appBase}/api/firebase/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'start',
        devices: extRes.devices,
        concurrency: 2,
        otpTimeoutSec: 5,
        signupRole: 'citizen',
        quizMode: 'none',
        autoDeleteAfter: false,
        cyclesPerNumber: 1,
        saveSession: true,
      }),
    }).then((r) => r.json());
    assert.equal(startRes.success, true);

    let finalRun = null;
    for (let i = 0; i < 60; i++) {
      const st = await fetch(`${appBase}/api/firebase/run?runId=${encodeURIComponent(startRes.run.runId)}`).then((r) => r.json());
      if (st.run && st.run.status !== 'running') {
        finalRun = st.run;
        break;
      }
      await new Promise((r) => setTimeout(r, 80));
    }

    assert.ok(finalRun);
    assert.equal(finalRun.status, 'completed', JSON.stringify(finalRun.logs));
    assert.equal(finalRun.stats.success, 2, JSON.stringify(finalRun.logs));
    assert.equal(finalRun.stats.sessionsSaved, 2, JSON.stringify(finalRun.logs));
    assert.equal(finalRun.stats.loggedIn, 1);
    assert.equal(finalRun.stats.registered, 1);
    assert.equal(quizCalls, 0, 'Must not start any quiz in Login & Save Session Only mode');
    assert.equal(deleteCalls, 0, 'Must not delete accounts in Login & Save Session Only mode');

    // Single-number explicit saveSession: true also saves to vault
    const singleReq = await fetch(`${appBase}/api/auth/otp/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobile: '9825077773' }),
    }).then((r) => r.json());
    const singleVer = await fetch(`${appBase}/api/auth/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        otpToken: singleReq.otpToken,
        otp: '6103',
        device: singleReq.device,
        mobile: '9825077773',
        saveSession: true,
      }),
    }).then((r) => r.json());
    assert.equal(singleVer.success, true);
    assert.equal(singleVer.account.savedToDisk, true);

    // /api/accounts stays strictly masked while listing all 3 saved sessions
    const accList = await fetch(`${appBase}/api/accounts`).then((r) => r.json());
    assert.equal(accList.accounts.length, 3);
    for (const acc of accList.accounts) {
      assert.equal(acc.token, undefined);
      assert.equal(acc.hasToken, true);
    }

    // Encrypted accounts file on disk must never contain raw mobile numbers
    const encRaw = fs.readFileSync(path.join(tmpDir, 'accounts.enc.json'), 'utf8');
    assert.equal(encRaw.includes('9825077771'), false);
    assert.equal(encRaw.includes('9825077772'), false);
    assert.equal(encRaw.includes('9825077773'), false);

    // Selective export returns cookies, tokens, and ggq:v1:session
    const pickId = accList.accounts[0].id;
    const expOne = await fetch(`${appBase}/api/accounts/export-sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountIds: [pickId] }),
    }).then((r) => r.json());
    assert.equal(expOne.success, true);
    assert.equal(expOne.count, 1);
    assert.ok(expOne.sessions[0].cookieString.includes('token='));

    // GET cookies export exports all 3 as Bulk Import compatible lines
    const expAllTxt = await fetch(`${appBase}/api/accounts/export-sessions?format=cookies`).then((r) => r.text());
    const cookieLines = expAllTxt.trim().split(/\r?\n/).filter(Boolean);
    assert.equal(cookieLines.length, 3);
    assert.ok(cookieLines.some((l) => l.includes('g3q_sid=sid_9825077771')));
  } finally {
    await Promise.all([
      new Promise((r) => server.close(r)),
      new Promise((r) => mockFirebase.close(r)),
      new Promise((r) => mockG3q.close(r)),
    ]);
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('Already-deleted G3Q HTTP 401 session cleanup, Fast Delete alreadyGone guard, prune-dead, and remove-local endpoints', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'qm-prune-dead-'));
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.ok(html.includes('id="btn-accounts-prune-dead"'));
  assert.ok(html.includes('id="btn-accounts-remove-local"'));

  const mockG3q = http.createServer((req, res) => {
    const auth = String(req.headers.authorization || '');
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/api/users/me') {
      if (auth.includes('tok_deleted_401') || auth.includes('tok_deleted_sess')) {
        res.statusCode = 401;
        return res.end(JSON.stringify({ success: false, message: 'This account has been deleted. Please sign up again.' }));
      }
      if (auth.includes('tok_alive')) {
        return res.end(JSON.stringify({ success: true, id: 'u_alive', name: 'Alive User', role: 'citizen' }));
      }
    }
    if (req.url === '/api/sessions/current') {
      return res.end(JSON.stringify({ success: true, session: null }));
    }
    res.end(JSON.stringify({ success: true }));
  });
  await new Promise((r) => mockG3q.listen(0, '127.0.0.1', r));
  const g3qBase = `http://127.0.0.1:${mockG3q.address().port}/api`;
  const g3qClient = new G3QClient({ apiBaseUrl: g3qBase, quizBaseUrl: g3qBase });
  const { server, storage } = createApp({ dataDir: tmpDir, g3qClient });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const appBase = `http://127.0.0.1:${server.address().port}`;

  try {
    await storage.saveAccount({
      token: 'tok_deleted_401',
      user: { id: 'u_del_401', name: 'Dead 401', role: 'citizen' },
      mobile: '9825011111',
      forcePersist: true,
    });
    await storage.saveAccount({
      token: 'tok_deleted_sess',
      user: { id: 'u_del_sess', name: 'Dead Sess', role: 'citizen' },
      mobile: '9825022222',
      forcePersist: true,
    });
    const expHeader = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const expPayload = Buffer.from(JSON.stringify({ id: 'u_expired', exp: Math.floor(Date.now() / 1000) - 60 })).toString('base64url');
    await storage.saveAccount({
      token: `${expHeader}.${expPayload}.sig`,
      user: { id: 'u_expired', name: 'Expired User', role: 'citizen' },
      mobile: '9825033333',
      forcePersist: true,
    });
    await storage.saveAccount({
      token: 'tok_alive',
      user: { id: 'u_alive', name: 'Alive User', role: 'citizen' },
      mobile: '9825044444',
      forcePersist: true,
    });

    // 1. /api/auth/delete-account on already-deleted 401 account removes it without inflating deleteCount
    const del401 = await fetch(`${appBase}/api/auth/delete-account`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId: 'u_del_401', mobile: '9825011111', consentAccepted: true }),
    }).then((r) => r.json());
    assert.equal(del401.success, true);
    assert.equal(del401.alreadyGone, true);
    const usage401 = await storage.getNumberUsage('9825011111');
    assert.equal(usage401.deleteCount, 0, 'Already-gone 401 cleanup must not double-count deletes');

    // 2. /api/accounts/session with inspectLive detects deleted 401 account and prunes it cleanly
    const sessDead = await fetch(`${appBase}/api/accounts/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId: 'u_del_sess', inspectLive: true }),
    }).then((r) => r.json());
    assert.equal(sessDead.accountDeleted, true);
    assert.equal(sessDead.liveStatus, 'deleted');

    // 3. /api/accounts/prune-dead removes expired JWT account while keeping live account
    const pruneRes = await fetch(`${appBase}/api/accounts/prune-dead`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }).then((r) => r.json());
    assert.equal(pruneRes.success, true);
    assert.equal(pruneRes.removedCount, 1);
    assert.deepEqual(pruneRes.removedIds, ['u_expired']);
    assert.equal(pruneRes.accounts.length, 1);
    assert.equal(pruneRes.accounts[0].id, 'u_alive');

    // 4. /api/accounts/remove removes remaining account cleanly & backs it up for /api/accounts/restore
    const remRes = await fetch(`${appBase}/api/accounts/remove`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountIds: ['u_alive'] }),
    }).then((r) => r.json());
    assert.equal(remRes.success, true);
    assert.equal(remRes.removedCount, 1);
    assert.equal(remRes.undoCount, 1);
    assert.equal(remRes.accounts.length, 0);

    const accBeforeRestore = await fetch(`${appBase}/api/accounts`).then((r) => r.json());
    assert.equal(accBeforeRestore.undoCount, 1);
    const undoEncRaw = fs.readFileSync(path.join(tmpDir, 'accounts.undo.enc.json'), 'utf8');
    assert.equal(undoEncRaw.includes('9825044444'), false);

    const restoreRes = await fetch(`${appBase}/api/accounts/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    }).then((r) => r.json());
    assert.equal(restoreRes.success, true);
    assert.equal(restoreRes.restoredCount, 1);
    assert.equal(restoreRes.undoCount, 0);
    assert.equal(restoreRes.accounts.length, 1);
    assert.equal(restoreRes.accounts[0].id, 'u_alive');
  } finally {
    await Promise.all([
      new Promise((r) => server.close(r)),
      new Promise((r) => mockG3q.close(r)),
    ]);
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('Prior G3Q SMS recovery extractor (g3qSmsOnly) & Undo UI safeguards', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'qm-recover-g3q-'));
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.ok(html.includes('id="btn-accounts-restore"'));
  assert.ok(html.includes('id="btn-fb-recover-g3q"'));
  assert.ok(appJs.includes('/api/accounts/restore'));
  assert.ok(appJs.includes('g3qSmsOnly'));

  const mockPanel = http.createServer((req, res) => {
    const p = req.url.split('?')[0];
    res.setHeader('Content-Type', 'application/json');
    if (p === '/.json') return res.end(JSON.stringify({ devices: true, messages: true }));
    if (p === '/devices.json') {
      return res.end(JSON.stringify({
        cid_g3q: { status: 'online', mobNo: '9825055501' },
        cid_bank: { status: 'online', mobNo: '9825055502' },
        cid_out: { status: 'offline', mobNo: '9825055503' },
      }));
    }
    if (p === '/messages.json') {
      return res.end(JSON.stringify({ cid_g3q: true, cid_bank: true, cid_out: true }));
    }
    if (p === '/messages/cid_g3q.json') {
      return res.end(JSON.stringify({
        m1: { type: 'incoming', sender: 'CP-KCGGUJ-S', timestamp: 1797600100000, message: 'Your verification @ t p is 4821. Gujarat Gyan Guru Quiz 2026!' },
      }));
    }
    if (p === '/messages/cid_bank.json') {
      return res.end(JSON.stringify({
        m1: { type: 'incoming', sender: 'HDFCBK', timestamp: 1797600100000, message: 'INR 500 credited' },
      }));
    }
    if (p === '/messages/cid_out.json') {
      return res.end(JSON.stringify({
        m1: { type: '2', isSended: true, sender: 'SELF', timestamp: 1797600100000, message: 'G3Q sent test' },
      }));
    }
    res.end('null');
  });
  await new Promise((r) => mockPanel.listen(0, '127.0.0.1', r));
  const panelUrl = `http://127.0.0.1:${mockPanel.address().port}/`;
  const { server } = createApp({ dataDir: tmpDir });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const appBase = `http://127.0.0.1:${server.address().port}`;

  try {
    const recRes = await fetch(`${appBase}/api/firebase/devices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: [panelUrl], g3qSmsOnly: true }),
    }).then((r) => r.json());
    assert.equal(recRes.success, true);
    assert.equal(recRes.devices.length, 1);
    assert.equal(recRes.devices[0].phone, '9825055501');
    assert.equal(recRes.devices[0].priorG3qSms, true);
    assert.equal(recRes.devices[0].g3qSmsCount, 1);
  } finally {
    await Promise.all([
      new Promise((r) => server.close(r)),
      new Promise((r) => mockPanel.close(r)),
    ]);
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('saveExistingDirectly directly adds session for already-created accounts while continuing quiz/delete on new accounts', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'qm-save-existing-'));
  let msgSeq = 1797700000000;
  let existingDeleteCalls = 0;
  let newDeleteCalls = 0;
  let otpCounter = 0;
  const msgsByCid = { cid_existing: {}, cid_fresh: {} };
  const otpByPhone = new Map();
  const phoneByOtpTok = new Map();

  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.ok(html.includes('id="chk-save-existing-direct"'));
  assert.ok(html.includes('id="chk-fb-save-existing"'));
  assert.ok(appJs.includes('saveExistingDirectly'));

  const mockFirebase = http.createServer((req, res) => {
    const p = req.url.split('?')[0];
    res.setHeader('Content-Type', 'application/json');
    if (p === '/.json') return res.end(JSON.stringify({ devices: true, messages: true }));
    if (p === '/devices.json') {
      return res.end(JSON.stringify({
        cid_existing: { status: 'online', mobNo: '9825066601' },
        cid_fresh: { status: 'online', mobNo: '9825066602' },
      }));
    }
    if (p === '/messages/cid_existing.json') return res.end(JSON.stringify(msgsByCid.cid_existing));
    if (p === '/messages/cid_fresh.json') return res.end(JSON.stringify(msgsByCid.cid_fresh));
    res.end('null');
  });

  const mockG3q = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
    const auth = String(req.headers.authorization || '');
    res.setHeader('Content-Type', 'application/json');

    if (req.url.startsWith('/api/geography/districts')) {
      return res.end(JSON.stringify({
        success: true,
        districts: [{ id: 1, nameEn: 'Ahmedabad', talukas: [{ id: 11, nameEn: 'City' }] }],
      }));
    }
    if (req.url === '/api/auth/otp/request') {
      otpCounter += 1;
      const mobile = String(body.mobile || '').slice(-10);
      const otp = String(7000 + otpCounter);
      const otpToken = `otp_${mobile}_${otpCounter}`;
      otpByPhone.set(mobile, otp);
      phoneByOtpTok.set(otpToken, mobile);
      const cid = mobile.endsWith('1') ? 'cid_existing' : 'cid_fresh';
      msgSeq += 1000;
      const key = String(msgSeq);
      if (msgsByCid[cid]) {
        setTimeout(() => {
          msgsByCid[cid][key] = { type: 'incoming', sender: 'VM-G3Q', timestamp: msgSeq, message: `Your G3Q OTP is ${otp}` };
        }, 60);
      }
      return res.end(JSON.stringify({ success: true, otp_token: otpToken, case: mobile.endsWith('2') ? 'signup' : 'login' }));
    }
    if (req.url === '/api/auth/otp/verify') {
      const mobile = phoneByOtpTok.get(body.otp_token || body.otpToken);
      if (!mobile || otpByPhone.get(mobile) !== body.otp) {
        res.statusCode = 400;
        return res.end(JSON.stringify({ success: false, message: 'Invalid OTP' }));
      }
      if (mobile.endsWith('2')) {
        return res.end(JSON.stringify({ success: true, needsSignup: true, otp_token: `signup_${mobile}_${otpCounter}` }));
      }
      // Deliberately omit `user` in verifyOtp to verify getMe hydration for existing account
      return res.end(JSON.stringify({ success: true, token: `tok_existing_${mobile}` }));
    }
    if (req.url === '/api/users/me' && req.method === 'GET') {
      const mob = auth.replace(/^Bearer\s+tok_existing_/, '');
      return res.end(JSON.stringify({ id: `u_${mob}`, name: `Existing ${mob.slice(-4)}`, role: 'citizen', mobile: `••••••${mob.slice(-4)}` }));
    }
    if (req.url === '/api/auth/citizen/register') {
      return res.end(JSON.stringify({
        success: true,
        token: 'tok_new_9825066602',
        user: { id: 'u_new_2', name: body.name || 'Fresh', role: 'citizen', mobile: '••••••6602' },
      }));
    }
    if (req.url === '/api/auth/device/enroll') return res.end(JSON.stringify({ success: true }));
    if (req.url === '/api/users/me' && req.method === 'DELETE') {
      if (auth.includes('tok_existing_')) existingDeleteCalls += 1;
      else newDeleteCalls += 1;
      return res.end(JSON.stringify({ success: true, ok: true }));
    }
    if (req.url === '/api/sessions/current') return res.end(JSON.stringify({ success: true, session: null }));
    if (req.url === '/api/sessions' && req.method === 'POST') {
      assert.equal(auth.includes('tok_existing_'), false, 'Existing account must not start quiz when saveExistingDirectly is enabled');
      return res.end(JSON.stringify({ success: true, sessionId: `s_${otpCounter}`, questionCount: 1, startedAt: Date.now() - 51000, week: 7, quizTitle: 'W7' }));
    }
    if (/^\/api\/sessions\/[^/]+\/open$/.test(req.url)) return res.end(JSON.stringify({ success: true }));
    if (/^\/api\/sessions\/[^/]+$/.test(req.url)) return res.end(JSON.stringify({ success: true, status: 'in_progress', questions: [], progress: {} }));
    if (/^\/api\/sessions\/[^/]+\/next$/.test(req.url)) {
      return res.end(JSON.stringify({
        success: true,
        done: false,
        question: { id: 'q1', order: 1, type: 'true_false', question: 'Q?', options: { a: 'T', b: 'F' } },
      }));
    }
    if (/^\/api\/sessions\/[^/]+\/questions\/[^/]+\/progress$/.test(req.url)) {
      return res.end(JSON.stringify({ success: true, correct: true, selectedAnswer: ['a'], question: { id: 'q1', order: 1, type: 'true_false', question: 'Q?', options: { a: 'T', b: 'F' }, answer: { mode: 'single', value: 'a' } } }));
    }
    if (/^\/api\/sessions\/[^/]+\/submit$/.test(req.url)) return res.end(JSON.stringify({ success: true, status: 'submitted', correctCount: 1, questionCount: 1, percentage: 100 }));
    if (/^\/api\/sessions\/[^/]+\/result$/.test(req.url)) return res.end(JSON.stringify({ success: true, status: 'submitted', correctCount: 1, questionCount: 1, percentage: 100 }));
    res.end(JSON.stringify({ success: true }));
  });

  await Promise.all([
    new Promise((r) => mockFirebase.listen(0, '127.0.0.1', r)),
    new Promise((r) => mockG3q.listen(0, '127.0.0.1', r)),
  ]);

  const fbUrl = `http://127.0.0.1:${mockFirebase.address().port}/`;
  const g3qBase = `http://127.0.0.1:${mockG3q.address().port}/api`;
  const g3qClient = new G3QClient({ apiBaseUrl: g3qBase, quizBaseUrl: g3qBase });
  const { server } = createApp({ dataDir: tmpDir, g3qClient });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const appBase = `http://127.0.0.1:${server.address().port}`;

  try {
    const ext = await fetch(`${appBase}/api/firebase/devices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: [fbUrl] }),
    }).then((r) => r.json());

    const startRes = await fetch(`${appBase}/api/firebase/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'start',
        devices: ext.devices,
        concurrency: 2,
        otpTimeoutSec: 5,
        signupRole: 'citizen',
        quizMode: 'fast',
        autoDeleteAfter: true,
        cyclesPerNumber: 1,
        saveExistingDirectly: true,
      }),
    }).then((r) => r.json());
    assert.equal(startRes.success, true);

    let finalRun = null;
    for (let i = 0; i < 60; i++) {
      const st = await fetch(`${appBase}/api/firebase/run?runId=${encodeURIComponent(startRes.run.runId)}`).then((r) => r.json());
      if (st.run && st.run.status !== 'running') {
        finalRun = st.run;
        break;
      }
      await new Promise((r) => setTimeout(r, 80));
    }

    assert.ok(finalRun);
    assert.equal(finalRun.status, 'completed', JSON.stringify(finalRun.logs));
    assert.equal(finalRun.stats.success, 2, JSON.stringify(finalRun.logs));
    assert.equal(finalRun.stats.sessionsSaved, 1);
    assert.equal(finalRun.stats.quizCompleted, 1);
    assert.equal(existingDeleteCalls, 0, 'Existing account must not be deleted');
    assert.equal(newDeleteCalls, 1, 'New account still auto-deleted normally');

    // Single-number saveExisting: true saves existing account to vault even in ephemeral mode
    const sReq = await fetch(`${appBase}/api/auth/otp/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobile: '9825066603' }),
    }).then((r) => r.json());
    const sVer = await fetch(`${appBase}/api/auth/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        otpToken: sReq.otpToken,
        otp: otpByPhone.get('9825066603'),
        mobile: '9825066603',
        saveExisting: true,
      }),
    }).then((r) => r.json());
    assert.equal(sVer.account.savedToDisk, true);

    const accList = await fetch(`${appBase}/api/accounts`).then((r) => r.json());
    assert.equal(accList.accounts.length, 2);
    assert.ok(accList.accounts.some((a) => a.name === 'Existing 6601' && a.source === 'firebase_existing_saved'));
    assert.ok(accList.accounts.some((a) => a.name === 'Existing 6603' && a.source === 'existing_saved'));
  } finally {
    await Promise.all([
      new Promise((r) => server.close(r)),
      new Promise((r) => mockFirebase.close(r)),
      new Promise((r) => mockG3q.close(r)),
    ]);
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('High concurrency workers (>10 up to 50) work in runWithConcurrency and Firebase Auto-Engine', async () => {
  const { runWithConcurrency } = require('../lib/batchRunner');
  const { createFirebaseAutoEngine } = require('../lib/firebaseAutoEngine');

  // 1. runWithConcurrency allows 25 parallel workers concurrently (clamps >50 to 50)
  let active = 0;
  let maxActive = 0;
  const items = Array.from({ length: 30 }, (_, i) => i);
  await runWithConcurrency(items, 25, async () => {
    active += 1;
    if (active > maxActive) maxActive = active;
    await new Promise((r) => setTimeout(r, 40));
    active -= 1;
  });
  assert.equal(maxActive, 25, `Expected 25 concurrent workers, got ${maxActive}`);

  // 2. Firebase Auto-Engine supports >10 workers and clamps >50 to 50
  const devices = Array.from({ length: 60 }, (_, i) => ({
    panelUrl: 'http://127.0.0.1:1/',
    clientId: `dev_${i}`,
    phone: `98250${String(10000 + i)}`,
  }));
  const engine = createFirebaseAutoEngine({
    g3qClient: {},
    storage: {},
    panelStore: {
      loadUsedNumbers: async () => new Set(devices.map((d) => d.phone)),
      markUsed: async () => {},
    },
  });
  const run = engine.startRun({ devices, concurrency: 99, quizMode: 'none' });
  assert.equal(run.config.concurrency, 50);
  assert.equal(run.workers.length, 50);
  for (let i = 0; i < 40; i++) {
    const st = engine.getRunState(run.runId);
    if (st && st.status !== 'running') break;
    await new Promise((r) => setTimeout(r, 30));
  }
  const done = engine.getRunState(run.runId);
  assert.equal(done.status, 'completed');
  assert.equal(done.stats.skipped, 60);
});
