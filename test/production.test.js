'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { createApp } = require('../server');
const { createVault } = require('../lib/vault');

test('Production readiness: healthz, Basic Auth gate, env-key vault, HTTPS webhook URL, HSTS, SSE headers, and deploy files', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'qm-prod-'));

  // 1. Deployment files exist and .gitignore protects secrets/runtime data
  const rootDir = path.join(__dirname, '..');
  for (const file of ['render.yaml', 'Dockerfile', '.dockerignore', '.gitignore', '.env.example']) {
    assert.ok(fs.existsSync(path.join(rootDir, file)), `Missing ${file}`);
  }
  const gitignore = fs.readFileSync(path.join(rootDir, '.gitignore'), 'utf8');
  assert.ok(gitignore.includes('data/'));
  assert.ok(gitignore.includes('.env'));
  assert.ok(gitignore.includes('.qm.key'));
  const renderYaml = fs.readFileSync(path.join(rootDir, 'render.yaml'), 'utf8');
  assert.ok(renderYaml.includes('healthCheckPath: /api/healthz'));
  assert.ok(renderYaml.includes('QM_VAULT_KEY'));
  assert.ok(renderYaml.includes('APP_PASSWORD'));

  // 2. Vault encryption works via explicit key without writing .qm.key to disk
  const hexKey = '0123456789abcdef'.repeat(4);
  const envVault = createVault(tmpDir, { encryptionKey: hexKey });
  const encFile = path.join(tmpDir, 'test.enc.json');
  await envVault.writeEncryptedJson(encFile, { secret: 'top-secret' });
  assert.equal(fs.existsSync(path.join(tmpDir, '.qm.key')), false, 'Must not write .qm.key when explicit/env key is set');
  const decHex = await envVault.readEncryptedJson(encFile, null);
  assert.deepEqual(decHex, { secret: 'top-secret' });

  const passVault = createVault(tmpDir, { encryptionKey: 'a-random-render-generated-passphrase' });
  const passFile = path.join(tmpDir, 'pass.enc.json');
  await passVault.writeEncryptedJson(passFile, { ok: true });
  const decPass = await passVault.readEncryptedJson(passFile, null);
  assert.deepEqual(decPass, { ok: true });

  // 3. Server with APP_PASSWORD enabled
  const { server, shutdown } = createApp({
    dataDir: tmpDir,
    appUsername: 'boss',
    appPassword: 'super-strong-password',
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const appBase = `http://127.0.0.1:${port}`;
  const goodAuth = `Basic ${Buffer.from('boss:super-strong-password').toString('base64')}`;
  const badAuth = `Basic ${Buffer.from('boss:wrong').toString('base64')}`;

  try {
    // /api/healthz is always open & returns fast ok payload
    const hz = await fetch(`${appBase}/api/healthz`);
    assert.equal(hz.status, 200);
    assert.equal(hz.headers.get('strict-transport-security'), null, 'No HSTS on plain HTTP');
    const hzBody = await hz.json();
    assert.equal(hzBody.ok, true);
    assert.equal(typeof hzBody.uptimeSec, 'number');

    // HSTS enabled when behind HTTPS reverse proxy
    const hzHttps = await fetch(`${appBase}/api/healthz`, {
      headers: { 'x-forwarded-proto': 'https' },
    });
    assert.equal(hzHttps.status, 200);
    assert.ok(String(hzHttps.headers.get('strict-transport-security') || '').includes('max-age='));

    // UI and protected API require Basic Auth
    const unauthApi = await fetch(`${appBase}/api/health`);
    assert.equal(unauthApi.status, 401);
    assert.ok(String(unauthApi.headers.get('www-authenticate') || '').startsWith('Basic'));

    const badApi = await fetch(`${appBase}/api/health`, { headers: { Authorization: badAuth } });
    assert.equal(badApi.status, 401);

    const authHealth = await fetch(`${appBase}/api/health`, { headers: { Authorization: goodAuth } });
    assert.equal(authHealth.status, 200);

    // Webhook config respects x-forwarded-proto & x-forwarded-host for Render URLs
    const whCfg = await fetch(`${appBase}/api/sms-webhook/config`, {
      headers: {
        Authorization: goodAuth,
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'qm-prod.onrender.com',
      },
    }).then((r) => r.json());
    assert.equal(whCfg.webhookUrl, 'https://qm-prod.onrender.com/api/sms-webhook/push');

    // Webhook push endpoint is exempt from Basic Auth (uses x-qm-webhook-secret instead)
    const whPush = await fetch(`${appBase}/api/sms-webhook/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-qm-webhook-secret': whCfg.secret,
      },
      body: JSON.stringify({ message: 'Your G3Q OTP is 4321' }),
    });
    assert.equal(whPush.status, 200);

    // SSE endpoint sends X-Accel-Buffering: no for reverse proxies
    const sseHeaders = await new Promise((resolve, reject) => {
      const req = http.get(
        `${appBase}/api/sms-webhook/events`,
        { headers: { Authorization: goodAuth } },
        (res) => {
          resolve({ status: res.statusCode, headers: res.headers });
          res.destroy();
          req.destroy();
        }
      );
      req.on('error', reject);
    });
    assert.equal(sseHeaders.status, 200);
    assert.equal(sseHeaders.headers['x-accel-buffering'], 'no');
    assert.ok(String(sseHeaders.headers['content-type'] || '').includes('text/event-stream'));

    assert.equal(typeof shutdown, 'function');
  } finally {
    shutdown();
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
});
