import type { OTelTrace } from '../../../tempo/dto/tempo.dto';
import { SamplerAnalyzer } from './sampler.analyzer';

const trace = (attribute: string): OTelTrace =>
  ({ spans: [{ attributes: { [attribute]: 'S|T|put' } }] }) as unknown as OTelTrace;

describe('SamplerAnalyzer.groupTracesBySampler', () => {
  it.each([
    ['the default name', 'perfana-request-name', undefined],
    ['the configured name', 'messaging.header.perfana_request_name', 'messaging.header.perfana_request_name'],
    ['its Elastic APM label', 'messaging_header_perfana_request_name', 'messaging.header.perfana_request_name'],
    // parseElasticTrace renames the default label, also when that same name is configured by hand
    ['the renamed Elastic default', 'perfana-request-name', 'http.request.header.perfana-request-name'],
  ])('reads the sampler from %s', (_case, stored, configured) => {
    expect([...new SamplerAnalyzer().groupTracesBySampler([trace(stored)], configured).keys()]).toEqual(['put']);
  });

  it('ignores a trace without the attribute', () => {
    expect(new SamplerAnalyzer().groupTracesBySampler([trace('other')]).size).toBe(0);
  });
});
