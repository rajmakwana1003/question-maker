'use strict';

const crypto = require('crypto');
const os = require('os');
const path = require('path');
const { normalizeMobile, maskMobile, isValidMobile } = require('./g3qClient');

const OTP_TTL_MS = 5 * 60 * 1000;
const MAX_RECENT_OTPS = 50;

/**
 * Extracts a 4-6 digit OTP from an SMS message body regardless of sender/title wording.
 */
function extractOtpFromSmsText(message, sender = '') {
  const bodyStr = String(message || '').trim();
  if (!bodyStr) return null;

  // If caller passed a bare 4-6 digit OTP directly
  if (/^\d{4,6}$/.test(bodyStr)) {
    return bodyStr;
  }

  // Strip explicit dates (16-12-2026), times (07:39), 10+ digit numbers, and currency amounts before matching
  const scrubbed = bodyStr
    .replace(/\b\d{1,2}[-/.]\d{1,2}[-/.](?:19|20)\d{2}\b/g, ' ')
    .replace(/\b(?:19|20)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}\b/g, ' ')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\b/gi, ' ')
    .replace(/\b\d{8,}\b/g, ' ')
    .replace(/\b(?:quiz|gyan\s*guru|year|in|copyright|©)\s+(?:19|20)\d{2}\b/gi, ' ');

  // 1. Title-agnostic direct OTP phrase match (works with "@ t p", "o t p", "0tp", "code", "pin", "is XXXX")
  const directPhrase = scrubbed.match(
    /(?:verification\s*(?:@\s*t\s*p|o[\s.\-_]*t[\s.\-_]*p|0tp|otp|code|pin|no|number)?|@\s*t\s*p|o[\s.\-_]*t[\s.\-_]*p|0tp|otp|passcode|pin|secret|auth\s*code|login\s*code|use\s+code|enter\s+code)\s*(?:is|are|:|=|-)?\s*(\d{4,6})\b/i
  );
  if (directPhrase) return directPhrase[1];

  // 2. Generic "is 4821." / "code 4821" / "use 4821" phrasing even without any title/brand word
  const genericCue = scrubbed.match(/\b(?:is|use|enter|code|pin|key)\s*[:=-]?\s*(\d{4,6})\b/i);
  if (genericCue) return genericCue[1];

  // 3. Reverse phrasing: "4821 is your ..."
  const reverseCue = scrubbed.match(/\b(\d{4,6})\s+(?:is\s+your|to\s+(?:verify|complete|login|register|proceed))\b/i);
  if (reverseCue) return reverseCue[1];

  const candidates = scrubbed.match(/\b\d{4,6}\b/g);
  if (!candidates || candidates.length === 0) return null;

  const bodyLower = scrubbed.toLowerCase();
  const senderLower = String(sender || '').toLowerCase();
  const scores = new Map();

  for (const c of candidates) {
    const num = Number(c);
    if (c.length === 4 && num >= 1900 && num <= 2099 && candidates.length > 1) continue;

    let score = (scores.get(c) || 0) + 1;
    if (
      bodyLower.includes('g3q') ||
      bodyLower.includes('quiz') ||
      bodyLower.includes('kcgguj') ||
      senderLower.includes('g3q') ||
      senderLower.includes('kcgguj')
    ) {
      score += 10;
    }
    if (/(otp|@\s*t\s*p|code|verify|verification|pin|one[\s-]*time|passcode|login|register|secret)/i.test(bodyLower)) {
      score += 6;
    }
    if (c.length === 4 || c.length === 6) {
      score += 3;
    }
    if (new RegExp(`(?:₹|rs\\.?|inr)\\s*${c}`, 'i').test(bodyLower)) {
      score -= 20;
    }
    scores.set(c, score);
  }

  let best = null;
  let bestScore = -Infinity;
  for (const [code, sc] of scores.entries()) {
    if (sc > bestScore) {
      bestScore = sc;
      best = code;
    }
  }
  return bestScore > 0 ? best : candidates[0];
}

function getLanIpv4Addresses() {
  const ips = [];
  try {
    const nets = os.networkInterfaces();
    for (const ifaces of Object.values(nets)) {
      if (!Array.isArray(ifaces)) continue;
      for (const info of ifaces) {
        if (info && info.family === 'IPv4' && !info.internal && info.address) {
          ips.push(info.address);
        }
      }
    }
  } catch {
    // Ignore interface probe error
  }
  return Array.from(new Set(ips));
}

function createSmsWebhookManager({ dataDir, vault, atomicWriteFile }) {
  const configPath = path.join(path.resolve(dataDir), 'sms_webhook.enc.json');
  let config = {
    enabled: true,
    secret: null,
    updatedAt: null,
  };
  let loaded = false;
  const recentOtps = [];
  const listeners = new Set();

  function pruneExpired() {
    const cutoff = Date.now() - OTP_TTL_MS;
    while (recentOtps.length > 0 && recentOtps[recentOtps.length - 1].receivedAt < cutoff) {
      recentOtps.pop();
    }
    while (recentOtps.length > MAX_RECENT_OTPS) {
      recentOtps.pop();
    }
  }

  async function saveConfig() {
    config.updatedAt = new Date().toISOString();
    await vault.writeEncryptedJson(configPath, config, atomicWriteFile);
  }

  async function ensureLoaded() {
    if (loaded) return config;
    const saved = await vault.readEncryptedJson(configPath, null);
    if (saved && typeof saved === 'object' && typeof saved.secret === 'string' && saved.secret.length >= 16) {
      config = {
        enabled: saved.enabled !== false,
        secret: saved.secret,
        updatedAt: saved.updatedAt || null,
      };
      loaded = true;
      return config;
    }
    config = {
      enabled: true,
      secret: crypto.randomBytes(16).toString('hex'),
      updatedAt: new Date().toISOString(),
    };
    await saveConfig();
    loaded = true;
    return config;
  }

  function verifySecret(candidate) {
    if (!config.secret || !candidate) return false;
    const a = Buffer.from(String(config.secret), 'utf8');
    const b = Buffer.from(String(candidate).trim(), 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  async function rotateSecret() {
    await ensureLoaded();
    config.secret = crypto.randomBytes(16).toString('hex');
    await saveConfig();
    return { ...config };
  }

  async function setEnabled(enabled) {
    await ensureLoaded();
    config.enabled = Boolean(enabled);
    await saveConfig();
    return { ...config };
  }

  async function pushSms(payload = {}) {
    await ensureLoaded();
    if (!config.enabled) {
      const err = new Error('SMS Webhook is currently disabled in Question Maker.');
      err.status = 403;
      throw err;
    }

    const explicitOtp = String(payload.otp || '').trim();
    const batchMessages = Array.isArray(payload.messages) ? payload.messages : null;
    if (batchMessages && batchMessages.length > 0 && !explicitOtp && !payload.message && !payload.text) {
      // Check the last 4 messages in newest-first order and keep all valid OTPs
      const lastFour = batchMessages.slice(-4).reverse();
      const pushedEntries = [];
      for (const item of lastFour) {
        const subPayload =
          item && typeof item === 'object'
            ? { ...payload, ...item, messages: undefined }
            : { ...payload, message: String(item || ''), messages: undefined };
        try {
          const pushed = await pushSms(subPayload);
          if (pushed) pushedEntries.push(pushed);
        } catch {
          // Skip non-OTP messages in the batch
        }
      }
      if (pushedEntries.length === 0) {
        const err = new Error('No 4 to 6 digit OTP code found in the last 4 SMS messages.');
        err.status = 400;
        throw err;
      }
      const g3qPreferred = pushedEntries.find((e) => e.isG3qHint);
      return g3qPreferred || pushedEntries[0];
    }

    const smsText = String(
      payload.message ??
        payload.msg ??
        payload.text ??
        payload.body ??
        payload.sms ??
        payload.smsBody ??
        payload.text_body ??
        payload.content ??
        payload.data ??
        payload.value ??
        ''
    ).trim();
    const sender = String(
      payload.sender ?? payload.from ?? payload.address ?? payload.title ?? 'SMS Forwarder'
    )
      .trim()
      .slice(0, 60);

    const otp = /^\d{4,6}$/.test(explicitOtp)
      ? explicitOtp
      : extractOtpFromSmsText(smsText, sender);

    if (!otp) {
      const err = new Error('No 4 to 6 digit OTP code found in SMS payload.');
      err.status = 400;
      throw err;
    }

    const rawMob = payload.mobile || payload.to || payload.phone || payload.receiver || payload.sim || '';
    const cleanMob = normalizeMobile(rawMob);
    const hasMobile = isValidMobile(cleanMob);
    const mobileHash = hasMobile ? vault.hashIdentifier(cleanMob) : null;
    const maskedMob = hasMobile ? maskMobile(cleanMob) : 'Any Pending Number';
    const isG3qHint = /(?:g3q|kcgguj|gujarat|gyan\s*guru|quiz)/i.test(`${smsText} ${sender}`);

    const entry = {
      id: crypto.randomUUID(),
      otp,
      mobileHash,
      maskedMobile: maskedMob,
      last4: hasMobile ? cleanMob.slice(-4) : '',
      sender,
      isG3qHint,
      receivedAt: Date.now(),
      receivedAtIso: new Date().toISOString(),
    };

    pruneExpired();
    recentOtps.unshift(entry);
    if (recentOtps.length > MAX_RECENT_OTPS) recentOtps.pop();

    const publicEntry = sanitizeEntry(entry);
    for (const listener of listeners) {
      try {
        listener({ type: 'otp_received', entry: publicEntry });
      } catch {
        // Ignore dead SSE listener
      }
    }

    return publicEntry;
  }

  function sanitizeEntry(entry) {
    if (!entry) return null;
    return {
      id: entry.id,
      otp: entry.otp,
      mobileHash: entry.mobileHash,
      maskedMobile: entry.maskedMobile,
      last4: entry.last4,
      sender: entry.sender,
      isG3qHint: Boolean(entry.isG3qHint),
      receivedAt: entry.receivedAt,
      receivedAtIso: entry.receivedAtIso,
    };
  }

  async function findRecentOtps({ mobile = '', afterTs = 0, limit = 4 } = {}) {
    await ensureLoaded();
    pruneExpired();
    const minTs = Number(afterTs) || 0;
    const maxItems = Math.min(Math.max(1, Number(limit) || 4), 10);
    const cleanMob = normalizeMobile(mobile);
    const targetHash = isValidMobile(cleanMob) ? vault.hashIdentifier(cleanMob) : null;

    const matched = [];
    const seenOtps = new Set();

    // Scan newest messages (collecting up to last 4 matching unique OTP candidates)
    for (const entry of recentOtps) {
      if (entry.receivedAt < minTs) continue;
      if (targetHash && entry.mobileHash && entry.mobileHash !== targetHash) continue;
      if (seenOtps.has(entry.otp)) continue;
      seenOtps.add(entry.otp);
      matched.push(sanitizeEntry(entry));
      if (matched.length >= maxItems) break;
    }

    // Prioritize exact mobile match, then G3Q/Quiz hint within the same 60s window, then newest message
    matched.sort((a, b) => {
      if (targetHash) {
        const aExact = a.mobileHash === targetHash;
        const bExact = b.mobileHash === targetHash;
        if (aExact !== bExact) return aExact ? -1 : 1;
      }
      if (a.isG3qHint !== b.isG3qHint && Math.abs(a.receivedAt - b.receivedAt) <= 60000) {
        return a.isG3qHint ? -1 : 1;
      }
      return b.receivedAt - a.receivedAt;
    });

    return matched;
  }

  async function findLatestOtp({ mobile = '', afterTs = 0 } = {}) {
    const list = await findRecentOtps({ mobile, afterTs, limit: 4 });
    return list[0] || null;
  }

  async function getPublicConfig({ hostHeader = '127.0.0.1:4500', port = 4500, protocol = 'http', publicUrl = '' } = {}) {
    await ensureLoaded();
    pruneExpired();
    const cleanHost = String(hostHeader || `127.0.0.1:${port}`).replace(/[^a-zA-Z0-9.:_-]/g, '');
    const cleanProto = protocol === 'https' ? 'https' : 'http';
    const cleanPublic = String(publicUrl || '').trim().replace(/\/+$/, '');
    const webhookUrl = /^https?:\/\/[a-zA-Z0-9.:_-]+/i.test(cleanPublic)
      ? `${cleanPublic}/api/sms-webhook/push`
      : `${cleanProto}://${cleanHost}/api/sms-webhook/push`;
    const lanIps = getLanIpv4Addresses();
    return {
      enabled: config.enabled,
      secret: config.secret,
      webhookUrl,
      lanHintUrls: lanIps.map((ip) => `http://${ip}:${port}/api/sms-webhook/push`),
      recentOtps: recentOtps.slice(0, 10).map(sanitizeEntry),
      updatedAt: config.updatedAt,
    };
  }

  function clearInbox() {
    recentOtps.length = 0;
  }

  function addListener(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  return {
    ensureLoaded,
    verifySecret,
    rotateSecret,
    setEnabled,
    pushSms,
    findRecentOtps,
    findLatestOtp,
    getPublicConfig,
    clearInbox,
    addListener,
  };
}

module.exports = {
  extractOtpFromSmsText,
  createSmsWebhookManager,
};
