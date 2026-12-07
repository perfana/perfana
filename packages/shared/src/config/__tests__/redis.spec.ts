import { resolveRedisConnection, redactRedisUrl } from '../redis';

describe('resolveRedisConnection', () => {
  it('defaults to 127.0.0.1:6379, no password, db 0', () => {
    const r = resolveRedisConnection({});
    expect(r).toMatchObject({ host: '127.0.0.1', port: 6379, password: undefined, db: 0, tls: false, source: 'REDIS_HOST' });
    expect(r.url).toBe('redis://127.0.0.1:6379');
  });

  it('builds a URL from the parts, password and db included', () => {
    const r = resolveRedisConnection({ REDIS_HOST: 'redis', REDIS_PORT: '6380', REDIS_PASSWORD: 'p@ss/w', REDIS_DB: '2' });
    expect(r).toMatchObject({ host: 'redis', port: 6380, password: 'p@ss/w', db: 2, source: 'REDIS_HOST' });
    expect(r.url).toBe('redis://:p%40ss%2Fw@redis:6380/2');
    expect(new URL(r.url).password).toBe('p%40ss%2Fw');
  });

  it('treats a blank REDIS_PASSWORD (the API schema default) as no password', () => {
    expect(resolveRedisConnection({ REDIS_PASSWORD: '' }).password).toBeUndefined();
    expect(resolveRedisConnection({ REDIS_URL: 'redis://r:1', REDIS_PASSWORD: '  ' }).url).toBe('redis://r:1');
  });

  it('prefers REDIS_URL over the parts', () => {
    const r = resolveRedisConnection({ REDIS_URL: 'redis://cache:6390', REDIS_HOST: 'other', REDIS_PORT: '1' });
    expect(r).toMatchObject({ host: 'cache', port: 6390, source: 'REDIS_URL' });
  });

  it('adds REDIS_PASSWORD to a REDIS_URL that carries none', () => {
    const r = resolveRedisConnection({ REDIS_URL: 'redis://cache:6379', REDIS_PASSWORD: 'secret' });
    expect(r.password).toBe('secret');
    expect(r.url).toBe('redis://:secret@cache:6379');
  });

  it("keeps a REDIS_URL's own credentials and database over the env parts", () => {
    const r = resolveRedisConnection({ REDIS_URL: 'rediss://alice:own%21@cache:6379/3', REDIS_PASSWORD: 'x', REDIS_DB: '5' });
    expect(r).toMatchObject({ username: 'alice', password: 'own!', db: 3, tls: true });
    expect(r.url).toBe('rediss://alice:own!@cache:6379/3');
  });

  it('uses REDIS_DB when REDIS_URL names no database', () => {
    expect(resolveRedisConnection({ REDIS_URL: 'redis://cache', REDIS_DB: '4' })).toMatchObject({ port: 6379, db: 4 });
  });

  it('refuses a malformed REDIS_URL without echoing it', () => {
    expect(() => resolveRedisConnection({ REDIS_URL: 'not a url :secret' })).toThrow(/not a valid URL/);
    expect(() => resolveRedisConnection({ REDIS_URL: 'not a url :secret' })).not.toThrow(/secret/);
    expect(() => resolveRedisConnection({ REDIS_URL: 'http://cache:6379' })).toThrow(/redis:\/\/ or rediss:\/\//);
    // A raw '%' in the password passes new URL() but not decodeURIComponent.
    expect(() => resolveRedisConnection({ REDIS_URL: 'redis://:p%ss@cache:6379' })).toThrow(/REDIS_URL is not a valid URL/);
    expect(() => resolveRedisConnection({ REDIS_URL: 'redis://:p%ss@cache:6379' })).not.toThrow(/p%ss/);
  });
});

describe('redactRedisUrl', () => {
  it('masks credentials', () => {
    expect(redactRedisUrl('redis://:secret@cache:6379')).toBe('redis://***@cache:6379');
    expect(redactRedisUrl('redis://cache:6379')).toBe('redis://cache:6379');
  });
});
