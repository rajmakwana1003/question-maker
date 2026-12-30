'use strict';

const crypto = require('crypto');
const http = require('http');
const https = require('https');
const net = require('net');
const tls = require('tls');
const path = require('path');

const SUPPORTED_PROTOCOLS = new Set(['http', 'https', 'socks5', 'socks5h', 'socks4', 'socks4a']);

function makeProxyId(proxy) {
  return crypto
    .createHash('sha256')
    .update(`${proxy.protocol}://${proxy.username || ''}:${proxy.password || ''}@${proxy.host}:${proxy.port}`)
    .digest('hex')
    .slice(0, 12);
}

function maskProxyUrl(proxy) {
  const hostDisp = proxy.host.includes(':') ? `[${proxy.host}]` : proxy.host;
  const authPart = proxy.username ? '***:***@' : '';
  return `${proxy.protocol}://${authPart}${hostDisp}:${proxy.port}`;
}

/**
 * Parses a single proxy line in any common format:
 * - http://user:pass@host:port
 * - https://host:port
 * - socks5://user:pass@host:port
 * - socks5h://host:port
 * - host:port
 * - user:pass@host:port
 * - host:port:user:pass
 */
function parseProxyLine(rawLine) {
  const line = String(rawLine || '').trim();
  if (!line || line.startsWith('#') || line.startsWith('//')) return null;

  let normalized = line;

  // Handle host:port:user:pass format when no scheme & no @
  if (!normalized.includes('://') && !normalized.includes('@') && !normalized.startsWith('[')) {
    const parts = normalized.split(':');
    if (parts.length >= 4 && /^\d+$/.test(parts[1])) {
      const host = parts[0].trim();
      const port = parts[1].trim();
      const user = parts[2].trim();
      const pass = parts.slice(3).join(':');
      normalized = `http://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}:${port}`;
    } else if (parts.length === 2 && /^\d+$/.test(parts[1])) {
      normalized = `http://${parts[0].trim()}:${parts[1].trim()}`;
    }
  } else if (!normalized.includes('://')) {
    normalized = `http://${normalized}`;
  }

  let parsed;
  try {
    parsed = new URL(normalized);
  } catch {
    return null;
  }

  const protocol = parsed.protocol.replace(/:$/, '').toLowerCase();
  if (!SUPPORTED_PROTOCOLS.has(protocol)) return null;

  const host = parsed.hostname;
  const port = Number(parsed.port);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return null;

  const username = parsed.username ? decodeURIComponent(parsed.username) : '';
  const password = parsed.password ? decodeURIComponent(parsed.password) : '';

  const entry = {
    protocol,
    host,
    port,
    username,
    password,
  };
  entry.id = makeProxyId(entry);
  entry.maskedUrl = maskProxyUrl(entry);
  return entry;
}

function parseProxyList(text) {
  const lines = String(text || '').split(/\r?\n/);
  const byId = new Map();
  const invalidLines = [];

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) continue;
    const parsed = parseProxyLine(trimmed);
    if (!parsed) {
      invalidLines.push(trimmed);
      continue;
    }
    if (!byId.has(parsed.id)) {
      byId.set(parsed.id, parsed);
    }
  }

  return {
    proxies: Array.from(byId.values()),
    invalidLines,
  };
}

class SocketByteReader {
  constructor(socket) {
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.ended = false;
    this.error = null;
    this.waiters = [];

    this.onData = (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.flush();
    };
    this.onError = (err) => {
      this.error = err;
      this.flush();
    };
    this.onClose = () => {
      this.ended = true;
      this.flush();
    };

    socket.on('data', this.onData);
    socket.on('error', this.onError);
    socket.on('close', this.onClose);
  }

  detach() {
    this.socket.removeListener('data', this.onData);
    this.socket.removeListener('error', this.onError);
    this.socket.removeListener('close', this.onClose);
    if (this.buffer.length > 0) {
      this.socket.unshift(this.buffer);
      this.buffer = Buffer.alloc(0);
    }
  }

  flush() {
    const pending = this.waiters;
    this.waiters = [];
    for (const w of pending) w();
  }

  waitNext(deadlineMs) {
    if (this.error) return Promise.reject(this.error);
    if (this.ended) return Promise.reject(new Error('Proxy closed connection during handshake.'));
    const rem = deadlineMs - Date.now();
    if (rem <= 0) return Promise.reject(new Error('Proxy handshake timed out.'));

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((fn) => fn !== wake);
        reject(new Error('Proxy handshake timed out.'));
      }, rem);
      const wake = () => {
        clearTimeout(timer);
        if (this.error) reject(this.error);
        else resolve();
      };
      this.waiters.push(wake);
    });
  }

  async readExact(n, deadlineMs) {
    while (this.buffer.length < n) {
      await this.waitNext(deadlineMs);
    }
    const out = this.buffer.subarray(0, n);
    this.buffer = this.buffer.subarray(n);
    return out;
  }

  async readUntilHeaderEnd(deadlineMs) {
    while (true) {
      const idx = this.buffer.indexOf('\r\n\r\n');
      if (idx !== -1) {
        const headerPart = this.buffer.subarray(0, idx).toString('latin1');
        this.buffer = this.buffer.subarray(idx + 4);
        return headerPart;
      }
      if (this.buffer.length > 16384) {
        throw new Error('Proxy CONNECT header exceeded limit.');
      }
      await this.waitNext(deadlineMs);
    }
  }
}

function connectRawProxySocket(proxy, deadlineMs) {
  const rem = Math.max(200, deadlineMs - Date.now());
  return new Promise((resolve, reject) => {
    const isTlsProxy = proxy.protocol === 'https';
    const sock = isTlsProxy
      ? tls.connect({ host: proxy.host, port: proxy.port, servername: proxy.host })
      : net.connect({ host: proxy.host, port: proxy.port });

    const done = (err) => {
      clearTimeout(timer);
      sock.removeListener(isTlsProxy ? 'secureConnect' : 'connect', onReady);
      sock.removeListener('error', onErr);
      if (err) {
        sock.destroy();
        reject(err);
      } else {
        resolve(sock);
      }
    };

    const onReady = () => done(null);
    const onErr = (e) => done(e);
    const timer = setTimeout(() => done(new Error('Proxy connection timed out.')), rem);

    sock.once(isTlsProxy ? 'secureConnect' : 'connect', onReady);
    sock.once('error', onErr);
  });
}

async function openHttpConnectTunnel(proxy, targetHost, targetPort, deadlineMs) {
  const sock = await connectRawProxySocket(proxy, deadlineMs);
  const reader = new SocketByteReader(sock);
  try {
    const lines = [
      `CONNECT ${targetHost}:${targetPort} HTTP/1.1`,
      `Host: ${targetHost}:${targetPort}`,
      'Proxy-Connection: close',
    ];
    if (proxy.username || proxy.password) {
      const token = Buffer.from(`${proxy.username || ''}:${proxy.password || ''}`).toString('base64');
      lines.push(`Proxy-Authorization: Basic ${token}`);
    }
    sock.write(lines.join('\r\n') + '\r\n\r\n');

    const headerText = await reader.readUntilHeaderEnd(deadlineMs);
    const statusLine = headerText.split(/\r?\n/)[0] || '';
    const match = statusLine.match(/^HTTP\/\d\.\d\s+(\d{3})/i);
    const code = match ? Number(match[1]) : 0;
    if (code !== 200) {
      throw new Error(`Proxy CONNECT failed (${statusLine || 'invalid response'}).`);
    }
    reader.detach();
    return sock;
  } catch (err) {
    reader.detach();
    sock.destroy();
    throw err;
  }
}

async function openSocks5Tunnel(proxy, targetHost, targetPort, deadlineMs) {
  const sock = await connectRawProxySocket(proxy, deadlineMs);
  const reader = new SocketByteReader(sock);
  try {
    const hasAuth = Boolean(proxy.username || proxy.password);
    sock.write(Buffer.from(hasAuth ? [0x05, 0x02, 0x00, 0x02] : [0x05, 0x01, 0x00]));

    const methodReply = await reader.readExact(2, deadlineMs);
    if (methodReply[0] !== 0x05 || methodReply[1] === 0xff) {
      throw new Error('SOCKS5 proxy rejected authentication methods.');
    }

    if (methodReply[1] === 0x02) {
      const uBuf = Buffer.from(proxy.username || '', 'utf8');
      const pBuf = Buffer.from(proxy.password || '', 'utf8');
      if (uBuf.length > 255 || pBuf.length > 255) {
        throw new Error('SOCKS5 username/password too long.');
      }
      sock.write(Buffer.concat([Buffer.from([0x01, uBuf.length]), uBuf, Buffer.from([pBuf.length]), pBuf]));
      const authReply = await reader.readExact(2, deadlineMs);
      if (authReply[1] !== 0x00) {
        throw new Error('SOCKS5 proxy authentication failed.');
      }
    }

    const hostBuf = Buffer.from(targetHost, 'utf8');
    if (hostBuf.length > 255) throw new Error('Target hostname too long for SOCKS5.');
    const portBuf = Buffer.alloc(2);
    portBuf.writeUInt16BE(targetPort, 0);

    // ATYP 0x03 = DOMAINNAME so DNS resolution runs on the proxy side (no local DNS leak)
    sock.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]), hostBuf, portBuf]));

    const repHead = await reader.readExact(4, deadlineMs);
    if (repHead[0] !== 0x05 || repHead[1] !== 0x00) {
      throw new Error(`SOCKS5 CONNECT failed with code ${repHead[1]}.`);
    }

    const atyp = repHead[3];
    if (atyp === 0x01) {
      await reader.readExact(6, deadlineMs);
    } else if (atyp === 0x03) {
      const lenBuf = await reader.readExact(1, deadlineMs);
      await reader.readExact(lenBuf[0] + 2, deadlineMs);
    } else if (atyp === 0x04) {
      await reader.readExact(18, deadlineMs);
    }

    reader.detach();
    return sock;
  } catch (err) {
    reader.detach();
    sock.destroy();
    throw err;
  }
}

async function openSocks4Tunnel(proxy, targetHost, targetPort, deadlineMs) {
  const sock = await connectRawProxySocket(proxy, deadlineMs);
  const reader = new SocketByteReader(sock);
  try {
    const portBuf = Buffer.alloc(2);
    portBuf.writeUInt16BE(targetPort, 0);
    const userBuf = Buffer.from(proxy.username || '', 'utf8');
    const hostBuf = Buffer.from(targetHost, 'utf8');
    // SOCKS4a: 0.0.0.1 IP + null-terminated hostname
    sock.write(
      Buffer.concat([
        Buffer.from([0x04, 0x01]),
        portBuf,
        Buffer.from([0x00, 0x00, 0x00, 0x01]),
        userBuf,
        Buffer.from([0x00]),
        hostBuf,
        Buffer.from([0x00]),
      ])
    );

    const reply = await reader.readExact(8, deadlineMs);
    if (reply[1] !== 0x5a) {
      throw new Error(`SOCKS4 CONNECT failed with code ${reply[1]}.`);
    }
    reader.detach();
    return sock;
  } catch (err) {
    reader.detach();
    sock.destroy();
    throw err;
  }
}

function upgradeToTls(rawSocket, servername, deadlineMs, extraTlsOptions = null) {
  const rem = Math.max(200, deadlineMs - Date.now());
  return new Promise((resolve, reject) => {
    const tlsSock = tls.connect({
      socket: rawSocket,
      ...(net.isIP(servername) ? {} : { servername }),
      ...(extraTlsOptions || {}),
    });
    const done = (err) => {
      clearTimeout(timer);
      tlsSock.removeListener('secureConnect', onReady);
      tlsSock.removeListener('error', onErr);
      if (err) {
        tlsSock.destroy();
        reject(err);
      } else {
        resolve(tlsSock);
      }
    };
    const onReady = () => done(null);
    const onErr = (e) => done(e);
    const timer = setTimeout(() => done(new Error('TLS handshake via proxy timed out.')), rem);
    tlsSock.once('secureConnect', onReady);
    tlsSock.once('error', onErr);
  });
}

async function sendRequestThroughProxy(urlStr, options = {}, proxy, timeoutMs = 12000) {
  const target = new URL(urlStr);
  const isTargetHttps = target.protocol === 'https:';
  const targetPort = Number(target.port) || (isTargetHttps ? 443 : 80);
  const targetHost = target.hostname;
  const deadlineMs = Date.now() + Math.max(1000, timeoutMs);

  const method = (options.method || 'GET').toUpperCase();
  const bodyStr = options.body != null ? String(options.body) : null;
  const headers = {
    ...(options.headers || {}),
    Connection: 'close',
  };
  if (bodyStr != null && !headers['Content-Length'] && !headers['content-length']) {
    headers['Content-Length'] = Buffer.byteLength(bodyStr, 'utf8');
  }

  let transportSocket = null;
  let customAgent = null;
  let reqOptions = null;
  let mod = http;

  const isHttpProxy = proxy.protocol === 'http' || proxy.protocol === 'https';

  if (isHttpProxy && !isTargetHttps) {
    // Plain HTTP target over HTTP/HTTPS proxy uses absolute-form URL forwarding
    mod = proxy.protocol === 'https' ? https : http;
    const proxyHeaders = { ...headers, Host: target.host };
    if (proxy.username || proxy.password) {
      const token = Buffer.from(`${proxy.username || ''}:${proxy.password || ''}`).toString('base64');
      proxyHeaders['Proxy-Authorization'] = `Basic ${token}`;
    }
    reqOptions = {
      host: proxy.host,
      port: proxy.port,
      method,
      path: urlStr,
      headers: proxyHeaders,
      agent: false,
    };
  } else {
    if (isHttpProxy) {
      transportSocket = await openHttpConnectTunnel(proxy, targetHost, targetPort, deadlineMs);
    } else if (proxy.protocol === 'socks5' || proxy.protocol === 'socks5h') {
      transportSocket = await openSocks5Tunnel(proxy, targetHost, targetPort, deadlineMs);
    } else {
      transportSocket = await openSocks4Tunnel(proxy, targetHost, targetPort, deadlineMs);
    }

    if (isTargetHttps) {
      transportSocket = await upgradeToTls(transportSocket, targetHost, deadlineMs, options.tlsOptions || null);
      mod = https;
      customAgent = new https.Agent({ keepAlive: false });
    } else {
      mod = http;
      customAgent = new http.Agent({ keepAlive: false });
    }
    customAgent.createConnection = () => transportSocket;

    reqOptions = {
      hostname: targetHost,
      port: targetPort,
      method,
      path: `${target.pathname}${target.search}`,
      headers,
      agent: customAgent,
    };
  }

  return await new Promise((resolve, reject) => {
    let settled = false;
    const rem = Math.max(200, deadlineMs - Date.now());

    const finishErr = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (transportSocket) transportSocket.destroy();
      if (customAgent) customAgent.destroy();
      reject(err);
    };

    const req = mod.request(reqOptions, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('error', finishErr);
      res.on('end', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (transportSocket && !transportSocket.destroyed) transportSocket.destroy();
        if (customAgent) customAgent.destroy();
        const textBody = Buffer.concat(chunks).toString('utf8');
        resolve({
          ok: res.statusCode >= 200 && res.statusCode < 300,
          status: res.statusCode,
          headers: res.headers,
          async text() {
            return textBody;
          },
          async json() {
            return JSON.parse(textBody);
          },
        });
      });
    });

    const timer = setTimeout(() => {
      req.destroy(new Error('HTTP request through proxy timed out.'));
    }, rem);

    req.on('error', finishErr);
    if (options.signal) {
      if (options.signal.aborted) {
        req.destroy(new Error('Request aborted.'));
        return;
      }
      options.signal.addEventListener(
        'abort',
        () => req.destroy(new Error('Request aborted.')),
        { once: true }
      );
    }

    if (bodyStr != null) {
      req.write(bodyStr);
    }
    req.end();
  });
}

/**
 * Manages encrypted proxy storage, per-request/per-session rotation,
 * strict proxy-only privacy enforcement, health checks, and automatic failover.
 */
class ProxyManager {
  constructor({ dataDir, vault, atomicWriteFile, testUrl = 'https://api.g3q.ai/api/landing/summary' }) {
    this.dataDir = path.resolve(dataDir);
    this.proxiesFile = path.join(this.dataDir, 'proxies.enc.json');
    this.settingsFile = path.join(this.dataDir, 'privacy_settings.json');
    this.vault = vault;
    this.atomicWriteFile = atomicWriteFile;
    this.testUrl = testUrl;

    this.proxies = [];
    this.stats = new Map();
    this.rrIndex = 0;
    this.settings = {
      rotationMode: 'every_request', // 'every_request' | 'per_session'
      strictProxyOnly: false,
      ephemeralAccountMode: true,
      freshFingerprintEveryRequest: false,
    };
    this.loaded = false;
  }

  async ensureLoaded() {
    if (this.loaded) return;
    const savedProxies = await this.vault.readEncryptedJson(this.proxiesFile, { proxies: [] });
    this.proxies = Array.isArray(savedProxies?.proxies) ? savedProxies.proxies : [];
    const savedSettings = await this.vault.readEncryptedJson(this.settingsFile, null);
    if (savedSettings && typeof savedSettings === 'object') {
      this.settings = {
        ...this.settings,
        ...savedSettings,
      };
    }
    this.loaded = true;
  }

  getProxyStat(id) {
    if (!this.stats.has(id)) {
      this.stats.set(id, {
        successCount: 0,
        failCount: 0,
        lastLatencyMs: null,
        lastStatus: 'untested',
        lastError: null,
        cooldownUntil: 0,
      });
    }
    return this.stats.get(id);
  }

  async saveState() {
    await this.vault.writeEncryptedJson(
      this.proxiesFile,
      { updatedAt: new Date().toISOString(), proxies: this.proxies },
      this.atomicWriteFile
    );
    await this.vault.writeEncryptedJson(
      this.settingsFile,
      this.settings,
      this.atomicWriteFile
    );
  }

  async setProxiesFromText(rawText) {
    await this.ensureLoaded();
    const { proxies, invalidLines } = parseProxyList(rawText);
    this.proxies = proxies;
    this.rrIndex = 0;
    await this.saveState();
    return {
      total: proxies.length,
      invalidLines,
      proxies: this.getPublicSummary().proxies,
    };
  }

  async addProxiesFromText(rawText) {
    await this.ensureLoaded();
    const { proxies: incoming, invalidLines } = parseProxyList(rawText);
    const byId = new Map(this.proxies.map((p) => [p.id, p]));
    let added = 0;
    for (const p of incoming) {
      if (!byId.has(p.id)) {
        byId.set(p.id, p);
        added += 1;
      }
    }
    this.proxies = Array.from(byId.values());
    await this.saveState();
    return {
      added,
      total: this.proxies.length,
      invalidLines,
      proxies: this.getPublicSummary().proxies,
    };
  }

  async removeDeadProxies() {
    await this.ensureLoaded();
    const before = this.proxies.length;
    this.proxies = this.proxies.filter((p) => this.getProxyStat(p.id).lastStatus !== 'dead');
    await this.saveState();
    return {
      removed: before - this.proxies.length,
      total: this.proxies.length,
    };
  }

  async clearProxies() {
    await this.ensureLoaded();
    this.proxies = [];
    this.stats.clear();
    this.rrIndex = 0;
    await this.saveState();
  }

  async updateSettings(patch = {}) {
    await this.ensureLoaded();
    if (patch.rotationMode && ['every_request', 'per_session'].includes(patch.rotationMode)) {
      this.settings.rotationMode = patch.rotationMode;
    }
    if (typeof patch.strictProxyOnly === 'boolean') {
      this.settings.strictProxyOnly = patch.strictProxyOnly;
    }
    if (typeof patch.ephemeralAccountMode === 'boolean') {
      this.settings.ephemeralAccountMode = patch.ephemeralAccountMode;
    }
    if (typeof patch.freshFingerprintEveryRequest === 'boolean') {
      this.settings.freshFingerprintEveryRequest = patch.freshFingerprintEveryRequest;
    }
    await this.saveState();
    return { ...this.settings };
  }

  getPublicSummary() {
    return {
      count: this.proxies.length,
      settings: { ...this.settings },
      proxies: this.proxies.map((p) => {
        const st = this.getProxyStat(p.id);
        return {
          id: p.id,
          protocol: p.protocol,
          host: p.host,
          port: p.port,
          hasAuth: Boolean(p.username),
          maskedUrl: p.maskedUrl,
          ...st,
        };
      }),
    };
  }

  pickNextProxy(excludeIds = new Set(), preferredId = null) {
    if (this.proxies.length === 0) return null;
    const now = Date.now();
    if (preferredId) {
      const exact = this.proxies.find((p) => p.id === preferredId && !excludeIds.has(p.id));
      if (exact && this.getProxyStat(exact.id).cooldownUntil <= now) return exact;
    }

    const total = this.proxies.length;
    // Pass 1: healthy proxies not on cooldown
    for (let offset = 0; offset < total; offset++) {
      const idx = (this.rrIndex + offset) % total;
      const p = this.proxies[idx];
      const st = this.getProxyStat(p.id);
      if (!excludeIds.has(p.id) && st.cooldownUntil <= now) {
        this.rrIndex = (idx + 1) % total;
        return p;
      }
    }
    // Pass 2: any proxy not yet tried in this request
    for (let offset = 0; offset < total; offset++) {
      const idx = (this.rrIndex + offset) % total;
      const p = this.proxies[idx];
      if (!excludeIds.has(p.id)) {
        this.rrIndex = (idx + 1) % total;
        return p;
      }
    }
    return null;
  }

  async testAllProxies(targetUrl = this.testUrl) {
    await this.ensureLoaded();
    const results = new Array(this.proxies.length);
    let cursor = 0;
    const concurrency = Math.min(12, Math.max(1, this.proxies.length));

    const worker = async () => {
      while (cursor < this.proxies.length) {
        const idx = cursor++;
        const p = this.proxies[idx];
        const t0 = Date.now();
        const st = this.getProxyStat(p.id);
        try {
          const res = await sendRequestThroughProxy(
            targetUrl,
            {
              method: 'GET',
              headers: {
                Accept: 'application/json, text/plain, */*',
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
              },
            },
            p,
            7000
          );
          const latency = Date.now() - t0;
          if (res.status >= 200 && res.status < 500) {
            st.successCount += 1;
            st.lastStatus = 'alive';
            st.lastLatencyMs = latency;
            st.lastError = null;
            st.cooldownUntil = 0;
          } else {
            st.failCount += 1;
            st.lastStatus = 'dead';
            st.lastError = `HTTP ${res.status}`;
            st.cooldownUntil = Date.now() + 60000;
          }
        } catch (err) {
          st.failCount += 1;
          st.lastStatus = 'dead';
          st.lastError = err.message || 'Connection failed';
          st.cooldownUntil = Date.now() + 60000;
        }
        results[idx] = {
          id: p.id,
          maskedUrl: p.maskedUrl,
          lastStatus: st.lastStatus,
          lastLatencyMs: st.lastLatencyMs,
          lastError: st.lastError,
        };
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    return results.filter(Boolean);
  }

  /**
   * Fetch-compatible dispatcher that automatically routes through rotating proxies
   * and strictly blocks direct connections when strictProxyOnly is enabled.
   */
  async fetch(urlStr, options = {}, { stickyProxyId = null } = {}) {
    await this.ensureLoaded();
    const timeoutMs = Number(options.timeoutMs) || 12000;

    if (this.proxies.length === 0) {
      if (this.settings.strictProxyOnly) {
        const err = new Error(
          'Strict Proxy-Only Mode is active, but no proxies are configured. Add proxies to avoid using your real IP.'
        );
        err.status = 503;
        throw err;
      }
      return globalThis.fetch(urlStr, options);
    }

    const tried = new Set();
    const maxAttempts = Math.min(this.proxies.length, 4);
    const attemptTimeoutMs = this.proxies.length > 3 ? Math.min(timeoutMs, 7000) : timeoutMs;
    let lastError = null;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const preferred =
        attempt === 0 && this.settings.rotationMode === 'per_session' ? stickyProxyId : null;
      const proxy = this.pickNextProxy(tried, preferred);
      if (!proxy) break;
      tried.add(proxy.id);

      const st = this.getProxyStat(proxy.id);
      const t0 = Date.now();
      try {
        const res = await sendRequestThroughProxy(urlStr, options, proxy, attemptTimeoutMs);
        st.successCount += 1;
        st.lastLatencyMs = Date.now() - t0;
        st.lastStatus = 'alive';
        st.lastError = null;
        st.cooldownUntil = 0;
        res.proxyUsed = proxy.maskedUrl;
        res.proxyId = proxy.id;
        return res;
      } catch (err) {
        lastError = err;
        st.failCount += 1;
        st.lastStatus = 'dead';
        st.lastError = err.message || 'Proxy error';
        st.cooldownUntil = Date.now() + 60000;
      }
    }

    const failErr = new Error(
      `All attempted proxies failed (${tried.size}/${this.proxies.length}): ${lastError?.message || 'connection failed'}. Direct connection blocked to protect your IP.`
    );
    failErr.status = 502;
    throw failErr;
  }
}

module.exports = {
  ProxyManager,
  parseProxyLine,
  parseProxyList,
  maskProxyUrl,
  sendRequestThroughProxy,
};
