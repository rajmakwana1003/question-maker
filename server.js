'use strict';

const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const {
  G3QClient,
  normalizeMobile,
  maskMobile,
  isValidMobile,
  decodeJwtPayload,
  extractTokenFromInput,
  buildAccountCookieBundle,
  isDeletedAccountError,
} = require('./lib/g3qClient');
const { createStorage } = require('./lib/storage');
const { ProxyManager } = require('./lib/proxyManager');
const {
  initOrResumeSession,
  persistQuestionEverywhere,
  submitQuestionAnswer,
  finalizeAndSubmitSession,
  runAutoQuiz,
} = require('./lib/quizRunner');
const { runWithConcurrency, createBatchManager } = require('./lib/batchRunner');
const { createSmsWebhookManager } = require('./lib/smsWebhook');
const { chooseAnswerForQuestion } = require('./lib/questionSolver');
const { generateRandomProfile } = require('./lib/randomProfile');
const {
  normalizeFirebaseUrl,
  scanPanelsBulk,
  extractDevicesFromPanel,
  createFirebasePanelStore,
} = require('./lib/firebasePanel');
const { createFirebaseAutoEngine } = require('./lib/firebaseAutoEngine');

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function isHttpsRequest(req) {
  const fwdProto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (fwdProto === 'https') return true;
  if (fwdProto === 'http') return false;
  return Boolean(req?.socket?.encrypted);
}

function sha256Digest(value) {
  return crypto.createHash('sha256').update(String(value ?? '')).digest();
}

function timingSafeTextEqual(a, b) {
  return crypto.timingSafeEqual(sha256Digest(a), sha256Digest(b));
}

function verifyBasicAuth(req, expectedUser, expectedPassword) {
  const header = String(req?.headers?.authorization || '');
  if (!header.startsWith('Basic ')) return false;
  let decoded = '';
  try {
    decoded = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8');
  } catch {
    return false;
  }
  const sepIdx = decoded.indexOf(':');
  if (sepIdx < 0) return false;
  const user = decoded.slice(0, sepIdx);
  const pass = decoded.slice(sepIdx + 1);
  const userOk = !expectedUser || timingSafeTextEqual(user, expectedUser);
  const passOk = timingSafeTextEqual(pass, expectedPassword);
  return userOk && passOk;
}

function sendUnauthorized(res, extraHeaders = {}) {
  res.writeHead(401, {
    ...SECURITY_HEADERS,
    ...extraHeaders,
    'WWW-Authenticate': 'Basic realm="Question Maker", charset="UTF-8"',
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify({ success: false, message: 'Authentication required.' }));
}

function openSseStream(req, res, extraHeaders = {}) {
  const headers = {
    ...SECURITY_HEADERS,
    ...extraHeaders,
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  };
  if (isHttpsRequest(req)) {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  res.writeHead(200, headers);
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  let closed = false;
  const pingTimer = setInterval(() => {
    if (closed || res.writableEnded || res.destroyed) return;
    try {
      res.write(': keepalive\n\n');
    } catch {
      cleanup();
    }
  }, 20000);
  if (typeof pingTimer.unref === 'function') pingTimer.unref();

  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(pingTimer);
  };
  req.on('close', cleanup);
  res.on('close', cleanup);
  res.on('finish', cleanup);

  return {
    send: (ev) => {
      if (closed || res.writableEnded || res.destroyed) return;
      try {
        res.write(`data: ${JSON.stringify(ev)}\n\n`);
      } catch {
        cleanup();
      }
    },
    end: () => {
      cleanup();
      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    },
  };
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    ...extraHeaders,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('Request payload too large.');
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('Invalid JSON request body.');
    err.status = 400;
    throw err;
  }
}

async function readFlexibleBody(req, maxBytes = 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('Request payload too large.');
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};

  const ctype = String(req.headers['content-type'] || '').toLowerCase();
  if (ctype.includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(raw).entries());
  }
  if (raw.startsWith('{') || raw.startsWith('[')) {
    try {
      return JSON.parse(raw);
    } catch {
      // Fall through to form/plain text parsing
    }
  }
  if (!ctype.includes('application/json') && raw.includes('=') && raw.includes('&')) {
    return Object.fromEntries(new URLSearchParams(raw).entries());
  }
  return { message: raw };
}

function createApp(options = {}) {
  const publicDir = path.resolve(options.publicDir || path.join(__dirname, 'public'));
  const appPassword = String(options.appPassword ?? process.env.APP_PASSWORD ?? '').trim();
  const appUsername = String(options.appUsername ?? process.env.APP_USERNAME ?? 'admin').trim();
  const publicUrl = String(options.publicUrl ?? process.env.PUBLIC_URL ?? '').trim();
  let proxyManagerRef = options.proxyManager || null;
  const resolvedDataDir = options.dataDir || process.env.DATA_DIR || path.join(__dirname, 'data');
  const storage =
    options.storage ||
    createStorage(resolvedDataDir, {
      isEphemeralFn: () => Boolean(proxyManagerRef?.settings?.ephemeralAccountMode ?? true),
    });

  if (!proxyManagerRef) {
    proxyManagerRef = new ProxyManager({
      dataDir: storage.dataDir,
      vault: storage.vault,
      atomicWriteFile: storage.atomicWriteFile,
      testUrl: options.proxyTestUrl || 'https://api.g3q.ai/api/landing/summary',
    });
  }
  const proxyManager = proxyManagerRef;
  const g3qClient = options.g3qClient || new G3QClient({ proxyManager });

  storage.ensureDirsSync();

  const activeRuns = new Map();
  const interactiveSessions = new Map();
  let batchManager = null;
  const smsWebhook = createSmsWebhookManager({
    dataDir: storage.dataDir,
    vault: storage.vault,
    atomicWriteFile: storage.atomicWriteFile,
  });
  const firebaseStore = createFirebasePanelStore({
    dataDir: storage.dataDir,
    atomicWriteFile: storage.atomicWriteFile,
  });
  const firebaseAutoEngine = createFirebaseAutoEngine({
    g3qClient,
    storage,
    panelStore: firebaseStore,
    onAccountReady: async ({ token, user, mobile, cookies, device, source, forcePersist }) => {
      return await storage.saveAccount({
        token,
        user,
        mobile,
        cookies,
        device,
        source,
        forcePersist: Boolean(forcePersist),
      });
    },
  });

  function cleanupOldRuns() {
    const cutoff = Date.now() - 2 * 60 * 60 * 1000;
    for (const [runId, run] of activeRuns.entries()) {
      if (run.finishedAt && run.finishedAt < cutoff) {
        activeRuns.delete(runId);
      }
    }
  }

  function pushRunEvent(run, ev) {
    const stamped = { ts: Date.now(), ...ev };
    run.events.push(stamped);
    if (ev.type === 'session_started') {
      run.sessionId = ev.sessionId;
      run.quizTitle = ev.quizTitle;
      run.questionCount = ev.questionCount;
      run.jsonPath = ev.jsonPath;
      run.txtPath = ev.txtPath;
      run.bankPath = ev.bankPath;
    } else if (ev.type === 'question_saved') {
      const idx = run.capturedQuestions.findIndex((q) => String(q.id) === String(ev.entry?.id));
      if (idx >= 0) run.capturedQuestions[idx] = ev.entry;
      else run.capturedQuestions.push(ev.entry);
      run.totalUniqueQuestions = ev.totalUniqueQuestions;
    } else if (ev.type === 'account_deleted') {
      run.accountDeleted = true;
      run.deleteResult = ev;
      run.usage = ev.usage || run.usage || null;
    } else if (ev.type === 'delete_skipped_limit' || ev.type === 'delete_failed') {
      run.deleteResult = ev;
      run.usage = ev.usage || run.usage || null;
    } else if (ev.type === 'completed') {
      run.status = 'completed';
      run.result = ev;
      run.usage = ev.usage || run.usage || null;
      if (typeof ev.accountDeleted === 'boolean') run.accountDeleted = ev.accountDeleted;
      if (ev.deleteResult) run.deleteResult = ev.deleteResult;
      run.finishedAt = Date.now();
    } else if (ev.type === 'already_played') {
      run.status = 'already_played';
      run.result = ev;
      run.usage = ev.usage || run.usage || null;
      run.finishedAt = Date.now();
    } else if (ev.type === 'error') {
      run.status = 'error';
      run.error = ev.message;
      run.finishedAt = Date.now();
    }

    for (const listener of run.listeners) {
      try {
        listener(stamped);
      } catch {
        // Ignore dead SSE listener
      }
    }
  }

  function startBackgroundAutoRun({
    token,
    user,
    mobile,
    language = 'en',
    pacingMode = 'fast',
    perQuestionDelayMs = null,
    existingSessionState = null,
    autoDeleteAfter = false,
  }) {
    cleanupOldRuns();
    const runId = crypto.randomUUID();
    const controller = new AbortController();
    const run = {
      runId,
      status: 'running',
      startedAt: Date.now(),
      finishedAt: null,
      sessionId: existingSessionState?.sessionId || null,
      quizTitle: existingSessionState?.sessionRecord?.quizTitle || null,
      questionCount: existingSessionState?.questionCount || 15,
      jsonPath: existingSessionState?.filePaths?.jsonPath || null,
      txtPath: existingSessionState?.filePaths?.txtPath || null,
      bankPath: storage.bankPath,
      capturedQuestions: existingSessionState
        ? [...existingSessionState.sessionRecord.questions]
        : [],
      totalUniqueQuestions: null,
      accountDeleted: false,
      deleteResult: null,
      usage: null,
      result: null,
      error: null,
      events: [],
      listeners: new Set(),
      controller,
    };
    activeRuns.set(runId, run);

    (async () => {
      try {
        await runAutoQuiz({
          client: g3qClient,
          storage,
          token,
          user,
          mobile,
          language,
          pacingMode,
          perQuestionDelayMs,
          existingSessionState,
          autoDeleteAfter: Boolean(autoDeleteAfter),
          signal: controller.signal,
          onEvent: (ev) => pushRunEvent(run, ev),
        });
      } catch (err) {
        pushRunEvent(run, {
          type: 'error',
          message: err.message || 'Quiz run failed unexpectedly.',
        });
      }
    })();

    return run;
  }

  async function serveStatic(reqPath, res) {
    const cleanPath = reqPath === '/' ? '/index.html' : reqPath;
    const resolved = path.resolve(publicDir, '.' + cleanPath);
    if (!resolved.startsWith(publicDir + path.sep) && resolved !== path.join(publicDir, 'index.html')) {
      sendJson(res, 403, { success: false, message: 'Forbidden' });
      return;
    }

    try {
      const stat = await fsp.stat(resolved);
      if (!stat.isFile()) {
        sendJson(res, 404, { success: false, message: 'Not found' });
        return;
      }
      const ext = path.extname(resolved).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      const content = await fsp.readFile(resolved);
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': contentType, 'Cache-Control': 'no-store' });
      res.end(content);
    } catch {
      sendJson(res, 404, { success: false, message: 'Not found' });
    }
  }

  async function getUsageSafe(mobile) {
    if (!mobile || typeof storage.getNumberUsage !== 'function') return null;
    try {
      return await storage.getNumberUsage(mobile);
    } catch {
      return null;
    }
  }

  async function buildExportedSessionsPayload({ accountIds = null, tabAccounts = [], language = 'en' } = {}) {
    const saved = await storage.getAccounts();
    const filterSet = Array.isArray(accountIds) && accountIds.length > 0
      ? new Set(accountIds.map((id) => String(id)))
      : null;

    const combined = [];
    const seenTokens = new Set();
    const seenIds = new Set();

    for (const acc of saved) {
      if (filterSet && !filterSet.has(String(acc.id))) continue;
      if (!acc.token) continue;
      combined.push(acc);
      seenTokens.add(acc.token);
      if (acc.id) seenIds.add(String(acc.id));
    }

    if (Array.isArray(tabAccounts)) {
      for (const tabAcc of tabAccounts) {
        if (!tabAcc?.token) continue;
        const tid = tabAcc.id ? String(tabAcc.id) : '';
        if (filterSet && (!tid || !filterSet.has(tid)) && !filterSet.has(`tok:${tabAcc.token}`)) continue;
        if (seenTokens.has(tabAcc.token) || (tid && seenIds.has(tid))) continue;
        combined.push(tabAcc);
        seenTokens.add(tabAcc.token);
        if (tid) seenIds.add(tid);
      }
    }

    const sessions = combined.map((acc) => {
      const bundle = buildAccountCookieBundle({
        token: acc.token,
        user: acc,
        setCookies: Array.isArray(acc.cookies) ? acc.cookies : [],
        language,
      });
      return {
        id: acc.id || '',
        name: acc.name || 'Candidate',
        role: acc.role || 'citizen',
        maskedMobile: acc.maskedMobile || maskMobile(acc.mobile || ''),
        district: acc.district || null,
        taluka: acc.taluka || null,
        institute: acc.institute || null,
        source: acc.source || 'manual',
        createdAt: acc.createdAt || null,
        lastLoginAt: acc.lastLoginAt || null,
        quizRunsCount: Number(acc.quizRunsCount) || 0,
        token: bundle.token,
        cookieString: bundle.cookieString,
        cookies: bundle.cookies,
        localStorageSession: bundle.localStorageSession,
        consoleLoginScript: bundle.consoleLoginScript,
        bookmarkletHref: bundle.bookmarkletHref,
      };
    });

    return {
      success: true,
      count: sessions.length,
      exportedAt: new Date().toISOString(),
      sessions,
      bulkLinesText: sessions.map((s) => s.cookieString).join('\n'),
      ggqLinesText: sessions.map((s) => s.localStorageSession).join('\n'),
      tokensText: sessions.map((s) => s.token).join('\n'),
    };
  }

  async function resolveAuthTokenAndMeta(body) {
    if (body.token) {
      let resolvedUser = body.user || null;
      if (!resolvedUser && body.accountId) {
        resolvedUser = await storage.findAccountById(body.accountId).catch(() => null);
      }
      return {
        token: body.token,
        user: resolvedUser,
        mobile: body.mobile || resolvedUser?.mobile || '',
      };
    }
    if (body.accountId) {
      const saved = await storage.findAccountById(body.accountId);
      if (saved?.token) {
        return {
          token: saved.token,
          user: saved,
          mobile: body.mobile || saved.maskedMobile || '',
        };
      }
    }
    return { token: null, user: null, mobile: '' };
  }

  batchManager = createBatchManager({
    g3qClient,
    storage,
    resolveAuthTokenAndMeta,
  });

  async function handleRequest(req, res) {
    const urlObj = new URL(req.url, 'http://localhost');
    const pathname = urlObj.pathname;
    const reqHttps = isHttpsRequest(req);
    const hstsHeaders = reqHttps ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {};
    const send = (statusCode, payload) => sendJson(res, statusCode, payload, hstsHeaders);

    try {
      // Lightweight liveness probe for Render / Docker / load balancers (never touches large files or auth)
      if (req.method === 'GET' && pathname === '/api/healthz') {
        return send(200, {
          ok: true,
          service: 'Question Maker',
          uptimeSec: Math.floor(process.uptime()),
          timestamp: new Date().toISOString(),
        });
      }

      // Optional HTTP Basic Auth gate when APP_PASSWORD is set (keeps /api/healthz & secret-verified webhook push accessible)
      if (appPassword && pathname !== '/api/sms-webhook/push') {
        if (!verifyBasicAuth(req, appUsername, appPassword)) {
          return sendUnauthorized(res, hstsHeaders);
        }
      }

      await proxyManager.ensureLoaded();
      if (req.method === 'GET' && !pathname.startsWith('/api/')) {
        return await serveStatic(pathname, res);
      }

      // Health
      if (req.method === 'GET' && pathname === '/api/health') {
        const [bank, sessions, accounts] = await Promise.all([
          storage.getBank(),
          storage.listSessions(),
          storage.getPublicAccounts(),
        ]);
        const proxySummary = proxyManager.getPublicSummary();
        return sendJson(res, 200, {
          ok: true,
          service: 'Question Maker',
          dataDir: storage.dataDir,
          bankPath: storage.bankPath,
          jsonlPath: storage.jsonlPath,
          sessionsDir: storage.sessionsDir,
          totalUniqueQuestions: bank.totalUniqueQuestions,
          totalSessions: sessions.length,
          totalAccounts: accounts.length,
          privacy: {
            proxyCount: proxySummary.count,
            ...proxySummary.settings,
            lastProxyUsed: g3qClient.lastRequestMeta?.proxyUsed || null,
            lastFingerprint: g3qClient.lastRequestMeta?.fingerprint || null,
          },
        });
      }

      // Proxies & Privacy Controls
      if (req.method === 'GET' && pathname === '/api/proxies') {
        return sendJson(res, 200, { success: true, ...proxyManager.getPublicSummary() });
      }

      if (req.method === 'POST' && pathname === '/api/proxies') {
        const body = await readJsonBody(req);
        const mode = body.mode === 'add' ? 'add' : 'replace';
        const result =
          mode === 'add'
            ? await proxyManager.addProxiesFromText(body.rawText || '')
            : await proxyManager.setProxiesFromText(body.rawText || '');
        return sendJson(res, 200, {
          success: true,
          ...result,
          settings: proxyManager.settings,
        });
      }

      if (req.method === 'POST' && pathname === '/api/proxies/test') {
        const results = await proxyManager.testAllProxies();
        return sendJson(res, 200, {
          success: true,
          results,
          ...proxyManager.getPublicSummary(),
        });
      }

      if (req.method === 'POST' && pathname === '/api/proxies/remove-dead') {
        const result = await proxyManager.removeDeadProxies();
        return sendJson(res, 200, {
          success: true,
          ...result,
          ...proxyManager.getPublicSummary(),
        });
      }

      if (req.method === 'DELETE' && pathname === '/api/proxies') {
        await proxyManager.clearProxies();
        return sendJson(res, 200, { success: true, ...proxyManager.getPublicSummary() });
      }

      if (req.method === 'POST' && pathname === '/api/privacy/settings') {
        const body = await readJsonBody(req);
        const settings = await proxyManager.updateSettings(body);
        return sendJson(res, 200, { success: true, settings });
      }

      if (req.method === 'DELETE' && pathname === '/api/privacy/usage') {
        await storage.clearNumberUsage();
        return sendJson(res, 200, { success: true, cleared: true });
      }

      // Authorized Own-Device SMS Webhook (receives OTP pushes from user's own phone forwarder)
      if (req.method === 'GET' && pathname === '/api/sms-webhook/config') {
        const cfg = await smsWebhook.getPublicConfig({
          hostHeader: req.headers['x-forwarded-host'] || req.headers.host || '127.0.0.1:4500',
          port: server.address()?.port || 4500,
          protocol: reqHttps ? 'https' : 'http',
          publicUrl,
        });
        return sendJson(res, 200, { success: true, ...cfg }, hstsHeaders);
      }

      if (req.method === 'POST' && pathname === '/api/sms-webhook/rotate-secret') {
        await smsWebhook.rotateSecret();
        const cfg = await smsWebhook.getPublicConfig({
          hostHeader: req.headers['x-forwarded-host'] || req.headers.host || '127.0.0.1:4500',
          port: server.address()?.port || 4500,
          protocol: reqHttps ? 'https' : 'http',
          publicUrl,
        });
        return sendJson(res, 200, { success: true, ...cfg }, hstsHeaders);
      }

      if (req.method === 'POST' && pathname === '/api/sms-webhook/toggle') {
        const body = await readJsonBody(req);
        await smsWebhook.setEnabled(body.enabled !== false);
        const cfg = await smsWebhook.getPublicConfig({
          hostHeader: req.headers['x-forwarded-host'] || req.headers.host || '127.0.0.1:4500',
          port: server.address()?.port || 4500,
          protocol: reqHttps ? 'https' : 'http',
          publicUrl,
        });
        return sendJson(res, 200, { success: true, ...cfg }, hstsHeaders);
      }

      if (req.method === 'DELETE' && pathname === '/api/sms-webhook/inbox') {
        smsWebhook.clearInbox();
        return sendJson(res, 200, { success: true, cleared: true });
      }

      if ((req.method === 'POST' || req.method === 'GET') && pathname === '/api/sms-webhook/push') {
        await smsWebhook.ensureLoaded();
        const body = req.method === 'POST' ? await readFlexibleBody(req) : {};
        const headerSecret = req.headers['x-qm-webhook-secret'];
        const authHeader = String(req.headers.authorization || '');
        const bearerSecret = /^Bearer\s+/i.test(authHeader) ? authHeader.replace(/^Bearer\s+/i, '').trim() : '';
        const querySecret = urlObj.searchParams.get('secret') || '';
        const providedSecret = headerSecret || bearerSecret || body.secret || querySecret || '';

        if (!smsWebhook.verifySecret(providedSecret)) {
          return sendJson(res, 401, {
            success: false,
            message: 'Invalid or missing SMS webhook secret.',
          });
        }

        const payload = {
          otp: body.otp ?? urlObj.searchParams.get('otp') ?? '',
          message:
            body.message ??
            body.msg ??
            body.text ??
            body.body ??
            body.sms ??
            body.smsBody ??
            body.content ??
            urlObj.searchParams.get('message') ??
            urlObj.searchParams.get('msg') ??
            urlObj.searchParams.get('text') ??
            '',
          messages: Array.isArray(body.messages) ? body.messages : undefined,
          mobile:
            body.mobile ??
            body.to ??
            body.phone ??
            body.receiver ??
            urlObj.searchParams.get('mobile') ??
            urlObj.searchParams.get('to') ??
            '',
          sender: body.sender ?? body.from ?? body.title ?? urlObj.searchParams.get('sender') ?? '',
        };
        const entry = await smsWebhook.pushSms(payload);
        return sendJson(res, 200, { success: true, entry });
      }

      if (req.method === 'GET' && pathname === '/api/sms-webhook/poll') {
        const mobile = urlObj.searchParams.get('mobile') || '';
        const afterTs = Number(urlObj.searchParams.get('afterTs')) || 0;
        const limit = Math.min(Math.max(1, Number(urlObj.searchParams.get('limit')) || 4), 10);
        const otpEntries = await smsWebhook.findRecentOtps({ mobile, afterTs, limit });
        return sendJson(res, 200, {
          success: true,
          otpEntry: otpEntries[0] || null,
          otpEntries,
          checkedCount: otpEntries.length,
        });
      }

      if (req.method === 'GET' && pathname === '/api/sms-webhook/events') {
        await smsWebhook.ensureLoaded();
        const sse = openSseStream(req, res);
        sse.send({ type: 'connected', ts: Date.now() });
        const unsubscribe = smsWebhook.addListener((ev) => {
          sse.send(ev);
        });
        req.on('close', unsubscribe);
        return;
      }

      // Tracked per-number delete & play usage (HMAC-SHA256 keyed; no raw digits exposed)
      if (req.method === 'GET' && pathname === '/api/auth/number-usage') {
        const mobile = urlObj.searchParams.get('mobile') || '';
        const usage = await storage.getNumberUsage(mobile);
        return sendJson(res, 200, { success: true, usage });
      }

      // OTP Step 1: Request OTP (always uses brand-new fingerprint; never reuses old fingerprint)
      if (req.method === 'POST' && pathname === '/api/auth/otp/request') {
        const body = await readJsonBody(req);
        const result = await g3qClient.requestOtp(body.mobile);
        const usage = await getUsageSafe(body.mobile);
        return sendJson(res, 200, {
          ...result,
          mobile: maskMobile(result.mobile),
          usage,
        });
      }

      // OTP Step 2: Verify OTP
      if (req.method === 'POST' && pathname === '/api/auth/otp/verify') {
        const body = await readJsonBody(req);
        const verifyRes = await g3qClient.verifyOtp({
          otpToken: body.otpToken,
          otp: body.otp,
          device: body.device || null,
        });

        const masked = maskMobile(body.mobile || verifyRes.mobile || '');

        if (verifyRes.needsSignup || !verifyRes.token) {
          const usage = await getUsageSafe(body.mobile || verifyRes.mobile || '');
          return sendJson(res, 200, {
            success: true,
            needsSignup: true,
            needsProfile: Boolean(verifyRes.needsProfile),
            otpToken: verifyRes.otpToken,
            maskedMobile: masked,
            device: verifyRes.device,
            proxyUsed: verifyRes.proxyUsed || null,
            usage,
            message: verifyRes.message || 'OTP verified! Please enter signup details.',
          });
        }

        const [, liveUser] = await Promise.all([
          g3qClient.enrollDevice(verifyRes.token, verifyRes.device),
          verifyRes.user
            ? Promise.resolve(verifyRes.user)
            : g3qClient.getMe(verifyRes.token).catch(() => null),
        ]);
        const setCookies = Array.isArray(verifyRes.setCookies) ? verifyRes.setCookies : [];
        const [savedAcc, usage] = await Promise.all([
          storage.saveAccount({
            token: verifyRes.token,
            user: liveUser,
            mobile: body.mobile || '',
            device: verifyRes.device,
            cookies: setCookies,
            source: body.saveSession ? 'login_saved' : body.saveExisting ? 'existing_saved' : 'manual',
            forcePersist: Boolean(body.saveSession || body.forcePersist || body.saveExisting),
          }),
          getUsageSafe(body.mobile || verifyRes.mobile || liveUser?.mobile || ''),
        ]);
        const sessionBundle = buildAccountCookieBundle({
          token: verifyRes.token,
          user: liveUser,
          setCookies,
        });

        return sendJson(res, 200, {
          success: true,
          needsSignup: false,
          existing: true,
          message: `Logged in as ${liveUser?.name || 'Candidate'}!`,
          token: verifyRes.token,
          user: liveUser,
          account: savedAcc,
          device: verifyRes.device,
          proxyUsed: verifyRes.proxyUsed || null,
          sessionBundle,
          usage,
        });
      }

      // OTP Step 3 (New User): Register Citizen / College / School
      if (req.method === 'POST' && pathname === '/api/auth/register') {
        const body = await readJsonBody(req);
        const role = String(body.role || 'citizen').trim().toLowerCase();
        const mappedRole = role === 'school' ? 'student' : role;
        const fullName = String(body.fullName || body.name || '').trim();

        let regRes;
        if (mappedRole === 'college' || mappedRole === 'student') {
          regRes = await g3qClient.registerRoster({
            otpToken: body.otpToken,
            role: mappedRole,
            fullName,
            dateOfBirth: body.dateOfBirth,
            gender: body.gender || 'MALE',
            grade: body.grade || '',
            districtId: body.districtId,
            talukaId: body.talukaId,
            instituteId: body.instituteId,
            device: body.device || null,
          });
        } else {
          regRes = await g3qClient.registerCitizen({
            otpToken: body.otpToken,
            name: fullName,
            surname: body.surname || '',
            dateOfBirth: body.dateOfBirth,
            gender: body.gender || 'MALE',
            districtId: body.districtId,
            talukaId: body.talukaId,
            device: body.device || null,
          });
        }

        if (!regRes?.token) {
          return sendJson(res, 400, {
            success: false,
            message: regRes?.message || 'Registration completed without an access token.',
          });
        }

        const regCookies = Array.isArray(regRes.setCookies) ? regRes.setCookies : [];
        const [, savedAcc, usage] = await Promise.all([
          g3qClient.enrollDevice(regRes.token, regRes.device),
          storage.saveAccount({
            token: regRes.token,
            user: regRes.user,
            mobile: body.mobile || '',
            device: regRes.device,
            cookies: regCookies,
            source: body.saveSession ? 'login_saved' : 'manual',
            forcePersist: Boolean(body.saveSession || body.forcePersist),
          }),
          getUsageSafe(body.mobile || regRes.user?.mobile || ''),
        ]);
        const sessionBundle = buildAccountCookieBundle({
          token: regRes.token,
          user: regRes.user,
          setCookies: regCookies,
        });

        return sendJson(res, 200, {
          success: true,
          message: `Registered & logged in as ${regRes.user?.name || fullName}!`,
          token: regRes.token,
          user: regRes.user,
          account: savedAcc,
          device: regRes.device,
          proxyUsed: regRes.proxyUsed || null,
          sessionBundle,
          usage,
        });
      }

      // Open / Authenticate an account directly using a Cookie string, ggq:v1:session JSON, or Bearer token
      if (req.method === 'POST' && pathname === '/api/auth/token-login') {
        const body = await readJsonBody(req);
        const token = extractTokenFromInput(body.cookie || body.token || body.rawInput || '');
        const jwt = decodeJwtPayload(token);
        if (jwt?.exp && Number(jwt.exp) * 1000 < Date.now()) {
          return sendJson(res, 401, {
            success: false,
            message: 'That G3Q token/cookie has expired. Please login with OTP instead.',
          });
        }

        const liveUser = await g3qClient.getMe(token).catch((err) => {
          if (err.status === 401 || err.status === 502 || err.status === 503) throw err;
          return {
            id: jwt?.id || null,
            role: jwt?.role || 'citizen',
            name: 'Candidate',
          };
        });
        const cleanMob = normalizeMobile(body.mobile || liveUser?.mobile || '');
        const savedAcc = await storage.saveAccount({
          token,
          user: liveUser,
          mobile: /^\d{10}$/.test(cleanMob) ? cleanMob : '',
          source: 'cookie_import',
          forcePersist: Boolean(body.saveSession || body.forcePersist),
        });
        const usage = await getUsageSafe(/^\d{10}$/.test(cleanMob) ? cleanMob : '');
        const sessionBundle = buildAccountCookieBundle({
          token,
          user: liveUser,
          language: body.language || 'en',
        });

        return sendJson(res, 200, {
          success: true,
          message: `Opened account ${liveUser?.name || 'Candidate'} via cookie/token!`,
          token,
          user: liveUser,
          account: savedAcc,
          proxyUsed: g3qClient.lastRequestMeta?.proxyUsed || null,
          sessionBundle,
          usage,
        });
      }

      // Inspect account details & build browser cookie / auto-login bundle
      if (req.method === 'POST' && pathname === '/api/accounts/session') {
        const body = await readJsonBody(req);
        const auth = await resolveAuthTokenAndMeta(body);
        if (!auth.token) {
          return sendJson(res, 400, {
            success: false,
            message: 'Authorization token or saved account is required.',
          });
        }

        let liveUser = auth.user || null;
        let currentSession = null;
        let meErr = null;
        if (body.inspectLive) {
          const [meRes, sessRes] = await Promise.all([
            g3qClient.getMe(auth.token).catch((err) => {
              meErr = err;
              return null;
            }),
            g3qClient.getCurrentSession(auth.token).catch(() => null),
          ]);
          if (meRes) liveUser = { ...(liveUser || {}), ...meRes };
          currentSession = sessRes?.session || null;
        }

        const accountDeleted = Boolean(
          meErr && (isDeletedAccountError(meErr) || Number(meErr.status) === 401 || Number(meErr.status) === 404)
        );
        if (accountDeleted && body.autoPrune !== false) {
          await storage.removeAccount({
            token: auth.token,
            id: body.accountId || auth.user?.id,
          }).catch(() => false);
        }

        const sessionBundle = buildAccountCookieBundle({
          token: auth.token,
          user: liveUser,
          setCookies: Array.isArray(auth.user?.cookies) ? auth.user.cookies : [],
          language: body.language || 'en',
        });

        return sendJson(res, 200, {
          success: true,
          accountDeleted,
          liveStatus: accountDeleted ? 'deleted' : meErr ? 'error' : body.inspectLive ? 'alive' : 'cached',
          liveMessage: meErr?.message || null,
          user: liveUser,
          currentSession,
          sessionBundle,
        });
      }

      // Fast Delete active G3Q account (single direct DELETE call by default; max 3 deletes per number)
      if (req.method === 'POST' && pathname === '/api/auth/delete-account') {
        const t0 = Date.now();
        const body = await readJsonBody(req);
        if (body.consentAccepted === false) {
          return sendJson(res, 400, {
            success: false,
            message: 'Account deletion requires explicit consent confirmation.',
          });
        }

        const auth = await resolveAuthTokenAndMeta(body);
        if (!auth.token) {
          return sendJson(res, 400, {
            success: false,
            message: 'Authorization token or saved account is required to delete the account.',
          });
        }

        const preMobile = body.mobile || auth.mobile || auth.user?.mobile || '';
        const preUsage = await getUsageSafe(preMobile);
        if (preUsage?.tracked && preUsage.limitReached && body.force !== true) {
          return sendJson(res, 400, {
            success: false,
            limitReached: true,
            usage: preUsage,
            message: `Delete limit reached (${preUsage.deleteCount}/${preUsage.maxDeletes} deletes used for ${preUsage.maskedMobile || 'this number'}). Maximum 3 account deletions per mobile number.`,
          });
        }

        let delRes = null;
        let removedStale = false;
        try {
          delRes = await g3qClient.deleteAccount(auth.token, {
            consentAccepted: body.consentAccepted !== false,
            consentVersion: body.consentVersion || 'delete-v1',
            verifyFirst: Boolean(body.verifyFirst),
          });
        } catch (delErr) {
          if (delErr.status === 401 || isDeletedAccountError(delErr)) {
            removedStale = true;
            delRes = {
              success: true,
              ok: true,
              alreadyGone: true,
              durationMs: Date.now() - t0,
              message: delErr.message || 'Session expired or already deleted on G3Q — removed stale session cleanly.',
              proxyUsed: g3qClient.lastRequestMeta?.proxyUsed || null,
            };
          } else {
            throw delErr;
          }
        }

        for (const [iid, ctx] of interactiveSessions.entries()) {
          if (ctx.token === auth.token) interactiveSessions.delete(iid);
        }

        const trackingMobile = preMobile || delRes.profile?.mobile || '';
        const digits = normalizeMobile(trackingMobile);
        const canReqOtp = Boolean(body.requestNewOtp) && /^\d{10}$/.test(digits);

        const removePromise = storage
          .removeAccount({
            token: auth.token,
            id: body.accountId || delRes.profile?.id || auth.user?.id,
          })
          .catch(() => false);

        const recordPromise =
          !delRes.alreadyGone && trackingMobile && typeof storage.recordNumberDelete === 'function'
            ? storage.recordNumberDelete(trackingMobile).catch(() => preUsage)
            : Promise.resolve(preUsage);

        const otpPromise = canReqOtp
          ? g3qClient
              .requestOtp(digits)
              .then((reqOtp) => ({
                ok: true,
                otpResult: { ...reqOtp, mobile: maskMobile(reqOtp.mobile) },
                otpError: null,
              }))
              .catch((otpErr) => ({
                ok: false,
                otpResult: null,
                otpError: otpErr.message || 'Account deleted, but requesting fresh OTP failed.',
              }))
          : Promise.resolve({
              ok: false,
              otpResult: null,
              otpError: body.requestNewOtp ? 'Enter the 10-digit mobile number to send a fresh OTP.' : null,
            });

        const [, usage, otpOutcome] = await Promise.all([removePromise, recordPromise, otpPromise]);

        return sendJson(res, 200, {
          success: true,
          deleted: !removedStale,
          alreadyGone: Boolean(delRes.alreadyGone),
          removedStale,
          durationMs: Date.now() - t0,
          message: delRes.alreadyGone
            ? 'Account was already deleted on G3Q — removed stale session cleanly.'
            : delRes.message || 'G3Q account deleted cleanly.',
          proxyUsed: delRes.proxyUsed || null,
          usage,
          otpResult: otpOutcome.otpResult,
          otpError: otpOutcome.otpError,
        });
      }

      // Bulk OTP Request across user-owned numbers concurrently (fresh fingerprint + rotating proxy per number)
      if (req.method === 'POST' && pathname === '/api/auth/bulk-otp-request') {
        const body = await readJsonBody(req);
        const rawList = Array.isArray(body.mobiles)
          ? body.mobiles
          : String(body.mobilesText || body.rawText || '').split(/[\r\n,;]+/);
        const uniqueNums = [];
        const seen = new Set();
        for (const item of rawList) {
          const d = normalizeMobile(item);
          if (isValidMobile(d) && !seen.has(d)) {
            seen.add(d);
            uniqueNums.push(d);
          }
        }
        if (uniqueNums.length === 0) {
          return sendJson(res, 400, { success: false, message: 'Provide at least one valid 10-digit mobile number.' });
        }

        const results = new Array(uniqueNums.length);
        await runWithConcurrency(
          uniqueNums,
          body.concurrency || 5,
          async (mob, idx) => {
            try {
              const [otpRes, usage] = await Promise.all([
                g3qClient.requestOtp(mob),
                getUsageSafe(mob),
              ]);
              results[idx] = {
                index: idx,
                ok: true,
                maskedMobile: otpRes.maskedMobile || maskMobile(mob),
                otpToken: otpRes.otpToken,
                case: otpRes.case,
                resendSeconds: otpRes.resendSeconds,
                device: otpRes.device,
                proxyUsed: otpRes.proxyUsed || null,
                usage,
                message: otpRes.message,
              };
            } catch (err) {
              results[idx] = {
                index: idx,
                ok: false,
                maskedMobile: maskMobile(mob),
                error: err.message || 'OTP request failed',
              };
            }
          }
        );

        return sendJson(res, 200, {
          success: true,
          total: uniqueNums.length,
          results,
        });
      }

      // Bulk Cookie / Token Import across multiple lines concurrently (supports optional mobile|cookie format)
      if (req.method === 'POST' && pathname === '/api/auth/bulk-token-login') {
        const body = await readJsonBody(req);
        const rawLines = Array.isArray(body.lines)
          ? body.lines
          : String(body.rawText || '').split(/\r?\n/);
        const entries = rawLines.map((l) => String(l || '').trim()).filter(Boolean);
        if (entries.length === 0) {
          return sendJson(res, 400, { success: false, message: 'Paste at least one cookie, ggq:v1:session JSON, or Bearer token.' });
        }

        const opened = [];
        const failed = [];
        await runWithConcurrency(
          entries,
          body.concurrency || 4,
          async (line, idx) => {
            try {
              let optMobile = '';
              let rawCredential = line;
              const pipeIdx = line.indexOf('|');
              if (pipeIdx > 0) {
                const candidateMob = normalizeMobile(line.slice(0, pipeIdx));
                if (isValidMobile(candidateMob)) {
                  optMobile = candidateMob;
                  rawCredential = line.slice(pipeIdx + 1).trim();
                }
              }

              const token = extractTokenFromInput(rawCredential);
              const jwt = decodeJwtPayload(token);
              if (jwt?.exp && Number(jwt.exp) * 1000 < Date.now()) {
                throw new Error('Token expired');
              }

              const liveUser = await g3qClient.getMe(token).catch((err) => {
                if (err.status === 401 || err.status === 502 || err.status === 503) throw err;
                return { id: jwt?.id || null, role: jwt?.role || 'citizen', name: 'Candidate' };
              });

              const cleanMob = normalizeMobile(optMobile || liveUser?.mobile || '');
              const validMob = isValidMobile(cleanMob) ? cleanMob : '';
              const [savedAcc, usage] = await Promise.all([
                storage.saveAccount({
                  token,
                  user: liveUser,
                  mobile: validMob,
                  source: 'cookie_import',
                  forcePersist: Boolean(body.saveSession || body.forcePersist),
                }),
                getUsageSafe(validMob),
              ]);
              const sessionBundle = buildAccountCookieBundle({
                token,
                user: liveUser,
                language: body.language || 'en',
              });

              opened.push({
                index: idx,
                token,
                account: savedAcc,
                user: liveUser,
                maskedMobile: validMob ? maskMobile(validMob) : (liveUser?.mobile || '••••••'),
                sessionBundle,
                usage,
              });
            } catch (err) {
              failed.push({
                index: idx,
                linePreview: line.slice(0, 32) + (line.length > 32 ? '...' : ''),
                error: err.message || 'Invalid cookie/token',
              });
            }
          }
        );

        return sendJson(res, 200, {
          success: true,
          total: entries.length,
          openedCount: opened.length,
          failedCount: failed.length,
          opened,
          failed,
        });
      }

      // Random Signup Profile Generator (citizen | college | student | any)
      if (req.method === 'GET' && pathname === '/api/auth/random-profile') {
        const role = urlObj.searchParams.get('role') || 'citizen';
        const profile = await generateRandomProfile({ g3qClient, role });
        return sendJson(res, 200, { success: true, profile });
      }

      // Geography: Districts & Talukas
      if (req.method === 'GET' && pathname === '/api/geography/districts') {
        const lang = urlObj.searchParams.get('lang') || 'en';
        const data = await g3qClient.getDistricts(lang);
        return sendJson(res, 200, data);
      }

      // Geography: Colleges or Schools (Area list or State-wide Search)
      if (req.method === 'GET' && pathname === '/api/geography/institutes') {
        const kind = urlObj.searchParams.get('kind') === 'schools' ? 'schools' : 'colleges';
        const q = (urlObj.searchParams.get('q') || '').trim();
        const limit = Number(urlObj.searchParams.get('limit')) || 40;
        if (q) {
          const data = await g3qClient.searchInstitutes(kind, q, limit);
          return sendJson(res, 200, data);
        }
        const districtId = Number(urlObj.searchParams.get('districtId'));
        const talukaId = Number(urlObj.searchParams.get('talukaId'));
        if (kind === 'colleges') {
          const data = await g3qClient.getCollegesByDistrict(districtId);
          return sendJson(res, 200, data);
        }
        const data = await g3qClient.getSchoolsByTaluka(districtId, talukaId);
        return sendJson(res, 200, data);
      }

      // Saved accounts inside Question Maker (strictly masked; zero raw tokens or raw mobiles exposed)
      if (req.method === 'GET' && pathname === '/api/accounts') {
        const [accounts, undoCount] = await Promise.all([
          storage.getPublicAccounts(),
          storage.getUndoCount(),
        ]);
        return sendJson(res, 200, {
          success: true,
          ephemeralAccountMode: proxyManager.settings.ephemeralAccountMode,
          undoCount,
          accounts,
        });
      }

      if (req.method === 'DELETE' && pathname === '/api/accounts') {
        await storage.clearAccounts();
        return sendJson(res, 200, { success: true, undoCount: 0, accounts: [] });
      }

      if (req.method === 'POST' && pathname === '/api/accounts/remove') {
        const body = await readJsonBody(req);
        const ids = Array.isArray(body.accountIds) ? body.accountIds : [];
        const tokens = Array.isArray(body.tokens) ? body.tokens : [];
        const result = await storage.removeAccountsBatch({ ids, tokens, saveUndo: true });
        const accounts = await storage.getPublicAccounts();
        return sendJson(res, 200, {
          success: true,
          removedCount: result.removedCount,
          undoCount: result.undoCount,
          accounts,
        });
      }

      if (req.method === 'POST' && pathname === '/api/accounts/restore') {
        const result = await storage.restoreLastRemovedAccounts();
        return sendJson(res, 200, {
          success: true,
          restoredCount: result.restoredCount,
          undoCount: result.undoCount,
          accounts: result.accounts,
        });
      }

      if (req.method === 'POST' && pathname === '/api/accounts/prune-dead') {
        const body = await readJsonBody(req);
        const saved = await storage.getAccounts();
        const filterSet = Array.isArray(body.accountIds) && body.accountIds.length > 0
          ? new Set(body.accountIds.map((x) => String(x)))
          : null;

        const targets = [];
        const seenTokens = new Set();
        const seenIds = new Set();
        for (const acc of saved) {
          if (filterSet && !filterSet.has(String(acc.id))) continue;
          targets.push(acc);
          if (acc.token) seenTokens.add(acc.token);
          if (acc.id) seenIds.add(String(acc.id));
        }
        if (Array.isArray(body.tabAccounts)) {
          for (const tAcc of body.tabAccounts) {
            if (!tAcc?.token) continue;
            const tid = tAcc.id ? String(tAcc.id) : '';
            if (seenTokens.has(tAcc.token) || (tid && seenIds.has(tid))) continue;
            if (filterSet && (!tid || !filterSet.has(tid))) continue;
            targets.push(tAcc);
          }
        }

        const removed = [];
        const removedIds = [];
        await runWithConcurrency(targets, 5, async (acc) => {
          const jwt = acc.token ? decodeJwtPayload(acc.token) : null;
          const isExpired = Boolean(jwt?.exp && Number(jwt.exp) * 1000 < Date.now());
          let deadReason = isExpired ? 'Token expired' : null;
          if (!deadReason && acc.token) {
            try {
              await g3qClient.getMe(acc.token);
            } catch (err) {
              if (isDeletedAccountError(err) || err.status === 401 || err.status === 404 || err.status === 410) {
                deadReason = err.message || `HTTP ${err.status}`;
              }
            }
          } else if (!acc.token) {
            deadReason = 'Missing token';
          }
          if (deadReason) {
            await storage.removeAccount({ token: acc.token, id: acc.id }).catch(() => false);
            removed.push({
              id: acc.id || '',
              name: acc.name || 'Candidate',
              maskedMobile: acc.maskedMobile || '',
              reason: deadReason,
            });
            if (acc.id) removedIds.push(String(acc.id));
          }
        });

        const accounts = await storage.getPublicAccounts();
        return sendJson(res, 200, {
          success: true,
          checkedCount: targets.length,
          removedCount: removed.length,
          removedIds,
          removed,
          accounts,
        });
      }

      if (req.method === 'GET' && pathname === '/api/accounts/export-sessions') {
        const idsParam = (urlObj.searchParams.get('ids') || '').trim();
        const accountIds = idsParam ? idsParam.split(',').map((s) => s.trim()).filter(Boolean) : null;
        const format = (urlObj.searchParams.get('format') || 'json').toLowerCase();
        const language = urlObj.searchParams.get('language') || 'en';
        const download = urlObj.searchParams.get('download') === '1';
        const payload = await buildExportedSessionsPayload({ accountIds, language });

        if (format === 'cookies' || format === 'txt') {
          const headers = { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' };
          if (download) headers['Content-Disposition'] = 'attachment; filename="g3q_saved_cookies.txt"';
          res.writeHead(200, headers);
          res.end(payload.bulkLinesText + (payload.bulkLinesText ? '\n' : ''));
          return;
        }
        if (format === 'ggq') {
          const headers = { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' };
          if (download) headers['Content-Disposition'] = 'attachment; filename="g3q_saved_sessions_ggq.txt"';
          res.writeHead(200, headers);
          res.end(payload.ggqLinesText + (payload.ggqLinesText ? '\n' : ''));
          return;
        }
        if (format === 'tokens') {
          const headers = { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' };
          if (download) headers['Content-Disposition'] = 'attachment; filename="g3q_saved_tokens.txt"';
          res.writeHead(200, headers);
          res.end(payload.tokensText + (payload.tokensText ? '\n' : ''));
          return;
        }
        const headers = { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
        if (download) headers['Content-Disposition'] = 'attachment; filename="g3q_saved_sessions.json"';
        res.writeHead(200, headers);
        res.end(JSON.stringify(payload, null, 2));
        return;
      }

      if (req.method === 'POST' && pathname === '/api/accounts/export-sessions') {
        const body = await readJsonBody(req);
        const payload = await buildExportedSessionsPayload({
          accountIds: Array.isArray(body.accountIds) ? body.accountIds : null,
          tabAccounts: Array.isArray(body.tabAccounts) ? body.tabAccounts : [],
          language: body.language || 'en',
        });
        return sendJson(res, 200, payload);
      }

      // Auto Quiz Runner: Start background capture run
      if (req.method === 'POST' && pathname === '/api/quiz/auto-run') {
        const body = await readJsonBody(req);
        const auth = await resolveAuthTokenAndMeta(body);
        if (!auth.token) {
          return sendJson(res, 400, { success: false, message: 'Authorization token is required.' });
        }
        const run = startBackgroundAutoRun({
          token: auth.token,
          user: auth.user,
          mobile: auth.mobile,
          language: body.language || 'en',
          pacingMode: body.pacingMode === 'safe50s' ? 'safe50s' : 'fast',
          perQuestionDelayMs: body.perQuestionDelayMs ?? null,
          autoDeleteAfter: Boolean(body.autoDeleteAfter),
        });
        return sendJson(res, 200, { success: true, runId: run.runId });
      }

      // Auto Quiz Runner: Poll run status
      if (req.method === 'GET' && pathname === '/api/quiz/run-status') {
        const runId = urlObj.searchParams.get('runId') || '';
        const run = activeRuns.get(runId);
        if (!run) {
          return sendJson(res, 404, { success: false, message: 'Quiz run not found.' });
        }
        return sendJson(res, 200, {
          success: true,
          runId: run.runId,
          status: run.status,
          sessionId: run.sessionId,
          quizTitle: run.quizTitle,
          questionCount: run.questionCount,
          capturedCount: run.capturedQuestions.length,
          capturedQuestions: run.capturedQuestions,
          totalUniqueQuestions: run.totalUniqueQuestions,
          jsonPath: run.jsonPath,
          txtPath: run.txtPath,
          bankPath: run.bankPath,
          accountDeleted: Boolean(run.accountDeleted),
          deleteResult: run.deleteResult || null,
          usage: run.usage || null,
          result: run.result,
          error: run.error,
        });
      }

      // Auto Quiz Runner: Live SSE stream
      if (req.method === 'GET' && pathname === '/api/quiz/run-events') {
        const runId = urlObj.searchParams.get('runId') || '';
        const run = activeRuns.get(runId);
        if (!run) {
          return sendJson(res, 404, { success: false, message: 'Quiz run not found.' });
        }

        const sse = openSseStream(req, res);

        for (const past of run.events) {
          sse.send(past);
        }

        if (run.status !== 'running') {
          sse.end();
          return;
        }

        const listener = (ev) => {
          sse.send(ev);
          if (ev.type === 'completed' || ev.type === 'already_played' || ev.type === 'error') {
            run.listeners.delete(listener);
            sse.end();
          }
        };
        run.listeners.add(listener);

        req.on('close', () => {
          run.listeners.delete(listener);
        });
        return;
      }

      // Auto Quiz Runner: Cancel active run (already-saved questions stay saved!)
      if (req.method === 'POST' && pathname === '/api/quiz/run-cancel') {
        const body = await readJsonBody(req);
        const run = activeRuns.get(body.runId || '');
        if (!run) {
          return sendJson(res, 404, { success: false, message: 'Quiz run not found.' });
        }
        run.controller.abort();
        return sendJson(res, 200, { success: true, message: 'Cancellation requested.' });
      }

      // Parallel Batch Quiz Runner: Start concurrent multi-account quiz queue
      if (req.method === 'POST' && pathname === '/api/quiz/batch-run') {
        const body = await readJsonBody(req);
        const batch = batchManager.startBatch({
          items: body.items || [],
          concurrency: body.concurrency || 3,
          language: body.language || 'en',
          pacingMode: body.pacingMode === 'safe50s' ? 'safe50s' : 'fast',
          perQuestionDelayMs: body.perQuestionDelayMs ?? null,
          autoDeleteAfter: Boolean(body.autoDeleteAfter),
        });
        return sendJson(res, 200, {
          success: true,
          batchId: batch.batchId,
          summary: batchManager.getBatchPublicState(batch.batchId),
        });
      }

      // Parallel Batch Quiz Runner: Poll status
      if (req.method === 'GET' && pathname === '/api/quiz/batch-status') {
        const batchId = urlObj.searchParams.get('batchId') || '';
        const summary = batchManager.getBatchPublicState(batchId);
        if (!summary) {
          return sendJson(res, 404, { success: false, message: 'Batch run not found.' });
        }
        return sendJson(res, 200, { success: true, ...summary });
      }

      // Parallel Batch Quiz Runner: Live SSE stream
      if (req.method === 'GET' && pathname === '/api/quiz/batch-events') {
        const batchId = urlObj.searchParams.get('batchId') || '';
        const batch = batchManager.getBatch(batchId);
        if (!batch) {
          return sendJson(res, 404, { success: false, message: 'Batch run not found.' });
        }

        const sse = openSseStream(req, res);
        for (const past of batch.events) sse.send(past);
        if (batch.status !== 'running') {
          sse.end();
          return;
        }
        const listener = (ev) => {
          sse.send(ev);
          if (ev.type === 'batch_completed' || ev.type === 'batch_error') {
            batch.listeners.delete(listener);
            sse.end();
          }
        };
        batch.listeners.add(listener);
        req.on('close', () => batch.listeners.delete(listener));
        return;
      }

      // Parallel Batch Quiz Runner: Cancel active batch
      if (req.method === 'POST' && pathname === '/api/quiz/batch-cancel') {
        const body = await readJsonBody(req);
        const batch = batchManager.cancelBatch(body.batchId || '');
        if (!batch) {
          return sendJson(res, 404, { success: false, message: 'Batch run not found.' });
        }
        return sendJson(res, 200, { success: true, message: 'Batch cancellation requested.' });
      }

      // Firebase Panels: List saved panels & used numbers count
      if (req.method === 'GET' && pathname === '/api/firebase/panels') {
        const [panels, used] = await Promise.all([
          firebaseStore.loadPanels(),
          firebaseStore.loadUsedNumbers(),
        ]);
        return sendJson(res, 200, {
          success: true,
          panels,
          usedCount: used.size,
        });
      }

      // Firebase Panels: Add & scan bulk URLs or rescan existing
      if (req.method === 'POST' && pathname === '/api/firebase/panels') {
        const body = await readJsonBody(req);
        const action = String(body.action || 'scan').toLowerCase();
        const existing = await firebaseStore.loadPanels();

        if (action === 'rescan') {
          const urls = existing.map((p) => p.url).filter(Boolean);
          const scanned = await scanPanelsBulk(urls, 15);
          await firebaseStore.savePanels(scanned);
          const used = await firebaseStore.loadUsedNumbers();
          return sendJson(res, 200, {
            success: true,
            aliveCount: scanned.filter((p) => p.status === 'alive').length,
            usedCount: used.size,
            panels: scanned,
          });
        }

        const rawText = String(body.urlsText || '');
        const rawArr = Array.isArray(body.urls) ? body.urls : rawText.split(/\r?\n|,/);
        const incomingUrls = Array.from(new Set(rawArr.map(normalizeFirebaseUrl).filter(Boolean)));
        if (incomingUrls.length === 0) {
          return sendJson(res, 400, {
            success: false,
            message: 'No valid Firebase URLs provided (firebaseio.com or firebasedatabase.app).',
          });
        }

        const scanned = await scanPanelsBulk(incomingUrls, 15);
        const byUrl = new Map(existing.map((p) => [p.url, p]));
        for (const item of scanned) {
          byUrl.set(item.url, item);
        }
        const merged = Array.from(byUrl.values());
        await firebaseStore.savePanels(merged);
        return sendJson(res, 200, {
          success: true,
          scannedCount: scanned.length,
          aliveCount: scanned.filter((p) => p.status === 'alive').length,
          panels: merged,
        });
      }

      // Firebase Panels: Remove dead or specific panel
      if (req.method === 'DELETE' && pathname === '/api/firebase/panels') {
        const body = await readJsonBody(req);
        const existing = await firebaseStore.loadPanels();
        if (body.clearDead) {
          const kept = existing.filter((p) => p.status === 'alive');
          await firebaseStore.savePanels(kept);
          return sendJson(res, 200, { success: true, panels: kept });
        }
        const targetUrl = normalizeFirebaseUrl(body.url);
        const filtered = targetUrl ? existing.filter((p) => p.url !== targetUrl) : [];
        await firebaseStore.savePanels(filtered);
        return sendJson(res, 200, { success: true, panels: filtered });
      }

      // Firebase Panels: Extract devices & phones from selected panels
      if (req.method === 'POST' && pathname === '/api/firebase/devices') {
        const body = await readJsonBody(req);
        const rawUrls = Array.isArray(body.urls) ? body.urls : [body.url];
        const urls = Array.from(new Set(rawUrls.map(normalizeFirebaseUrl).filter(Boolean)));
        if (urls.length === 0) {
          return sendJson(res, 400, { success: false, message: 'No valid Firebase URLs provided.' });
        }

        const smsFallback = body.smsFallback !== false;
        const g3qSmsOnly = Boolean(body.g3qSmsOnly);
        const usedSet = await firebaseStore.loadUsedNumbers();
        const settled = await Promise.allSettled(
          urls.map((u) =>
            extractDevicesFromPanel(u, {
              concurrency: 15,
              smsFallback,
              g3qSmsOnly,
              prioritizePhones: g3qSmsOnly ? usedSet : null,
            })
          )
        );

        const seenPhones = new Set();
        const devices = [];
        const failedPanels = [];
        settled.forEach((entry, idx) => {
          if (entry.status !== 'fulfilled') {
            failedPanels.push({
              url: urls[idx],
              error: entry.reason?.message || 'Extraction failed',
            });
            return;
          }
          for (const dev of entry.value.devices) {
            if (!seenPhones.has(dev.phone)) {
              seenPhones.add(dev.phone);
              devices.push({
                ...dev,
                used: usedSet.has(dev.phone),
              });
            }
          }
        });

        if (devices.length === 0 && failedPanels.length === urls.length) {
          return sendJson(res, 502, {
            success: false,
            message: failedPanels[0]?.error || 'All selected Firebase panels failed to extract.',
            failedPanels,
          });
        }

        return sendJson(res, 200, {
          success: true,
          panelCount: urls.length,
          totalDevices: devices.length,
          unusedCount: devices.filter((d) => !d.used).length,
          onlineCount: devices.filter((d) => d.online).length,
          failedPanels,
          devices,
        });
      }

      // Firebase Auto-Engine: Status or live SSE stream
      if (req.method === 'GET' && pathname === '/api/firebase/run') {
        const runId = urlObj.searchParams.get('runId') || null;
        const wantStream = urlObj.searchParams.get('stream') === '1';
        const state = firebaseAutoEngine.getRunState(runId);

        if (wantStream && state && firebaseAutoEngine.runs.has(state.runId)) {
          const run = firebaseAutoEngine.runs.get(state.runId);
          const sse = openSseStream(req, res);
          sse.send({ type: 'init', state: firebaseAutoEngine.getRunState(state.runId) });
          if (run.status !== 'running') {
            sse.end();
            return;
          }
          const listener = (ev) => {
            sse.send(ev);
            if (ev.type === 'done') {
              run.listeners.delete(listener);
              sse.end();
            }
          };
          run.listeners.add(listener);
          req.on('close', () => run.listeners.delete(listener));
          return;
        }

        const used = await firebaseStore.loadUsedNumbers();
        return sendJson(res, 200, {
          success: true,
          run: state,
          usedCount: used.size,
        });
      }

      // Firebase Auto-Engine: Start / Stop / Clear Used
      if (req.method === 'POST' && pathname === '/api/firebase/run') {
        const body = await readJsonBody(req);
        const action = String(body.action || 'start').toLowerCase();

        if (action === 'stop') {
          const stopped = firebaseAutoEngine.stopRun(body.runId || null);
          return sendJson(res, 200, {
            success: true,
            stopped,
            run: firebaseAutoEngine.getRunState(body.runId || null),
          });
        }

        if (action === 'clear_used') {
          await firebaseStore.clearUsed();
          return sendJson(res, 200, { success: true, usedCount: 0 });
        }

        const run = firebaseAutoEngine.startRun({
          devices: Array.isArray(body.devices) ? body.devices : [],
          concurrency: body.concurrency,
          targetSuccess: body.targetSuccess,
          otpTimeoutSec: body.otpTimeoutSec,
          signupRole: body.signupRole || 'citizen',
          quizMode: body.quizMode || 'fast',
          language: body.language || 'en',
          autoDeleteAfter: Boolean(body.autoDeleteAfter),
          cyclesPerNumber: body.cyclesPerNumber,
          ignoreUsed: Boolean(body.ignoreUsed),
          saveSession: Boolean(body.saveSession),
          saveExistingDirectly: Boolean(body.saveExistingDirectly),
        });
        return sendJson(res, 200, { success: true, run });
      }

      // Interactive Quiz: Start / Resume
      if (req.method === 'POST' && pathname === '/api/quiz/interactive/start') {
        const body = await readJsonBody(req);
        const auth = await resolveAuthTokenAndMeta(body);
        if (!auth.token) {
          return sendJson(res, 400, { success: false, message: 'Authorization token is required.' });
        }

        const sessionState = await initOrResumeSession({
          client: g3qClient,
          storage,
          token: auth.token,
          user: auth.user,
          mobile: auth.mobile,
          language: body.language || 'en',
        });

        if (sessionState.alreadyPlayed) {
          const usage = await getUsageSafe(auth.mobile || auth.user?.mobile || '');
          return sendJson(res, 200, {
            success: true,
            alreadyPlayed: true,
            message: sessionState.message,
            session: sessionState.session,
            usage,
          });
        }

        let currentQuestion = null;
        if (sessionState.pendingQueue.length > 0) {
          currentQuestion = sessionState.pendingQueue.shift();
        } else {
          const nextRes = await g3qClient.nextQuestion(auth.token, sessionState.sessionId, {
            deviceProfile: sessionState.deviceProfile,
            stickyProxyId: sessionState.stickyProxyId,
          });
          if (nextRes?.finished) {
            const finalRes = await finalizeAndSubmitSession({
              client: g3qClient,
              storage,
              sessionState,
              token: auth.token,
              finishedHint: nextRes.finished,
            });
            return sendJson(res, 200, {
              success: true,
              done: true,
              sessionRecord: finalRes.sessionRecord,
              jsonPath: finalRes.filePaths.jsonPath,
              txtPath: finalRes.filePaths.txtPath,
              bankPath: storage.bankPath,
              usage: finalRes.usage || null,
            });
          }
          currentQuestion = nextRes?.question || null;
        }

        if (currentQuestion) {
          await persistQuestionEverywhere(
            storage,
            {
              sessionRecord: sessionState.sessionRecord,
              filePaths: sessionState.filePaths,
              mobile: sessionState.mobile,
              language: sessionState.language,
              week: sessionState.week,
            },
            currentQuestion,
            { stage: 'asked', logAsked: false }
          );
        }

        const interactiveId = crypto.randomUUID();
        interactiveSessions.set(interactiveId, {
          token: auth.token,
          sessionState,
          currentQuestion,
          questionShownAt: Date.now(),
        });

        const bank = await storage.getBank();
        const suggestion = currentQuestion
          ? chooseAnswerForQuestion(currentQuestion, bank.questions, sessionState.language)
          : null;

        return sendJson(res, 200, {
          success: true,
          alreadyPlayed: false,
          done: !currentQuestion,
          interactiveId,
          sessionId: sessionState.sessionId,
          quizTitle: sessionState.sessionRecord.quizTitle,
          week: sessionState.week,
          language: sessionState.language,
          questionCount: sessionState.questionCount,
          capturedQuestions: sessionState.sessionRecord.questions,
          currentQuestion,
          suggestedAnswer: suggestion?.source === 'saved_bank' ? suggestion.answer : null,
          jsonPath: sessionState.filePaths.jsonPath,
          txtPath: sessionState.filePaths.txtPath,
          bankPath: storage.bankPath,
        });
      }

      // Interactive Quiz: Submit answer to current question & advance
      if (req.method === 'POST' && pathname === '/api/quiz/interactive/answer') {
        const body = await readJsonBody(req);
        const ctx = interactiveSessions.get(body.interactiveId || '');
        if (!ctx) {
          return sendJson(res, 404, { success: false, message: 'Interactive session not found or expired.' });
        }

        const { token, sessionState } = ctx;
        const question = ctx.currentQuestion;
        if (!question || String(question.id) !== String(body.questionId)) {
          return sendJson(res, 400, { success: false, message: 'Question mismatch or no active question.' });
        }

        const elapsedMs = Math.max(400, Number(body.timeSpentMs) || Date.now() - ctx.questionShownAt);
        const stepResult = await submitQuestionAnswer({
          client: g3qClient,
          storage,
          sessionState,
          token,
          question,
          selectedAnswer: body.selectedAnswer,
          timeSpentMs: elapsedMs,
          answerSource: 'manual',
        });

        let nextQ = null;
        let finishedHint = stepResult.finished || null;

        if (!finishedHint && sessionState.sessionRecord.questions.length < sessionState.questionCount) {
          if (sessionState.pendingQueue.length > 0) {
            nextQ = sessionState.pendingQueue.shift();
          } else {
            const nextRes = await g3qClient.nextQuestion(token, sessionState.sessionId, {
              deviceProfile: sessionState.deviceProfile,
              stickyProxyId: sessionState.stickyProxyId,
            });
            if (nextRes?.finished) {
              finishedHint = nextRes.finished;
            } else if (!nextRes?.done && nextRes?.question) {
              nextQ = nextRes.question;
            }
          }
        }

        if (nextQ) {
          await persistQuestionEverywhere(
            storage,
            {
              sessionRecord: sessionState.sessionRecord,
              filePaths: sessionState.filePaths,
              mobile: sessionState.mobile,
              language: sessionState.language,
              week: sessionState.week,
            },
            nextQ,
            { stage: 'asked', logAsked: false }
          );
          ctx.currentQuestion = nextQ;
          ctx.questionShownAt = Date.now();

          const bank = await storage.getBank();
          const suggestion = chooseAnswerForQuestion(nextQ, bank.questions, sessionState.language);

          return sendJson(res, 200, {
            success: true,
            done: false,
            savedEntry: stepResult.savedEntry,
            totalUniqueQuestions: stepResult.totalUniqueQuestions,
            nextQuestion: nextQ,
            suggestedAnswer: suggestion?.source === 'saved_bank' ? suggestion.answer : null,
            capturedQuestions: sessionState.sessionRecord.questions,
            jsonPath: sessionState.filePaths.jsonPath,
            txtPath: sessionState.filePaths.txtPath,
            bankPath: storage.bankPath,
          });
        }

        const finalRes = await finalizeAndSubmitSession({
          client: g3qClient,
          storage,
          sessionState,
          token,
          finishedHint,
          pacingMode: body.pacingMode === 'safe50s' ? 'safe50s' : 'fast',
        });
        interactiveSessions.delete(body.interactiveId);
        const bankAfter = await storage.getBank();

        return sendJson(res, 200, {
          success: true,
          done: true,
          savedEntry: stepResult.savedEntry,
          totalUniqueQuestions: bankAfter.totalUniqueQuestions,
          sessionRecord: finalRes.sessionRecord,
          capturedQuestions: finalRes.sessionRecord.questions,
          jsonPath: finalRes.filePaths.jsonPath,
          txtPath: finalRes.filePaths.txtPath,
          bankPath: storage.bankPath,
          usage: finalRes.usage || null,
        });
      }

      // Interactive Quiz: Auto-finish remaining questions
      if (req.method === 'POST' && pathname === '/api/quiz/interactive/auto-finish') {
        const body = await readJsonBody(req);
        const ctx = interactiveSessions.get(body.interactiveId || '');
        if (!ctx) {
          return sendJson(res, 404, { success: false, message: 'Interactive session not found.' });
        }
        interactiveSessions.delete(body.interactiveId);
        if (ctx.currentQuestion) {
          ctx.sessionState.pendingQueue.unshift(ctx.currentQuestion);
        }
        const run = startBackgroundAutoRun({
          token: ctx.token,
          user: ctx.sessionState.user,
          mobile: ctx.sessionState.rawMobile || ctx.sessionState.mobile,
          language: ctx.sessionState.language,
          pacingMode: body.pacingMode === 'safe50s' ? 'safe50s' : 'fast',
          existingSessionState: ctx.sessionState,
          autoDeleteAfter: Boolean(body.autoDeleteAfter),
        });
        return sendJson(res, 200, { success: true, runId: run.runId });
      }

      // Saved Questions Bank Browser
      if (req.method === 'GET' && pathname === '/api/questions') {
        const bank = await storage.getBank();
        const search = (urlObj.searchParams.get('search') || '').trim().toLowerCase();
        const typeFilter = (urlObj.searchParams.get('type') || 'all').trim().toLowerCase();
        const langFilter = (urlObj.searchParams.get('language') || 'all').trim().toLowerCase();

        let list = Object.values(bank.questions).sort((a, b) =>
          String(b.lastAskedAt || '').localeCompare(String(a.lastAskedAt || ''))
        );

        if (search) {
          list = list.filter(
            (q) =>
              String(q.question || '').toLowerCase().includes(search) ||
              String(q.answerText || '').toLowerCase().includes(search) ||
              String(q.department || '').toLowerCase().includes(search) ||
              String(q.id || '').toLowerCase().includes(search)
          );
        }
        if (typeFilter !== 'all') {
          list = list.filter((q) => String(q.type || '').toLowerCase() === typeFilter);
        }
        if (langFilter !== 'all') {
          list = list.filter((q) => String(q.language || '').toLowerCase() === langFilter);
        }

        return sendJson(res, 200, {
          success: true,
          updatedAt: bank.updatedAt,
          totalUniqueQuestions: bank.totalUniqueQuestions,
          filteredCount: list.length,
          bankPath: storage.bankPath,
          jsonlPath: storage.jsonlPath,
          sessionsDir: storage.sessionsDir,
          questions: list,
        });
      }

      // Saved Quiz Sessions List
      if (req.method === 'GET' && pathname === '/api/sessions') {
        const sessions = await storage.listSessions();
        return sendJson(res, 200, { success: true, sessionsDir: storage.sessionsDir, sessions });
      }

      // Read / Download a specific Session file
      if (req.method === 'GET' && pathname === '/api/sessions/file') {
        const fileName = path.basename(urlObj.searchParams.get('name') || '');
        const format = urlObj.searchParams.get('format') === 'txt' ? 'txt' : 'json';
        const download = urlObj.searchParams.get('download') === '1';
        if (!fileName || !fileName.endsWith('.json')) {
          return sendJson(res, 400, { success: false, message: 'Valid session .json file name is required.' });
        }
        const sessionData = await storage.readSessionFile(fileName);
        if (!sessionData) {
          return sendJson(res, 404, { success: false, message: 'Session file not found.' });
        }

        if (format === 'txt') {
          const txtFile = fileName.replace(/\.json$/, '.txt');
          const txtPath = path.join(storage.sessionsDir, txtFile);
          const content = fs.existsSync(txtPath)
            ? await fsp.readFile(txtPath, 'utf8')
            : storage.buildSessionTxt(sessionData);
          const headers = { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' };
          if (download) headers['Content-Disposition'] = `attachment; filename="${txtFile}"`;
          res.writeHead(200, headers);
          res.end(content);
          return;
        }

        const headers = { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
        if (download) headers['Content-Disposition'] = `attachment; filename="${fileName}"`;
        res.writeHead(200, headers);
        res.end(JSON.stringify(sessionData, null, 2));
        return;
      }

      // Export entire Questions Bank
      if (req.method === 'GET' && pathname === '/api/export') {
        const format = (urlObj.searchParams.get('format') || 'json').toLowerCase();
        if (format === 'csv') {
          const csv = await storage.exportAllQuestionsCsv();
          res.writeHead(200, {
            ...SECURITY_HEADERS,
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="questions_bank.csv"',
            'Cache-Control': 'no-store',
          });
          res.end(csv);
          return;
        }
        if (format === 'txt') {
          const txt = await storage.exportAllQuestionsTxt();
          res.writeHead(200, {
            ...SECURITY_HEADERS,
            'Content-Type': 'text/plain; charset=utf-8',
            'Content-Disposition': 'attachment; filename="questions_bank.txt"',
            'Cache-Control': 'no-store',
          });
          res.end(txt);
          return;
        }
        const bank = await storage.getBank();
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="questions_bank.json"',
          'Cache-Control': 'no-store',
        });
        res.end(JSON.stringify(bank, null, 2));
        return;
      }

      return sendJson(res, 404, { success: false, message: 'API route not found.' });
    } catch (err) {
      return sendJson(res, err.status || 500, {
        success: false,
        message: err.message || 'Internal server error.',
        resendSeconds: Number(err.data?.resendSeconds) || 0,
      });
    }
  }

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      if (!res.headersSent) {
        sendJson(res, 500, { success: false, message: err.message || 'Server error' });
      }
    });
  });

  return {
    server,
    storage,
    g3qClient,
    proxyManager,
    smsWebhook,
    shutdown: () => {
      try {
        firebaseAutoEngine.stopRun();
      } catch {}
      for (const run of activeRuns.values()) {
        if (run.status === 'running') {
          try {
            run.controller.abort();
          } catch {}
        }
      }
    },
  };
}

if (require.main === module) {
  const PORT = Number(process.env.PORT) || 4500;
  const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER);
  const HOST = process.env.HOST || (isProd ? '0.0.0.0' : '127.0.0.1');
  const { server, storage, shutdown } = createApp();
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  let shuttingDown = false;
  const handleSignal = (sig) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\nReceived ${sig} — shutting down gracefully...`);
    shutdown();
    const forceTimer = setTimeout(() => process.exit(0), 10000);
    if (typeof forceTimer.unref === 'function') forceTimer.unref();
    server.close(() => {
      clearTimeout(forceTimer);
      process.exit(0);
    });
  };
  process.on('SIGTERM', () => handleSignal('SIGTERM'));
  process.on('SIGINT', () => handleSignal('SIGINT'));
  process.on('unhandledRejection', (err) => {
    console.error('[unhandledRejection]', err?.message || err);
  });

  server.listen(PORT, HOST, () => {
    const authMode = String(process.env.APP_PASSWORD || '').trim() ? 'Basic Auth ON' : 'OFF (set APP_PASSWORD for public hosting!)';
    console.log('');
    console.log('==============================================================');
    console.log('  QUESTION MAKER (Standalone G3Q Auth + Quiz Question Saver)');
    console.log('==============================================================');
    console.log(`  Web UI:      http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
    console.log(`  Healthz:     http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}/api/healthz`);
    console.log(`  Data Folder: ${storage.dataDir}`);
    console.log(`  Bank File:   ${storage.bankPath}`);
    console.log(`  Auth Gate:   ${authMode}`);
    console.log('==============================================================');
    console.log('');
  });
}

module.exports = {
  createApp,
};
