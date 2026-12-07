import { decrypt, encrypt } from './secret-box.js';

const SECRET = 'unit-test-secret-unit-test-secret-0123456789';
const flip = (s: string) => (s[0] === 'A' ? 'B' : 'A') + s.slice(1);

describe('secret-box', () => {
  it('round-trips, including empty, unicode and very long values', () => {
    for (const v of ['ghp_abc-123_XYZ', '', 'héllo ✓', 'x'.repeat(200_000)]) expect(decrypt(encrypt(v, SECRET), SECRET)).toBe(v);
  });

  it('encrypts the same text differently each time and never stores the plaintext', () => {
    const a = encrypt('ghp_recognisable', SECRET);
    expect(a).not.toBe(encrypt('ghp_recognisable', SECRET));
    expect(a).not.toContain('ghp_recognisable');
    expect(a.startsWith('v1:')).toBe(true);
  });

  it.each([
    ['ciphertext', 3],
    ['tag', 2],
    ['nonce', 1],
  ])('rejects a tampered %s with a generic error', (_n, i) => {
    const p = encrypt('secret-value', SECRET).split(':');
    p[i] = flip(p[i]!);
    expect(() => decrypt(p.join(':'), SECRET)).toThrow('Could not decrypt the stored value.');
  });

  it.each(['v2', 'v0', ''])('rejects version %j', (v) => {
    expect(() => decrypt(`${v}:${encrypt('x', SECRET).split(':').slice(1).join(':')}`, SECRET)).toThrow('Could not decrypt');
  });

  it.each(['', 'v1', 'v1:a:b', 'not a blob', 'v1:a:b:c:d'])('rejects malformed %j', (b) => {
    expect(() => decrypt(b, SECRET)).toThrow('Could not decrypt');
  });

  it('fails with a different secret, and the error never contains the input', () => {
    const blob = encrypt('ghp_marker', SECRET);
    try {
      decrypt(blob, `${SECRET}-other`);
      expect.unreachable();
    } catch (e) {
      expect(String(e)).not.toContain('ghp_marker');
      expect(String(e)).not.toContain(blob);
    }
  });
});
