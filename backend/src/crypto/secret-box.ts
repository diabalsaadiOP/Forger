import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

// AES-256-GCM. The key is derived from FORGER_SECRET with HKDF-SHA256 (never the raw secret).
// Stored form: `v1:<nonce>:<tag>:<ciphertext>`, each part base64url.
const VERSION = 'v1';
const INFO = 'forger/secret-box/v1';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

const key = (secret: string): Buffer => Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), INFO, 32));

export function encrypt(plain: string, secret: string): string {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key(secret), nonce);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [VERSION, nonce.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join(':');
}

/** Throws a generic error (never the input) when the blob is malformed, tampered with, or the secret is wrong. */
export function decrypt(blob: string, secret: string): string {
  const parts = blob.split(':');
  const [version, nonce, tag, ct] = parts;
  try {
    if (parts.length !== 4 || version !== VERSION) throw new Error();
    const n = Buffer.from(nonce!, 'base64url');
    const t = Buffer.from(tag!, 'base64url');
    if (n.length !== NONCE_BYTES || t.length !== TAG_BYTES) throw new Error();
    const decipher = createDecipheriv('aes-256-gcm', key(secret), n);
    decipher.setAuthTag(t);
    return Buffer.concat([decipher.update(Buffer.from(ct!, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('Could not decrypt the stored value.');
  }
}
