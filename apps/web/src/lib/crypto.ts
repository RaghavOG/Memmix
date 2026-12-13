import crypto from 'node:crypto';

const globalForKey = globalThis as typeof globalThis & { __memmixMasterKey?: Buffer };

function getMasterKey(): Buffer {
  if (!globalForKey.__memmixMasterKey) {
    const raw = process.env.MEMMIX_MASTER_KEY || process.env.MEMMIX_COOKIE_SECRET;
    if (!raw) {
      if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
        throw new Error('MEMMIX_MASTER_KEY (32+ bytes) must be set in production.');
      }
      // Local dev deterministic fallback warning-free for testing only
      globalForKey.__memmixMasterKey = crypto.scryptSync('memmix-local-dev-master-key', 'memmix-dev-salt', 32);
    } else {
      globalForKey.__memmixMasterKey = crypto.scryptSync(raw, 'memmix-master-kdf-v1', 32);
    }
  }
  return globalForKey.__memmixMasterKey;
}

function derivePerRecordKey(salt: Buffer, userId: string, connectionId: string): Buffer {
  const master = getMasterKey();
  const info = Buffer.from(`memmix:conn:v1:${userId}:${connectionId}`, 'utf8');
  return Buffer.from(crypto.hkdfSync('sha256', master, salt, info, 32));
}

export interface EncryptedBlob {
  encryptedPayload: string;
  iv: string;
  authTag: string;
  keySalt: string;
  keyVersion: number;
}

/**
 * Encrypts a user's storage credentials using a per-record HKDF-derived key + AES-256-GCM
 * with Additional Authenticated Data (AAD) bound to (userId, connectionId).
 */
export function encryptUserCredential(plaintextJson: string, userId: string, connectionId: string): EncryptedBlob {
  const salt = crypto.randomBytes(16);
  const key = derivePerRecordKey(salt, userId, connectionId);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`${userId}:${connectionId}`, 'utf8'));

  const encrypted = Buffer.concat([cipher.update(plaintextJson, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    encryptedPayload: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    keySalt: salt.toString('base64'),
    keyVersion: 1,
  };
}

export function decryptUserCredential(blob: EncryptedBlob, userId: string, connectionId: string): string {
  const salt = Buffer.from(blob.keySalt, 'base64');
  const key = derivePerRecordKey(salt, userId, connectionId);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(blob.iv, 'base64'));
  decipher.setAAD(Buffer.from(`${userId}:${connectionId}`, 'utf8'));
  decipher.setAuthTag(Buffer.from(blob.authTag, 'base64'));

  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(blob.encryptedPayload, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$16384$8$1$${salt}$${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, nStr, rStr, pStr, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64, {
    N: Number(nStr),
    r: Number(rStr),
    p: Number(pStr),
  });
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function maskSecretUri(uri: string): string {
  try {
    const u = new URL(uri);
    if (u.password) u.password = '****';
    return u.toString();
  } catch {
    return '****';
  }
}
