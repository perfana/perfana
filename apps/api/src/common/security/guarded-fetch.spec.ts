import { createServer, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { guardedFetch, guardRefusal, refusedIntegrationUrl } from './guarded-fetch';

describe('refusedIntegrationUrl', () => {
  it.each(['http://127.0.0.1:8080', 'http://10.1.2.3', 'http://[::1]', 'http://169.254.169.254', 'http://metadata.google.internal', 'ftp://jira.example.com', 'https://u:p@jira.example.com', 'https://jira.example.com/?a=1', 'nonsense'])(
    'refuses %s', (url) => expect(refusedIntegrationUrl(url, [])).not.toBeNull());

  it('allows a public host, a listed internal address, and never a listed metadata address', () => {
    expect(refusedIntegrationUrl('https://acme.atlassian.net', [])).toBeNull();
    expect(refusedIntegrationUrl('http://10.1.2.3/jira', ['10.1.2.3'])).toBeNull();
    expect(refusedIntegrationUrl('http://169.254.169.254', ['169.254.169.254'])).not.toBeNull();
  });
});

describe('guardedFetch', () => {
  let server: Server;
  let url: string;
  const before = process.env.INTEGRATION_ALLOWED_HOSTS;
  beforeAll(async () => {
    server = createServer((_req, res) => res.end('hit'));
    await new Promise<void>((r) => server.listen(0, () => r()));
    url = `http://localhost:${(server.address() as AddressInfo).port}/`;
  });
  afterAll(() => {
    if (before === undefined) delete process.env.INTEGRATION_ALLOWED_HOSTS;
    else process.env.INTEGRATION_ALLOWED_HOSTS = before;
    server.close();
  });

  it('refuses a name that resolves to an internal address, and says which setting allows it', async () => {
    delete process.env.INTEGRATION_ALLOWED_HOSTS;
    const err = await guardedFetch()(url).then(() => null, (e: unknown) => e);
    expect(guardRefusal(err, url)).toMatch(/localhost is a private or internal address.*INTEGRATION_ALLOWED_HOSTS/);
  });

  it('reaches it once the operator lists the host', async () => {
    process.env.INTEGRATION_ALLOWED_HOSTS = 'localhost';
    expect(await (await guardedFetch()(url)).text()).toBe('hit');
  });
});
