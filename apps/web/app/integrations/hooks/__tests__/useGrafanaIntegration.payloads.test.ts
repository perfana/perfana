// Value: protects=the Grafana edit dialog's credential contract (blank secret keeps the stored one; "remove the
// stored API key" sends apiKey '' so the instance falls back to username/password); fails_when=a blank API key or
// password is sent (clearing a working credential), or the remove flag is dropped/sent to the API; seam=none (pure
// builder); no_claim=the API storing '' as "no key" (grafanaAuthHeader's own spec covers that)
import { buildGrafanaUpdatePayload } from '../useGrafanaIntegration';

const form = (over: Record<string, unknown> = {}) => ({
  label: 'G',
  clientUrl: 'https://grafana.example.com',
  serverUrl: '',
  orgId: '1',
  apiKey: '',
  username: 'svc',
  password: '',
  snapshotInstance: false,
  useProxy: false,
  ...over,
});

describe('buildGrafanaUpdatePayload', () => {
  it('leaves blank secrets out, so the stored ones are kept', () => {
    const p = buildGrafanaUpdatePayload(form());
    expect(p).not.toHaveProperty('apiKey');
    expect(p).not.toHaveProperty('password');
    expect(p).toMatchObject({ username: 'svc' });
  });

  it('sends a typed API key and password', () => {
    expect(buildGrafanaUpdatePayload(form({ apiKey: 'glsa_x', password: 'pw' }))).toMatchObject({ apiKey: 'glsa_x', password: 'pw' });
  });

  it('removing the stored key sends an empty apiKey, even if something was typed, and never the flag itself', () => {
    const p = buildGrafanaUpdatePayload(form({ clearApiKey: true, apiKey: 'autofilled' }));
    expect(p.apiKey).toBe('');
    expect(p).not.toHaveProperty('clearApiKey');
  });
});
