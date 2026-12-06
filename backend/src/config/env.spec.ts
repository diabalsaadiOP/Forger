import { validateEnv } from './env.js';

const valid = {
  DATABASE_URL: 'postgresql://user:s3cret@host/db',
  NEO4J_URI: 'neo4j+s://x.databases.neo4j.io',
  NEO4J_USERNAME: 'neo4j',
  NEO4J_PASSWORD: 'pw',
  NEO4J_DATABASE: 'neo4j',
};

describe('validateEnv', () => {
  it('applies defaults and coerces PORT', () => {
    const env = validateEnv({ ...valid, PORT: '4101' });
    expect(env.PORT).toBe(4101);
    expect(validateEnv(valid).CORS_ORIGIN).toBe('http://localhost:3000');
  });

  it('names a missing key', () => {
    const { DATABASE_URL: _omit, ...rest } = valid;
    expect(() => validateEnv(rest)).toThrow(/DATABASE_URL/);
  });

  it('never leaks a value', () => {
    try {
      validateEnv({ ...valid, DATABASE_URL: 'not-a-url-s3cret' });
      expect.unreachable();
    } catch (e) {
      expect(String(e)).toContain('DATABASE_URL');
      expect(String(e)).not.toContain('s3cret');
    }
  });
});
