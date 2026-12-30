'use strict';

const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

function resolveEnvKey(rawKey) {
  const clean = String(rawKey || '').trim();
  if (!clean) return null;
  if (/^[a-f0-9]{64}$/i.test(clean)) {
    return Buffer.from(clean, 'hex');
  }
  return crypto.createHash('sha256').update(clean).digest();
}

/**
 * Local-only AES-256-GCM vault for encrypting sensitive runtime files (proxies, tokens)
 * at rest without using any machine/OS identifiers.
 * Supports QM_VAULT_KEY env var for stateless key management in production deployments.
 */
function createVault(dataDir, options = {}) {
  const dir = path.resolve(dataDir);
  const keyPath = path.join(dir, '.qm.key');
  const explicitKey = resolveEnvKey(options.encryptionKey ?? process.env.QM_VAULT_KEY);

  function getOrCreateKeySync() {
    if (explicitKey) {
      return explicitKey;
    }
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(keyPath)) {
      const hex = fs.readFileSync(keyPath, 'utf8').trim();
      if (/^[a-f0-9]{64}$/i.test(hex)) {
        return Buffer.from(hex, 'hex');
      }
    }
    const key = crypto.randomBytes(32);
    fs.writeFileSync(keyPath, key.toString('hex') + '\n', { encoding: 'utf8', mode: 0o600 });
    return key;
  }

  function encryptObject(obj) {
    const key = getOrCreateKeySync();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const plaintext = JSON.stringify(obj);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      v: 1,
      alg: 'aes-256-gcm',
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      data: encrypted.toString('base64'),
    };
  }

  function decryptObject(envelope, fallbackValue = null) {
    if (!envelope || typeof envelope !== 'object') return fallbackValue;
    if (envelope.v !== 1 || !envelope.iv || !envelope.tag || !envelope.data) {
      return fallbackValue;
    }
    try {
      const key = getOrCreateKeySync();
      const iv = Buffer.from(envelope.iv, 'base64');
      const tag = Buffer.from(envelope.tag, 'base64');
      const data = Buffer.from(envelope.data, 'base64');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const decrypted = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
      return JSON.parse(decrypted);
    } catch {
      return fallbackValue;
    }
  }

  async function readEncryptedJson(filePath, fallbackValue) {
    try {
      const raw = await fsp.readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && parsed.v === 1 && parsed.alg === 'aes-256-gcm') {
        return decryptObject(parsed, fallbackValue);
      }
      return parsed ?? fallbackValue;
    } catch (err) {
      if (err.code === 'ENOENT') return fallbackValue;
      return fallbackValue;
    }
  }

  async function writeEncryptedJson(filePath, obj, atomicWriteFn) {
    const envelope = encryptObject(obj);
    const content = JSON.stringify(envelope, null, 2);
    if (typeof atomicWriteFn === 'function') {
      await atomicWriteFn(filePath, content);
    } else {
      await fsp.mkdir(path.dirname(filePath), { recursive: true });
      await fsp.writeFile(filePath, content, { encoding: 'utf8', mode: 0o600 });
    }
  }

  function hashIdentifier(rawValue) {
    const clean = String(rawValue || '').trim();
    if (!clean) return null;
    const key = getOrCreateKeySync();
    return crypto.createHmac('sha256', key).update(clean).digest('hex').slice(0, 24);
  }

  return {
    keyPath,
    encryptObject,
    decryptObject,
    readEncryptedJson,
    writeEncryptedJson,
    hashIdentifier,
  };
}

module.exports = {
  createVault,
};
