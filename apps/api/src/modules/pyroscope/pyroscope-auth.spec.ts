import { pyroscopeAuthHeaders, pyroscopeServerUrl } from './pyroscope-auth';

describe('pyroscopeAuthHeaders', () => {
  it('builds a Basic header from username and password', () => {
    expect(pyroscopeAuthHeaders({ username: '123456', password: 'glc_token' })).toEqual({
      Authorization: `Basic ${Buffer.from('123456:glc_token').toString('base64')}`,
    });
  });

  it('sends nothing unless both are set', () => {
    expect(pyroscopeAuthHeaders({ username: 'u' })).toEqual({});
    expect(pyroscopeAuthHeaders({ password: 'p' })).toEqual({});
    expect(pyroscopeAuthHeaders({ username: '', password: '' })).toEqual({});
    expect(pyroscopeAuthHeaders(null)).toEqual({});
  });
});

describe('pyroscopeServerUrl', () => {
  it('prefers the backend URL and strips trailing slashes', () => {
    expect(pyroscopeServerUrl({ backendUrl: 'http://api:4040/', pyroscopeUrl: 'https://ui' })).toBe('http://api:4040');
    expect(pyroscopeServerUrl({ backendUrl: null, pyroscopeUrl: 'https://ui/' })).toBe('https://ui');
    expect(pyroscopeServerUrl({ backendUrl: '', pyroscopeUrl: 'https://ui' })).toBe('https://ui');
  });
});
