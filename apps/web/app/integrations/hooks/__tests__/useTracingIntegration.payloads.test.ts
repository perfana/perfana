// Value: protects=the tracing edit dialog's credential contract (blank secret keeps the stored one, remove sends apiKey '', useProxy survives an edit); fails_when=a blank secret is sent or the remove flag is dropped; seam=none (pure builder)
import { buildTracingUpdatePayload } from '../useTracingIntegration';
import type { CreateTracingInstanceFormData } from '@/lib/validations';

const base: CreateTracingInstanceFormData = {
  label: 'Tempo',
  tracingUrl: 'https://grafana.example.com',
  tracingApiUrl: 'https://grafana.example.com/api/datasources/proxy/uid/tempo',
  tracingUi: 'tempo',
  tracingIframeAllowed: false,
  useProxy: true,
  apiKey: '',
  clearApiKey: false,
  username: '',
  password: '',
  clearPassword: false,
};

describe('buildTracingUpdatePayload', () => {
  it('omits blank secrets so the stored ones are kept, and keeps useProxy', () => {
    const p = buildTracingUpdatePayload(base);
    expect(p).not.toHaveProperty('apiKey');
    expect(p).not.toHaveProperty('password');
    expect(p.useProxy).toBe(true);
  });

  it('sends typed secrets', () => {
    const p = buildTracingUpdatePayload({ ...base, apiKey: 'glsa_x', password: 'pw', username: 'u' });
    expect(p).toEqual(expect.objectContaining({ apiKey: 'glsa_x', password: 'pw', username: 'u' }));
  });

  it("sends apiKey '' to remove the stored key, even if one was typed", () => {
    expect(buildTracingUpdatePayload({ ...base, clearApiKey: true, apiKey: 'typed' }).apiKey).toBe('');
  });

  it("sends password '' to remove the stored password, even if one was typed", () => {
    expect(buildTracingUpdatePayload({ ...base, clearPassword: true, password: 'typed' }).password).toBe('');
  });
});
