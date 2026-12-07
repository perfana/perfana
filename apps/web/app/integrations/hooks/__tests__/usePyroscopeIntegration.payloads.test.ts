// Value: protects=the Pyroscope dialog's credential contract (blank password on edit keeps the stored one, clearing the
// username removes the login, the backend URL is sent on create and clearable on edit) and Test Connection on edit
// reusing the stored password via instanceId; fails_when=a blank password is sent as '' (clearing it), the backend URL is
// dropped on create again, or the edit test omits instanceId; seam=none (pure builders); no_claim=the API honouring them
import { buildCreatePayload, buildUpdatePayload, buildTestPayload } from '../usePyroscopeIntegration';
import type { PyroscopeInstance } from '@/lib/pyroscope';

const form = (over: Record<string, unknown> = {}) => ({
  label: 'P',
  pyroscopeUrl: 'https://pyro.example.com',
  backendUrl: '',
  pyroscopeStandAlone: false,
  useProxy: false,
  username: '',
  password: '',
  ...over,
});

const stored = { id: 'pi-1', hasPassword: true, username: 'svc' } as PyroscopeInstance;

describe('Pyroscope payload builders', () => {
  it('create sends the backend URL and credentials, and no credential keys when blank', () => {
    expect(buildCreatePayload(form({ backendUrl: 'http://api:4040', username: ' svc ', password: 'pw' }), 'org-1')).toEqual({
      label: 'P', pyroscopeUrl: 'https://pyro.example.com', backendUrl: 'http://api:4040',
      pyroscopeStandAlone: false, useProxy: false, username: 'svc', password: 'pw', organizationId: 'org-1',
    });
    const blank = buildCreatePayload(form());
    expect(blank).not.toHaveProperty('username');
    expect(blank).not.toHaveProperty('password');
    expect(blank).not.toHaveProperty('backendUrl');
  });

  it('update leaves the password out when the field is blank, so the stored one is kept', () => {
    const p = buildUpdatePayload(form({ username: 'svc' }));
    expect(p).toEqual(expect.objectContaining({ username: 'svc', backendUrl: null }));
    expect(p).not.toHaveProperty('password');
  });

  it('update with a cleared username removes the login entirely', () => {
    expect(buildUpdatePayload(form({ username: '', password: 'ignored' }))).toEqual(
      expect.objectContaining({ username: null, password: null }),
    );
  });

  it('a test on edit names the instance and leaves a blank password out', () => {
    const p = buildTestPayload(form({ username: 'svc' }), stored, 'org-1');
    expect(p).toEqual(expect.objectContaining({ instanceId: 'pi-1', username: 'svc' }));
    expect(p).not.toHaveProperty('password');
    expect(p).not.toHaveProperty('organizationId');
  });

  it('a test while adding sends what was typed and the organization for the proxy', () => {
    expect(buildTestPayload(form({ username: 'svc', password: 'pw', useProxy: true }), null, 'org-1')).toEqual({
      pyroscopeUrl: 'https://pyro.example.com', useProxy: true, username: 'svc', password: 'pw', organizationId: 'org-1',
    });
  });
});
