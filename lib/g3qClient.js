'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DEFAULT_API_BASE_URL = process.env.G3Q_API_BASE_URL || 'https://api.g3q.ai/api';
const DEFAULT_QUIZ_BASE_URL = process.env.G3Q_QUIZ_BASE_URL || 'https://quiz.g3q.ai/api';

const ORIGIN_HEADERS = {
  Origin: 'https://quiz.g3q.ai',
  Referer: 'https://quiz.g3q.ai/auth',
};

const QUIZ_ORIGIN_HEADERS = {
  Origin: 'https://quiz.g3q.ai',
  Referer: 'https://quiz.g3q.ai/',
};

const CHROME_VERSIONS = [
  '132.0.0.0',
  '133.0.0.0',
  '134.0.0.0',
  '135.0.0.0',
  '136.0.0.0',
  '137.0.0.0',
  '138.0.0.0',
];

const SYNTHETIC_OS_PROFILES = [
  { platform: 'web_desktop', os: 'Windows', osVersion: '10.0', uaOs: 'Windows NT 10.0; Win64; x64' },
  { platform: 'web_desktop', os: 'Windows', osVersion: '11.0', uaOs: 'Windows NT 10.0; Win64; x64' },
  { platform: 'web_desktop', os: 'macOS', osVersion: '14.6', uaOs: 'Macintosh; Intel Mac OS X 10_15_7' },
  { platform: 'web_desktop', os: 'macOS', osVersion: '15.1', uaOs: 'Macintosh; Intel Mac OS X 10_15_7' },
  { platform: 'web_desktop', os: 'Linux', osVersion: '6.8', uaOs: 'X11; Linux x86_64' },
];

function maskMobile(rawMobile) {
  const digits = normalizeMobile(rawMobile);
  if (!digits) return '••••••';
  return `••••••${digits.slice(-4)}`;
}

function validationError(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

function normalizeMobile(rawMobile) {
  let digits = String(rawMobile || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  return digits;
}

function isValidMobile(digits) {
  return /^\d{10}$/.test(String(digits || ''));
}

function isValidDateYmd(dateStr) {
  const m = String(dateStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1920 || year > new Date().getFullYear()) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day &&
    d.getTime() <= Date.now()
  );
}

function decodeJwtPayload(token) {
  if (!token || typeof token !== 'string') return null;
  try {
    const parts = token.split('.');
    if (parts.length < 2) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
  } catch {
    return null;
  }
}

function extractTokenFromInput(rawInput) {
  const input = String(rawInput || '').trim();
  if (!input) {
    throw validationError('Please paste a Cookie, Bearer token, or ggq:v1:session JSON.');
  }

  // 1. Direct Bearer prefix
  if (/^Bearer\s+/i.test(input)) {
    const t = input.replace(/^Bearer\s+/i, '').trim();
    if (t && !t.includes(';') && !t.includes(' ')) return t;
  }

  // 2. JSON format (ggq:v1:session or { token })
  if (input.startsWith('{') || input.startsWith('[')) {
    try {
      const parsed = JSON.parse(input);
      const t =
        parsed?.state?.token ||
        parsed?.token ||
        parsed?.accessToken ||
        parsed?.auth_token ||
        null;
      if (typeof t === 'string' && t.trim()) return t.trim();
    } catch {
      // Fall through to cookie / regex parsing
    }
  }

  // 3. Direct JWT or mock token string without semicolons
  if (!input.includes('=') && !input.includes(';') && (input.split('.').length === 3 || /^tok_[A-Za-z0-9_-]+$/.test(input))) {
    return input;
  }

  // 4. Cookie string (e.g. "token=...; auth_token=..." or "ggq:v1:session=%7B...")
  const cookieTokenPatterns = [
    /(?:^|;\s*)(?:token|auth_token|access_token|ggq_token|session_token)=([^;\s]+)/i,
    /["']token["']\s*:\s*["']([^"']+)["']/i,
  ];
  for (const re of cookieTokenPatterns) {
    const m = input.match(re);
    if (m && m[1]) {
      const decoded = decodeURIComponent(m[1].trim());
      if (decoded.startsWith('{')) {
        try {
          const inner = JSON.parse(decoded);
          const innerTok = inner?.state?.token || inner?.token;
          if (innerTok) return String(innerTok).trim();
        } catch {
          // ignore
        }
      }
      return decoded.replace(/^Bearer\s+/i, '').trim();
    }
  }

  // Fallback: detect raw JWT embedded anywhere
  const jwtMatch = input.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
  if (jwtMatch) return jwtMatch[0];

  if (/(?:^|;\s*)_ga=/.test(input)) {
    throw validationError('Only Google Analytics cookies (_ga) were found. Include the G3Q token= / auth_token= cookie or Bearer JWT.');
  }
  throw validationError('Could not find a valid G3Q token inside that cookie or text.');
}

function extractSetCookies(headers) {
  if (!headers) return [];
  let rawList = [];
  if (typeof headers.getSetCookie === 'function') {
    rawList = headers.getSetCookie();
  } else if (typeof headers.get === 'function') {
    const single = headers.get('set-cookie');
    if (single) rawList = [single];
  } else if (Array.isArray(headers['set-cookie'])) {
    rawList = headers['set-cookie'];
  } else if (typeof headers['set-cookie'] === 'string') {
    rawList = [headers['set-cookie']];
  }

  const parsed = [];
  const seenNames = new Set();
  for (const raw of rawList) {
    const pair = String(raw || '').split(';')[0].trim();
    const eqIdx = pair.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = pair.slice(0, eqIdx).trim();
    const value = pair.slice(eqIdx + 1).trim();
    if (!name || seenNames.has(name)) continue;
    seenNames.add(name);
    parsed.push({ name, value, pair, raw: String(raw) });
  }
  return parsed;
}

function buildAccountCookieBundle({ token = '', user = null, setCookies = [], language = 'en' } = {}) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) return null;

  const jwt = decodeJwtPayload(cleanToken);
  const safeUser = {
    id: user?.id ? String(user.id) : jwt?.id ? String(jwt.id) : 'cmv_user',
    name: user?.name || 'Candidate',
    role: user?.role || jwt?.role || 'citizen',
    mobile: user?.maskedMobile || user?.mobile || '••••••',
    district: user?.district || null,
    taluka: user?.taluka || null,
    institute: user?.institute || null,
    grade: user?.grade || null,
    isActive: true,
  };

  const mergedMap = new Map();
  if (Array.isArray(setCookies)) {
    for (const c of setCookies) {
      if (c && c.name && c.value != null) {
        mergedMap.set(String(c.name), String(c.value));
      }
    }
  }
  mergedMap.set('token', cleanToken);
  mergedMap.set('auth_token', cleanToken);

  const cookies = Array.from(mergedMap.entries()).map(([name, value]) => ({
    name,
    value,
    pair: `${name}=${value}`,
  }));
  const cookieString = cookies.map((c) => c.pair).join('; ');

  const localStorageSession = JSON.stringify({
    state: {
      user: safeUser,
      token: cleanToken,
      isAuthenticated: true,
    },
    version: 0,
  });

  const cookieAssignLines = cookies
    .map((c) => `document.cookie=${JSON.stringify(`${c.name}=${c.value}`)};`)
    .map((line) => line.replace(/;$/, " + '; path=/; max-age=31536000; SameSite=Lax';"))
    .join('\n  ');

  const consoleLoginScript = `(async () => {
  const token = ${JSON.stringify(cleanToken)};
  let user = ${JSON.stringify(safeUser)};
  try {
    const res = await fetch('https://api.g3q.ai/api/users/me', {
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.user) user = { ...user, ...data.user };
      else if (data && data.id) user = { ...user, ...data };
    }
  } catch (e) {}
  localStorage.setItem('ggq:v1:session', JSON.stringify({ state: { user, token, isAuthenticated: true }, version: 0 }));
  localStorage.setItem('token', token);
  localStorage.setItem('ggq:v1:language', JSON.stringify({ state: { language: ${JSON.stringify(language || 'en')} }, version: 0 }));
  ${cookieAssignLines}
  window.location.href = 'https://quiz.g3q.ai/';
})();`;

  const bookmarkletBody = `(()=>{const t=${JSON.stringify(cleanToken)};let u=${JSON.stringify(safeUser)};localStorage.setItem('ggq:v1:session',JSON.stringify({state:{user:u,token:t,isAuthenticated:true},version:0}));localStorage.setItem('token',t);document.cookie='token='+t+'; path=/; max-age=31536000; SameSite=Lax';document.cookie='auth_token='+t+'; path=/; max-age=31536000; SameSite=Lax';location.href='https://quiz.g3q.ai/';})();`;

  return {
    targetUrl: 'https://quiz.g3q.ai/',
    token: cleanToken,
    cookies,
    cookieString,
    localStorageKey: 'ggq:v1:session',
    localStorageSession,
    consoleLoginScript,
    bookmarkletHref: `javascript:${encodeURIComponent(bookmarkletBody)}`,
  };
}

function createDeviceProfile() {
  const fp = crypto.randomBytes(16).toString('hex');
  const chromeVer = CHROME_VERSIONS[crypto.randomInt(0, CHROME_VERSIONS.length)];
  const osProf = SYNTHETIC_OS_PROFILES[crypto.randomInt(0, SYNTHETIC_OS_PROFILES.length)];
  return {
    platform: osProf.platform,
    os: osProf.os,
    osVersion: osProf.osVersion,
    browser: `Chrome ${chromeVer}`,
    fingerprint: fp,
    userAgent: `Mozilla/5.0 (${osProf.uaOs}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVer} Safari/537.36`,
  };
}

function sanitizeDeviceForPayload(device) {
  const base = device && device.fingerprint ? device : createDeviceProfile();
  return {
    platform: base.platform || 'web_desktop',
    os: base.os || 'Windows',
    osVersion: base.osVersion || '10.0',
    browser: base.browser || 'Chrome 136.0.0.0',
    fingerprint: base.fingerprint,
  };
}

function loadBundledDistrictsFallback() {
  try {
    const fallbackPath = path.join(__dirname, 'districtsFallback.json');
    if (fs.existsSync(fallbackPath)) {
      return JSON.parse(fs.readFileSync(fallbackPath, 'utf8'));
    }
  } catch {
    // Ignore fallback parse error
  }
  return { success: true, lang: 'en', districts: [] };
}

/**
 * Standalone HTTP client for the G3Q API (auth, geography, quiz lifecycle).
 */
function isDeletedAccountError(err) {
  if (!err) return false;
  const status = Number(err.status) || 0;
  const msg = String(err.message || err.data?.message || '').toLowerCase();
  if (status === 404 || status === 410) {
    return (
      msg.includes('not found') ||
      msg.includes('already') ||
      msg.includes('deleted') ||
      msg.includes('exist')
    );
  }
  if (status === 401 || status === 403 || status === 400) {
    return (
      msg.includes('been deleted') ||
      msg.includes('account deleted') ||
      msg.includes('account is deleted') ||
      msg.includes('please sign up') ||
      msg.includes('user not found') ||
      msg.includes('account not found') ||
      msg.includes('does not exist') ||
      msg.includes('no longer exists') ||
      msg.includes('deactivated')
    );
  }
  return false;
}

class G3QClient {
  constructor(options = {}) {
    this.apiBaseUrl = (options.apiBaseUrl || DEFAULT_API_BASE_URL).replace(/\/+$/, '');
    this.quizBaseUrl = (options.quizBaseUrl || DEFAULT_QUIZ_BASE_URL).replace(/\/+$/, '');
    this.proxyManager = options.proxyManager || null;
    this.fetchImpl = options.fetchImpl || null;
    this.districtsCache = null;
    this.districtsCacheAt = 0;
    this.instituteCache = new Map();
    this.lastRequestMeta = {
      proxyUsed: null,
      fingerprint: null,
      setCookies: [],
      at: null,
    };
  }

  shouldRotateFingerprintPerRequest() {
    return Boolean(this.proxyManager?.settings?.freshFingerprintEveryRequest);
  }

  async dispatchFetch(url, options, stickyProxyId = null) {
    if (this.proxyManager) {
      return this.proxyManager.fetch(url, options, { stickyProxyId });
    }
    const impl = this.fetchImpl || globalThis.fetch;
    return impl(url, {
      ...options,
      signal: AbortSignal.timeout(Number(options.timeoutMs) || 10000),
    });
  }

  async request(endpoint, {
    method = 'GET',
    body = null,
    token = null,
    headers: extraHeaders = null,
    baseUrl = this.apiBaseUrl,
    timeoutMs = 10000,
    retries = 0,
    retryDelayMs = 350,
    stickyProxyId = null,
    fingerprint = null,
  } = {}) {
    const freshUa =
      extraHeaders?.['User-Agent'] && !this.shouldRotateFingerprintPerRequest()
        ? extraHeaders['User-Agent']
        : createDeviceProfile().userAgent;

    const headers = {
      Accept: 'application/json, text/plain, */*',
      'Content-Type': 'application/json',
      ...(extraHeaders || {}),
      'User-Agent': freshUa,
    };

    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const url = `${baseUrl}${endpoint}`;
    let lastError = null;

    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await this.dispatchFetch(
          url,
          {
            method,
            headers,
            body: body != null ? JSON.stringify(body) : undefined,
            timeoutMs,
          },
          stickyProxyId
        );

        const capturedCookies = extractSetCookies(res.headers);
        this.lastRequestMeta = {
          proxyUsed: res.proxyUsed || (this.proxyManager?.proxies?.length ? 'proxy' : 'direct'),
          fingerprint: fingerprint || this.lastRequestMeta.fingerprint,
          setCookies: capturedCookies,
          at: Date.now(),
        };

        const text = await res.text();
        let data = null;
        try {
          data = text ? JSON.parse(text) : null;
        } catch {
          data = null;
        }

        if (!res.ok) {
          const msg = data?.message || data?.error || `G3Q API HTTP ${res.status}`;
          const err = new Error(msg);
          err.status = res.status;
          err.code = data?.code || null;
          err.data = data;
          throw err;
        }

        return data;
      } catch (err) {
        lastError = err;
        const isClientErr = err.status && err.status >= 400 && err.status < 500;
        const isPrivacyBlock = err.status === 503 || err.status === 502;
        if (isClientErr || isPrivacyBlock || attempt >= retries) {
          throw err;
        }
        await new Promise((r) => setTimeout(r, Math.max(50, retryDelayMs) * (attempt + 1)));
      }
    }

    throw lastError;
  }

  async requestOtp(rawMobile) {
    const mobile = normalizeMobile(rawMobile);
    if (!isValidMobile(mobile)) {
      throw validationError('Please enter a valid 10-digit mobile number.');
    }

    // Always generate a brand-new synthetic fingerprint & device profile on every OTP request
    const deviceProfile = createDeviceProfile();
    const device = sanitizeDeviceForPayload(deviceProfile);
    const res = await this.request('/auth/otp/request', {
      method: 'POST',
      headers: {
        ...ORIGIN_HEADERS,
        'User-Agent': deviceProfile.userAgent,
      },
      body: { mobile, device },
      timeoutMs: 12000,
      retries: 0,
      fingerprint: deviceProfile.fingerprint,
    });

    return {
      success: res?.success !== false,
      message: res?.message || 'OTP sent successfully.',
      otpToken: res?.otp_token || res?.otpToken || null,
      maskedMobile: res?.maskedMobile || maskMobile(mobile),
      resendSeconds: Number(res?.resendSeconds) || 0,
      case: res?.case || 'login',
      mobile,
      device: deviceProfile,
      proxyUsed: this.lastRequestMeta.proxyUsed,
    };
  }

  async verifyOtp({ otpToken, otp, device = null }) {
    if (!otpToken) {
      throw validationError('OTP session token is required. Please request OTP again.');
    }
    const cleanOtp = String(otp || '').trim();
    if (!/^\d{4,6}$/.test(cleanOtp)) {
      throw validationError('Please enter a valid 4 to 6 digit OTP.');
    }

    const deviceProfile =
      !this.shouldRotateFingerprintPerRequest() && device && device.fingerprint
        ? device
        : createDeviceProfile();

    const res = await this.request('/auth/otp/verify', {
      method: 'POST',
      headers: {
        ...ORIGIN_HEADERS,
        'User-Agent': deviceProfile.userAgent,
      },
      body: {
        otp_token: String(otpToken),
        otp: cleanOtp,
        device: sanitizeDeviceForPayload(deviceProfile),
      },
      timeoutMs: 12000,
      retries: 0,
      fingerprint: deviceProfile.fingerprint,
    });

    const hasToken = Boolean(res?.token);
    return {
      ...res,
      success: res?.success !== false,
      otpToken: res?.otp_token || res?.otpToken || String(otpToken),
      needsSignup: Boolean(res?.needsSignup || !hasToken),
      needsProfile: Boolean(res?.needsProfile),
      existing: Boolean(res?.existing || hasToken),
      device: deviceProfile,
      proxyUsed: this.lastRequestMeta.proxyUsed,
      setCookies: this.lastRequestMeta.setCookies || [],
    };
  }

  async registerCitizen({
    otpToken,
    name,
    surname = '',
    dateOfBirth,
    gender = 'MALE',
    districtId,
    talukaId,
    device = null,
    fingerprint = null,
  }) {
    if (!otpToken) throw validationError('OTP verification token is required.');
    const cleanName = String(name || '').trim();
    if (!cleanName) throw validationError('Full name is required.');
    if (!isValidDateYmd(dateOfBirth)) throw validationError('Valid Date of Birth (YYYY-MM-DD) is required.');
    const cleanGender = String(gender || 'MALE').toUpperCase();
    if (!['MALE', 'FEMALE', 'OTHER'].includes(cleanGender)) {
      throw validationError('Gender must be MALE, FEMALE, or OTHER.');
    }
    if (!Number(districtId) || !Number(talukaId)) {
      throw validationError('District and Taluka selection are required.');
    }

    const deviceProfile =
      !this.shouldRotateFingerprintPerRequest() && device && device.fingerprint
        ? device
        : createDeviceProfile();
    const res = await this.request('/auth/citizen/register', {
      method: 'POST',
      headers: {
        ...ORIGIN_HEADERS,
        'User-Agent': deviceProfile.userAgent,
      },
      body: {
        otp_token: String(otpToken),
        name: cleanName,
        surname: String(surname || '').trim(),
        dateOfBirth: String(dateOfBirth).trim(),
        gender: cleanGender,
        districtId: Number(districtId),
        talukaId: Number(talukaId),
        consentAccepted: true,
        consentVersion: 'v1',
        device: sanitizeDeviceForPayload(deviceProfile),
      },
      timeoutMs: 12000,
      retries: 0,
      fingerprint: deviceProfile.fingerprint,
    });

    return {
      ...res,
      device: deviceProfile,
      proxyUsed: this.lastRequestMeta.proxyUsed,
      setCookies: this.lastRequestMeta.setCookies || [],
    };
  }

  async registerRoster({
    otpToken,
    role = 'college',
    fullName,
    dateOfBirth,
    gender = 'MALE',
    grade = '',
    districtId,
    talukaId,
    instituteId,
    device = null,
    fingerprint = null,
  }) {
    const rawRole = String(role || '').trim().toLowerCase();
    const cleanRole = rawRole === 'school' ? 'student' : rawRole;
    if (!['student', 'college'].includes(cleanRole)) {
      throw validationError('Role must be "student" (School) or "college" (College).');
    }
    if (!otpToken) throw validationError('OTP verification token is required.');
    const cleanFullName = String(fullName || '').trim();
    if (!cleanFullName) throw validationError('Full name is required.');
    if (!isValidDateYmd(dateOfBirth)) throw validationError('Valid Date of Birth (YYYY-MM-DD) is required.');
    const cleanGender = String(gender || 'MALE').toUpperCase();
    if (!['MALE', 'FEMALE', 'OTHER'].includes(cleanGender)) {
      throw validationError('Gender must be MALE, FEMALE, or OTHER.');
    }
    if (!Number(districtId) || !Number(talukaId)) {
      throw validationError('District and Taluka selection are required.');
    }
    if (!Number(instituteId)) {
      throw validationError(cleanRole === 'college' ? 'Please select your College.' : 'Please select your School.');
    }
    const cleanGrade = String(grade || '').trim();
    if (cleanRole === 'student' && !['9', '10', '11', '12'].includes(cleanGrade)) {
      throw validationError('Please select a valid School Standard (9, 10, 11, or 12).');
    }

    const deviceProfile =
      !this.shouldRotateFingerprintPerRequest() && device && device.fingerprint
        ? device
        : createDeviceProfile();
    const payload = {
      otp_token: String(otpToken),
      role: cleanRole,
      fullName: cleanFullName,
      dateOfBirth: String(dateOfBirth).trim(),
      gender: cleanGender,
      ...(cleanRole === 'student' ? { grade: cleanGrade } : {}),
      districtId: Number(districtId),
      talukaId: Number(talukaId),
      instituteId: Number(instituteId),
      consentAccepted: true,
      consentVersion: 'v1',
      device: sanitizeDeviceForPayload(deviceProfile),
    };

    const res = await this.request('/auth/roster/register', {
      method: 'POST',
      headers: {
        ...ORIGIN_HEADERS,
        'User-Agent': deviceProfile.userAgent,
      },
      body: payload,
      timeoutMs: 12000,
      retries: 0,
      fingerprint: deviceProfile.fingerprint,
    });

    return {
      ...res,
      device: deviceProfile,
      proxyUsed: this.lastRequestMeta.proxyUsed,
      setCookies: this.lastRequestMeta.setCookies || [],
    };
  }

  async enrollDevice(token, device = null) {
    if (!token) return null;
    const deviceProfile =
      !this.shouldRotateFingerprintPerRequest() && device && device.fingerprint
        ? device
        : createDeviceProfile();
    try {
      return await this.request('/auth/device/enroll', {
        method: 'POST',
        token,
        headers: {
          ...ORIGIN_HEADERS,
          'User-Agent': deviceProfile.userAgent,
        },
        body: {
          device: {
            platform: deviceProfile.platform || 'web_desktop',
            deviceName: null,
            os: deviceProfile.os || 'Windows',
            osVersion: deviceProfile.osVersion || '10.0',
            browser: deviceProfile.browser || 'Chrome 136.0.0.0',
            appVersion: null,
            fingerprint: deviceProfile.fingerprint,
          },
        },
        timeoutMs: 6000,
        retries: 0,
        fingerprint: deviceProfile.fingerprint,
      });
    } catch {
      return null;
    }
  }

  async getDistricts(lang = 'en') {
    const ttlMs = 10 * 60 * 1000;
    if (this.districtsCache && Date.now() - this.districtsCacheAt < ttlMs) {
      return this.districtsCache;
    }
    try {
      const data = await this.request(`/geography/districts?lang=${encodeURIComponent(lang)}`, {
        timeoutMs: 6000,
        retries: 1,
      });
      if (data && Array.isArray(data.districts) && data.districts.length > 0) {
        this.districtsCache = data;
        this.districtsCacheAt = Date.now();
        return data;
      }
    } catch {
      // Fallback below
    }
    const fallback = loadBundledDistrictsFallback();
    this.districtsCache = fallback;
    this.districtsCacheAt = Date.now();
    return fallback;
  }

  async fetchPaginatedInstitutes(cacheKey, buildEndpoint) {
    const cached = this.instituteCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < 10 * 60 * 1000) {
      return cached.data;
    }

    const pageSize = 100;
    const first = await this.request(buildEndpoint(pageSize, 0), { timeoutMs: 8000, retries: 1 });
    const seen = new Map();
    const firstItems = Array.isArray(first?.items) ? first.items : [];
    for (const item of firstItems) {
      if (item && item.id != null) seen.set(item.id, item);
    }

    const total = Number(first?.total) || firstItems.length;
    if (first?.hasMore && firstItems.length > 0 && total > firstItems.length) {
      const step = Number(first?.limit) || firstItems.length || pageSize;
      const maxOffset = Math.min(total, 2000);
      const offsets = [];
      for (let off = firstItems.length; off < maxOffset; off += step) {
        offsets.push(off);
      }
      const rest = await Promise.allSettled(
        offsets.map((off) => this.request(buildEndpoint(step, off), { timeoutMs: 8000, retries: 1 }))
      );
      for (const r of rest) {
        if (r.status === 'fulfilled' && Array.isArray(r.value?.items)) {
          for (const item of r.value.items) {
            if (item && item.id != null) seen.set(item.id, item);
          }
        }
      }
    }

    const items = Array.from(seen.values()).sort((a, b) =>
      String(a.name || '').localeCompare(String(b.name || ''))
    );
    const result = { success: true, total, items };
    this.instituteCache.set(cacheKey, { ts: Date.now(), data: result });
    return result;
  }

  async getCollegesByDistrict(districtId) {
    const id = Number(districtId);
    if (!id) throw new Error('Valid districtId is required.');
    return this.fetchPaginatedInstitutes(
      `colleges:${id}`,
      (limit, offset) => `/geography/colleges?districtId=${encodeURIComponent(id)}&limit=${limit}&offset=${offset}`
    );
  }

  async getSchoolsByTaluka(districtId, talukaId) {
    const dId = Number(districtId);
    const tId = Number(talukaId);
    if (!dId || !tId) throw new Error('Valid districtId and talukaId are required.');
    return this.fetchPaginatedInstitutes(
      `schools:${dId}:${tId}`,
      (limit, offset) =>
        `/geography/schools?districtId=${encodeURIComponent(dId)}&talukaId=${encodeURIComponent(tId)}&limit=${limit}&offset=${offset}`
    );
  }

  async searchInstitutes(kind, query, limit = 40) {
    const cleanKind = kind === 'schools' ? 'schools' : 'colleges';
    const cleanQ = String(query || '').trim();
    if (!cleanQ) return { success: true, total: 0, hasMore: false, items: [] };
    const safeLimit = Math.min(Math.max(Number(limit) || 40, 1), 100);
    const cacheKey = `search:${cleanKind}:${cleanQ.toLowerCase()}:${safeLimit}`;
    const cached = this.instituteCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < 2 * 60 * 1000) {
      return cached.data;
    }

    const res = await this.request(
      `/geography/${cleanKind}/search?q=${encodeURIComponent(cleanQ)}&limit=${safeLimit}`,
      { timeoutMs: 8000, retries: 1 }
    );
    const items = Array.isArray(res?.items) ? res.items : [];
    const payload = {
      success: res?.success !== false,
      total: Number(res?.total) || items.length,
      hasMore: Boolean(res?.hasMore),
      items,
    };
    this.instituteCache.set(cacheKey, { ts: Date.now(), data: payload });
    return payload;
  }

  async getMe(token) {
    return this.request('/users/me', {
      method: 'GET',
      token,
      headers: QUIZ_ORIGIN_HEADERS,
      timeoutMs: 6000,
    });
  }

  async deleteAccount(token, { consentAccepted = false, consentVersion = 'delete-v1', verifyFirst = false } = {}) {
    if (!token) {
      throw validationError('Authorization token is required to delete the G3Q account.');
    }
    if (consentAccepted !== true) {
      throw validationError('Explicit delete consent (consentAccepted: true) is required.');
    }
    const jwt = decodeJwtPayload(token);
    if (jwt?.exp && Number(jwt.exp) * 1000 < Date.now()) {
      const err = new Error('Authorization token expired. Please verify OTP again before deleting the G3Q account.');
      err.status = 401;
      throw err;
    }

    const t0 = Date.now();
    const deviceProfile = createDeviceProfile();
    const profile = verifyFirst ? await this.getMe(token).catch(() => null) : null;

    let res = null;
    try {
      res = await this.request('/users/me', {
        method: 'DELETE',
        token,
        headers: {
          ...QUIZ_ORIGIN_HEADERS,
          'User-Agent': deviceProfile.userAgent,
        },
        body: {
          consentAccepted: true,
          consentVersion: String(consentVersion || 'delete-v1'),
        },
        timeoutMs: 8000,
        retries: 1,
        retryDelayMs: 100,
        fingerprint: deviceProfile.fingerprint,
      });
    } catch (err) {
      if (isDeletedAccountError(err)) {
        return {
          success: true,
          ok: true,
          alreadyGone: true,
          durationMs: Date.now() - t0,
          message: 'Account was already deleted on G3Q.',
          profile,
          proxyUsed: this.lastRequestMeta.proxyUsed,
        };
      }
      throw err;
    }

    if (res && (res.success === false || res.ok === false)) {
      const err = new Error(res.message || res.error || 'Failed to delete G3Q account.');
      err.status = 400;
      err.data = res;
      throw err;
    }

    return {
      success: true,
      ok: Boolean(res?.ok ?? true),
      alreadyGone: false,
      durationMs: Date.now() - t0,
      message: res?.message || 'Account deleted on G3Q. You can sign up again with the same number (max 3 deletes per number).',
      profile,
      proxyUsed: this.lastRequestMeta.proxyUsed,
    };
  }

  async getCurrentSession(token) {
    return this.request('/sessions/current', {
      method: 'GET',
      token,
      headers: QUIZ_ORIGIN_HEADERS,
      timeoutMs: 6000,
    });
  }

  async getSessionsList(token) {
    return this.request('/sessions', {
      method: 'GET',
      token,
      headers: QUIZ_ORIGIN_HEADERS,
      timeoutMs: 6000,
    });
  }

  async startSession(token, { language = 'en', deviceProfile = null, stickyProxyId = null } = {}) {
    const headers = {
      ...QUIZ_ORIGIN_HEADERS,
      ...(deviceProfile?.userAgent ? { 'User-Agent': deviceProfile.userAgent } : {}),
    };
    return this.request('/sessions', {
      method: 'POST',
      token,
      headers,
      body: { language },
      timeoutMs: 10000,
      retries: 1,
      stickyProxyId,
      fingerprint: deviceProfile?.fingerprint,
    });
  }

  async openSession(token, sessionId, { deviceProfile = null, stickyProxyId = null } = {}) {
    const headers = {
      ...QUIZ_ORIGIN_HEADERS,
      ...(deviceProfile?.userAgent ? { 'User-Agent': deviceProfile.userAgent } : {}),
    };
    return this.request(`/sessions/${encodeURIComponent(sessionId)}/open`, {
      method: 'POST',
      token,
      headers,
      timeoutMs: 8000,
      retries: 1,
      stickyProxyId,
      fingerprint: deviceProfile?.fingerprint,
    });
  }

  async getSession(token, sessionId, { deviceProfile = null, stickyProxyId = null } = {}) {
    const headers = {
      ...QUIZ_ORIGIN_HEADERS,
      ...(deviceProfile?.userAgent ? { 'User-Agent': deviceProfile.userAgent } : {}),
    };
    return this.request(`/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'GET',
      token,
      headers,
      timeoutMs: 8000,
      retries: 1,
      stickyProxyId,
      fingerprint: deviceProfile?.fingerprint,
    });
  }

  async nextQuestion(token, sessionId, { deviceProfile = null, stickyProxyId = null } = {}) {
    const headers = {
      ...QUIZ_ORIGIN_HEADERS,
      ...(deviceProfile?.userAgent ? { 'User-Agent': deviceProfile.userAgent } : {}),
    };
    return this.request(`/sessions/${encodeURIComponent(sessionId)}/next`, {
      method: 'POST',
      token,
      headers,
      timeoutMs: 8000,
      retries: 2,
      stickyProxyId,
      fingerprint: deviceProfile?.fingerprint,
    });
  }

  async saveQuestionProgress(token, sessionId, questionId, selectedAnswer, timeSpentMs, { deviceProfile = null, stickyProxyId = null } = {}) {
    const headers = {
      ...QUIZ_ORIGIN_HEADERS,
      ...(deviceProfile?.userAgent ? { 'User-Agent': deviceProfile.userAgent } : {}),
    };
    const payload = {
      selectedAnswer,
      timeSpentMs: Math.max(100, Math.round(Number(timeSpentMs) || 1000)),
    };

    const endpoint = `/sessions/${encodeURIComponent(sessionId)}/questions/${encodeURIComponent(questionId)}/progress`;
    try {
      return await this.request(endpoint, {
        method: 'POST',
        token,
        baseUrl: this.quizBaseUrl,
        headers,
        body: payload,
        timeoutMs: 6000,
        retries: 0,
        stickyProxyId,
        fingerprint: deviceProfile?.fingerprint,
      });
    } catch (err) {
      if (err.status && err.status >= 400 && err.status < 500) {
        throw err;
      }
      if (err.status === 502 || err.status === 503) {
        throw err;
      }
      return await this.request(endpoint, {
        method: 'POST',
        token,
        baseUrl: this.apiBaseUrl,
        headers,
        body: payload,
        timeoutMs: 8000,
        retries: 1,
        stickyProxyId,
        fingerprint: deviceProfile?.fingerprint,
      });
    }
  }

  async submitSession(token, sessionId, { answers, timings, startedAt, abandoned = false, deviceProfile = null, stickyProxyId = null }) {
    const headers = {
      ...QUIZ_ORIGIN_HEADERS,
      ...(deviceProfile?.userAgent ? { 'User-Agent': deviceProfile.userAgent } : {}),
    };
    return this.request(`/sessions/${encodeURIComponent(sessionId)}/submit`, {
      method: 'POST',
      token,
      headers,
      body: {
        answers,
        timings,
        startedAt,
        abandoned: Boolean(abandoned),
      },
      timeoutMs: 10000,
      retries: 1,
      stickyProxyId,
      fingerprint: deviceProfile?.fingerprint,
    });
  }

  async getSessionResult(token, sessionId, { deviceProfile = null, stickyProxyId = null } = {}) {
    const headers = {
      ...QUIZ_ORIGIN_HEADERS,
      ...(deviceProfile?.userAgent ? { 'User-Agent': deviceProfile.userAgent } : {}),
    };
    return this.request(`/sessions/${encodeURIComponent(sessionId)}/result`, {
      method: 'GET',
      token,
      headers,
      timeoutMs: 8000,
      retries: 1,
      stickyProxyId,
      fingerprint: deviceProfile?.fingerprint,
    });
  }
}

module.exports = {
  G3QClient,
  DEFAULT_API_BASE_URL,
  DEFAULT_QUIZ_BASE_URL,
  normalizeMobile,
  maskMobile,
  isValidMobile,
  isValidDateYmd,
  decodeJwtPayload,
  extractTokenFromInput,
  extractSetCookies,
  buildAccountCookieBundle,
  createDeviceProfile,
  sanitizeDeviceForPayload,
  isDeletedAccountError,
};
