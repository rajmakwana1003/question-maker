'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const os = require('node:os');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { parseProxyLine, parseProxyList, ProxyManager, sendRequestThroughProxy } = require('../lib/proxyManager');
const { createStorage } = require('../lib/storage');
const { G3QClient } = require('../lib/g3qClient');
const { createApp } = require('../server');

function startLocalHttpProxy({ username, password, onHit }) {
  const server = http.createServer((req, res) => {
    const auth = req.headers['proxy-authorization'] || '';
    const expected = 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64');
    if (auth !== expected) {
      res.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="proxy"' });
      return res.end('Proxy auth required');
    }
    if (onHit) onHit('http', req.url);

    const target = new URL(req.url);
    const fwdHeaders = { ...req.headers };
    delete fwdHeaders['proxy-authorization'];
    delete fwdHeaders['proxy-connection'];

    const upstream = http.request(
      {
        hostname: target.hostname,
        port: target.port || 80,
        path: target.pathname + target.search,
        method: req.method,
        headers: fwdHeaders,
      },
      (upRes) => {
        res.writeHead(upRes.statusCode, upRes.headers);
        upRes.pipe(res);
      }
    );
    upstream.on('error', (e) => {
      res.writeHead(502);
      res.end(e.message);
    });
    req.pipe(upstream);
  });

  const sockets = new Set();
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });

  server.on('connect', (req, clientSocket, head) => {
    sockets.add(clientSocket);
    clientSocket.on('close', () => sockets.delete(clientSocket));
    const auth = req.headers['proxy-authorization'] || '';
    const expected = 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64');
    if (auth !== expected) {
      clientSocket.write('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');
      clientSocket.destroy();
      return;
    }
    if (onHit) onHit('connect', req.url);
    const [host, portStr] = req.url.split(':');
    const serverSocket = net.connect(Number(portStr), host, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head && head.length) serverSocket.write(head);
      serverSocket.pipe(clientSocket);
      clientSocket.pipe(serverSocket);
    });
    serverSocket.on('error', () => clientSocket.destroy());
    clientSocket.on('error', () => serverSocket.destroy());
  });

  server._forceClose = () => {
    for (const s of sockets) s.destroy();
  };
  return server;
}

function startLocalSocks5Proxy({ username, password, onHit }) {
  const sockets = new Set();
  const server = net.createServer((sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
    let state = 'greeting';
    let buf = Buffer.alloc(0);
    let remote = null;

    sock.on('data', (chunk) => {
      if (state === 'relay' && remote) {
        remote.write(chunk);
        return;
      }
      buf = Buffer.concat([buf, chunk]);

      if (state === 'greeting') {
        if (buf.length < 2) return;
        const nMethods = buf[1];
        if (buf.length < 2 + nMethods) return;
        buf = buf.subarray(2 + nMethods);
        sock.write(Buffer.from([0x05, 0x02])); // Require username/password auth
        state = 'auth';
      }

      if (state === 'auth') {
        if (buf.length < 2) return;
        const uLen = buf[1];
        if (buf.length < 3 + uLen) return;
        const u = buf.subarray(2, 2 + uLen).toString('utf8');
        const pLen = buf[2 + uLen];
        if (buf.length < 3 + uLen + pLen) return;
        const p = buf.subarray(3 + uLen, 3 + uLen + pLen).toString('utf8');
        buf = buf.subarray(3 + uLen + pLen);
        if (u !== username || p !== password) {
          sock.write(Buffer.from([0x01, 0x01]));
          sock.destroy();
          return;
        }
        sock.write(Buffer.from([0x01, 0x00]));
        state = 'connect';
      }

      if (state === 'connect') {
        if (buf.length < 5) return;
        const atyp = buf[3];
        let host = '';
        let portOffset = 4;
        if (atyp === 0x03) {
          const dLen = buf[4];
          if (buf.length < 7 + dLen) return;
          host = buf.subarray(5, 5 + dLen).toString('utf8');
          portOffset = 5 + dLen;
        } else if (atyp === 0x01) {
          if (buf.length < 10) return;
          host = `${buf[4]}.${buf[5]}.${buf[6]}.${buf[7]}`;
          portOffset = 8;
        } else {
          sock.destroy();
          return;
        }
        const port = buf.readUInt16BE(portOffset);
        const rest = buf.subarray(portOffset + 2);
        buf = Buffer.alloc(0);

        if (onHit) onHit('socks5', `${host}:${port}`);
        remote = net.connect(port, host, () => {
          sock.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
          state = 'relay';
          if (rest.length > 0) remote.write(rest);
          remote.pipe(sock);
        });
        remote.on('error', () => sock.destroy());
      }
    });
    sock.on('error', () => {
      if (remote) remote.destroy();
    });
  });
  server._forceClose = () => {
    for (const s of sockets) s.destroy();
  };
  return server;
}

test('Proxy parsing handles all formats and masks credentials', () => {
  const p1 = parseProxyLine('12.34.56.78:8080:myuser:my:pass:with:colons');
  assert.equal(p1.protocol, 'http');
  assert.equal(p1.host, '12.34.56.78');
  assert.equal(p1.port, 8080);
  assert.equal(p1.username, 'myuser');
  assert.equal(p1.password, 'my:pass:with:colons');
  assert.equal(p1.maskedUrl, 'http://***:***@12.34.56.78:8080');

  const p2 = parseProxyLine('socks5://u1:p1@9.8.7.6:1080');
  assert.equal(p2.protocol, 'socks5');
  assert.equal(p2.host, '9.8.7.6');
  assert.equal(p2.port, 1080);
  assert.equal(p2.maskedUrl, 'socks5://***:***@9.8.7.6:1080');

  const list = parseProxyList(`
    # comment
    1.1.1.1:8080
    http://user:pass@2.2.2.2:3128
    socks5://3.3.3.3:1080
    bad_line_without_port
  `);
  assert.equal(list.proxies.length, 3);
  assert.deepEqual(list.invalidLines, ['bad_line_without_port']);
});

test('Rotating HTTP & SOCKS5 proxies, strict IP blocking, fresh fingerprints, encrypted vault, and PII scrubbing', async () => {
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'qm-sec-'));
  const proxyHits = [];
  const targetHits = [];

  // Mock target G3Q server
  const targetServer = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
    targetHits.push({ path: req.url, headers: req.headers, body });

    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.url === '/api/landing/summary') {
      return res.end(JSON.stringify({ success: true }));
    }
    if (req.url === '/api/auth/otp/request') {
      return res.end(
        JSON.stringify({
          success: true,
          otp_token: `tok_${Date.now()}`,
          maskedMobile: '••••••9999',
          case: 'login',
        })
      );
    }
    if (req.url === '/api/auth/otp/verify') {
      return res.end(
        JSON.stringify({
          success: true,
          token: 'jwt_secret_abc',
          user: { id: 'u99', name: 'Secret Name', role: 'citizen', mobile: '••••••9999' },
        })
      );
    }
    if (req.url === '/api/auth/device/enroll') {
      return res.end(JSON.stringify({ success: true, enrolled: true }));
    }
    if (req.url === '/api/sessions') {
      return res.end(
        JSON.stringify({
          success: true,
          sessionId: 'sess_priv_1',
          questionCount: 1,
          startedAt: Date.now(),
          week: 7,
          quizTitle: 'G3Q Quiz - Week 7',
        })
      );
    }
    if (req.url === '/api/sessions/sess_priv_1/open') {
      return res.end(JSON.stringify({ success: true, sessionId: 'sess_priv_1' }));
    }
    if (req.url === '/api/sessions/sess_priv_1') {
      return res.end(JSON.stringify({ success: true, sessionId: 'sess_priv_1', status: 'in_progress', questions: [], progress: { answers: {}, timings: {} } }));
    }
    if (req.url === '/api/sessions/sess_priv_1/next') {
      return res.end(
        JSON.stringify({
          success: true,
          done: false,
          question: {
            id: '555',
            order: 1,
            type: 'true_false',
            question: 'Privacy test question?',
            options: { a: 'True', b: 'False' },
          },
        })
      );
    }
    if (req.url === '/api/sessions/sess_priv_1/questions/555/progress') {
      return res.end(
        JSON.stringify({
          success: true,
          saved: true,
          correct: true,
          selectedAnswer: ['a'],
          question: {
            id: '555',
            order: 1,
            type: 'true_false',
            question: 'Privacy test question?',
            options: { a: 'True', b: 'False' },
            answer: { mode: 'single', value: 'a' },
            explanation: 'Privacy verified.',
          },
        })
      );
    }
    if (req.url === '/api/sessions/sess_priv_1/submit') {
      return res.end(JSON.stringify({ success: true, status: 'submitted', correctCount: 1, questionCount: 1, percentage: 100, certificateId: 'CERTPRIV' }));
    }
    res.end(JSON.stringify({ success: true }));
  });

  const httpProxy = startLocalHttpProxy({
    username: 'huser',
    password: 'hpass_secret',
    onHit: (kind, u) => proxyHits.push({ proxy: 'http', kind, u }),
  });
  const socksProxy = startLocalSocks5Proxy({
    username: 'suser',
    password: 'spass_secret',
    onHit: (kind, u) => proxyHits.push({ proxy: 'socks5', kind, u }),
  });

  await Promise.all([
    new Promise((r) => targetServer.listen(0, '127.0.0.1', r)),
    new Promise((r) => httpProxy.listen(0, '127.0.0.1', r)),
    new Promise((r) => socksProxy.listen(0, '127.0.0.1', r)),
  ]);

  const targetBase = `http://127.0.0.1:${targetServer.address().port}/api`;
  const httpProxyLine = `http://huser:hpass_secret@127.0.0.1:${httpProxy.address().port}`;
  const socksProxyLine = `socks5://suser:spass_secret@127.0.0.1:${socksProxy.address().port}`;

  let appServer;
  try {
    let proxyManagerRef = null;
    const storage = createStorage(tempDir, {
      isEphemeralFn: () => Boolean(proxyManagerRef?.settings?.ephemeralAccountMode ?? true),
    });
    proxyManagerRef = new ProxyManager({
      dataDir: tempDir,
      vault: storage.vault,
      atomicWriteFile: storage.atomicWriteFile,
      testUrl: `${targetBase}/landing/summary`,
    });
    const g3qClient = new G3QClient({
      apiBaseUrl: targetBase,
      quizBaseUrl: targetBase,
      proxyManager: proxyManagerRef,
    });
    const app = createApp({ dataDir: tempDir, storage, g3qClient, proxyManager: proxyManagerRef });
    appServer = app.server;
    await new Promise((r) => appServer.listen(0, '127.0.0.1', r));
    const appUrl = `http://127.0.0.1:${appServer.address().port}`;

    // 1. Strict Proxy-Only blocks direct connection when 0 proxies exist
    await fetch(`${appUrl}/api/privacy/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ strictProxyOnly: true, ephemeralAccountMode: true, rotationMode: 'every_request' }),
    });
    const blockedOtp = await fetch(`${appUrl}/api/auth/otp/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobile: '9123459999' }),
    });
    assert.equal(blockedOtp.status, 503);
    assert.equal(targetHits.length, 0);

    // 2. Save HTTP + SOCKS5 proxies; verify vault encrypts passwords on disk and API masks them
    const saveProxRes = await fetch(`${appUrl}/api/proxies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawText: `${httpProxyLine}\n${socksProxyLine}`, mode: 'replace' }),
    });
    const saveProxJson = await saveProxRes.json();
    assert.equal(saveProxJson.total, 2);
    assert.equal(saveProxJson.proxies[0].maskedUrl.includes('hpass_secret'), false);
    assert.equal(saveProxJson.proxies[1].maskedUrl.includes('spass_secret'), false);

    const encDisk = fs.readFileSync(path.join(tempDir, 'proxies.enc.json'), 'utf8');
    assert.equal(encDisk.includes('hpass_secret'), false);
    assert.equal(encDisk.includes('spass_secret'), false);

    // 3. Test proxies via API -> both HTTP & SOCKS5 succeed
    const testRes = await fetch(`${appUrl}/api/proxies/test`, { method: 'POST', body: '{}' });
    const testJson = await testRes.json();
    assert.equal(testJson.results.length, 2);
    assert.ok(testJson.results.every((r) => r.lastStatus === 'alive'));

    // 4. Send two OTP requests -> verify brand-new fingerprint every time AND alternating proxies!
    const otp1 = await fetch(`${appUrl}/api/auth/otp/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobile: '9123459999', fingerprint: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }),
    }).then((r) => r.json());
    const otp2 = await fetch(`${appUrl}/api/auth/otp/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobile: '9123459999', fingerprint: otp1.device.fingerprint }),
    }).then((r) => r.json());

    assert.notEqual(otp1.device.fingerprint, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    assert.notEqual(otp1.device.fingerprint, otp2.device.fingerprint);
    assert.equal(otp1.mobile, '••••••9999');

    // Verify neither real hostname nor real OS username ever appeared in target requests
    const hostLower = os.hostname().toLowerCase();
    const userLower = os.userInfo().username.toLowerCase();
    const targetPayloadDump = JSON.stringify(targetHits).toLowerCase();
    if (hostLower.length >= 4) assert.equal(targetPayloadDump.includes(hostLower), false);
    if (userLower.length >= 4) assert.equal(targetPayloadDump.includes(userLower), false);

    // 5. Verify OTP & run quiz -> verify every request went through proxies (both http & socks5 hit)
    const ver = await fetch(`${appUrl}/api/auth/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ otpToken: otp2.otpToken, otp: '1234', device: otp2.device, mobile: '9123459999' }),
    }).then((r) => r.json());
    assert.ok(ver.token);

    // Ephemeral Mode ON -> no accounts file written to disk & /api/accounts stays empty
    assert.equal(fs.existsSync(path.join(tempDir, 'accounts.enc.json')), false);
    const accList = await fetch(`${appUrl}/api/accounts`).then((r) => r.json());
    assert.equal(accList.accounts.length, 0);

    const runRes = await fetch(`${appUrl}/api/quiz/auto-run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: ver.token, user: ver.user, mobile: '9123459999', perQuestionDelayMs: 5 }),
    }).then((r) => r.json());

    let runStatus = null;
    for (let i = 0; i < 40; i++) {
      runStatus = await fetch(`${appUrl}/api/quiz/run-status?runId=${runRes.runId}`).then((r) => r.json());
      if (runStatus.status !== 'running') break;
      await new Promise((r) => setTimeout(r, 40));
    }
    assert.equal(runStatus.status, 'completed');
    assert.ok(proxyHits.some((h) => h.proxy === 'http'));
    assert.ok(proxyHits.some((h) => h.proxy === 'socks5'));

    // 6. Verify ZERO personal info in saved session JSON, TXT, and JSONL files!
    const sessJsonRaw = fs.readFileSync(runStatus.jsonPath, 'utf8');
    const sessTxtRaw = fs.readFileSync(runStatus.txtPath, 'utf8');
    const jsonlRaw = fs.readFileSync(storage.jsonlPath, 'utf8');
    for (const content of [sessJsonRaw, sessTxtRaw, jsonlRaw]) {
      assert.equal(content.includes('9123459999'), false, 'Full mobile must not be stored in question/session files');
      assert.equal(content.includes('Secret Name'), false, 'Personal name must not be stored in question/session files');
      assert.equal(content.includes('jwt_secret_abc'), false, 'Token must not be stored in question/session files');
    }
    assert.equal(path.basename(runStatus.jsonPath).includes('9123459999'), false);

    // 7. Verify security headers on static & API routes
    const healthRes = await fetch(`${appUrl}/api/health`);
    assert.equal(healthRes.headers.get('x-frame-options'), 'DENY');
    assert.equal(healthRes.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');

    // 8. When all proxies are dead, direct IP fallback is blocked
    await fetch(`${appUrl}/api/proxies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawText: 'http://127.0.0.1:1', mode: 'replace' }),
    });
    const deadOtp = await fetch(`${appUrl}/api/auth/otp/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobile: '9123459999' }),
    });
    assert.equal(deadOtp.status, 502);

    // 9. Verify real HTTPS target over HTTP CONNECT and SOCKS5 tunnels (when OpenSSL binary exists)
    const opensslBin = 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe';
    if (fs.existsSync(opensslBin)) {
      const keyPath = path.join(tempDir, 'srv.key');
      const certPath = path.join(tempDir, 'srv.crt');
      execFileSync(opensslBin, [
        'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
        '-keyout', keyPath, '-out', certPath,
        '-days', '1', '-subj', '/CN=localhost',
        '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
      ], { stdio: 'ignore' });
      const key = fs.readFileSync(keyPath);
      const cert = fs.readFileSync(certPath);

      const httpsTarget = https.createServer({ key, cert }, (req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ httpsOk: true, path: req.url }));
      });
      await new Promise((r) => httpsTarget.listen(0, '127.0.0.1', r));
      const httpsUrl = `https://127.0.0.1:${httpsTarget.address().port}/api/landing/summary`;
      try {
        const parsedHttp = parseProxyLine(httpProxyLine);
        const rConnect = await sendRequestThroughProxy(
          httpsUrl,
          { method: 'GET', tlsOptions: { ca: cert } },
          parsedHttp,
          5000
        );
        assert.equal(rConnect.status, 200);
        const j1 = await rConnect.json();
        assert.equal(j1.httpsOk, true);

        const parsedSocks = parseProxyLine(socksProxyLine);
        const rSocks = await sendRequestThroughProxy(
          httpsUrl,
          { method: 'GET', tlsOptions: { ca: cert } },
          parsedSocks,
          5000
        );
        assert.equal(rSocks.status, 200);
        const j2 = await rSocks.json();
        assert.equal(j2.httpsOk, true);
      } finally {
        httpsTarget.closeAllConnections?.();
        await new Promise((r) => httpsTarget.close(r));
      }
    }
  } finally {
    if (appServer) {
      appServer.closeAllConnections?.();
      await new Promise((r) => appServer.close(r));
    }
    targetServer.closeAllConnections?.();
    await new Promise((r) => targetServer.close(r));
    httpProxy._forceClose?.();
    httpProxy.closeAllConnections?.();
    await new Promise((r) => httpProxy.close(r));
    socksProxy._forceClose?.();
    await new Promise((r) => socksProxy.close(r));
    await fsp.rm(tempDir, { recursive: true, force: true });
  }
});
