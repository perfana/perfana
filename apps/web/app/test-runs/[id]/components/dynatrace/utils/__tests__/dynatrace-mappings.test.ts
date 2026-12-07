import { authenticatedFetch } from '@/lib/api';
import {
  buildEntityMappingsPath,
  fetchWorkloadDynatraceMappings,
  hasAnyDynatraceMapping,
  hasDynatraceServiceMapping,
} from '../dynatrace-mappings';

jest.mock('@/lib/api', () => ({ authenticatedFetch: jest.fn() }));
const mockFetch = authenticatedFetch as jest.MockedFunction<typeof authenticatedFetch>;

const ok = (body: unknown) => ({ ok: true, json: async () => body }) as unknown as Response;
const fail = () => ({ ok: false, json: async () => ({}) }) as unknown as Response;

const scope = { system_under_test_id: 'sys-1', test_environment: 'acc', workload: 'load' };
const HOST = { entityType: 'HOST' };
const SERVICE = { entityType: 'SERVICE' };

describe('the two "configured" predicates', () => {
  it('shows the card for any mapping, host or service', () => {
    expect(hasAnyDynatraceMapping([HOST])).toBe(true);
    expect(hasAnyDynatraceMapping([SERVICE])).toBe(true);
    expect(hasAnyDynatraceMapping([])).toBe(false);
    expect(hasAnyDynatraceMapping(undefined)).toBe(false);
  });

  it('offers "View in Dynatrace" only when a service is mapped', () => {
    expect(hasDynatraceServiceMapping([HOST])).toBe(false);
    expect(hasDynatraceServiceMapping([HOST, SERVICE])).toBe(true);
    expect(hasDynatraceServiceMapping(null)).toBe(false);
  });

  it('never offers the drill-down where the card would be hidden', () => {
    for (const set of [[], [HOST], [SERVICE], [HOST, SERVICE]]) {
      if (hasDynatraceServiceMapping(set)) expect(hasAnyDynatraceMapping(set)).toBe(true);
    }
  });
});

describe('buildEntityMappingsPath', () => {
  it('encodes every scope value', () => {
    const path = buildEntityMappingsPath({
      system_under_test_id: 'sys/1',
      test_environment: 'acc & test',
      workload: 'load#1?x=y',
    })!;
    expect(path.startsWith('/dynatrace/entities/mappings?')).toBe(true);
    expect(path).not.toContain('#');
    const params = new URLSearchParams(path.split('?')[1]);
    expect(params.get('systemId')).toBe('sys/1');
    expect(params.get('environment')).toBe('acc & test');
    expect(params.get('workload')).toBe('load#1?x=y');
  });

  it('omits an empty environment or workload rather than sending it blank', () => {
    const params = new URLSearchParams(
      buildEntityMappingsPath({ system_under_test_id: 'sys-1', test_environment: '', workload: undefined })!.split('?')[1],
    );
    expect(params.has('environment')).toBe(false);
    expect(params.has('workload')).toBe(false);
  });

  // The endpoint returns EVERY mapping when systemId is absent.
  it('refuses to build an unscoped query', () => {
    expect(buildEntityMappingsPath({ system_under_test_id: '' })).toBeNull();
  });
});

describe('fetchWorkloadDynatraceMappings', () => {
  beforeEach(() => mockFetch.mockReset());

  it('returns configs and the workload mappings', async () => {
    mockFetch.mockImplementation(async (url: string) =>
      url === '/dynatrace' ? ok([{ id: 'c1' }]) : ok([SERVICE]));
    await expect(fetchWorkloadDynatraceMappings(scope)).resolves.toEqual({
      configs: [{ id: 'c1' }],
      mappings: [SERVICE],
    });
  });

  it('drops mappings when the organization has no connection', async () => {
    mockFetch.mockImplementation(async (url: string) => (url === '/dynatrace' ? ok([]) : ok([SERVICE])));
    await expect(fetchWorkloadDynatraceMappings(scope)).resolves.toEqual({ configs: [], mappings: [] });
  });

  it('throws when the mappings read fails, instead of reporting "nothing mapped"', async () => {
    mockFetch.mockImplementation(async (url: string) => (url === '/dynatrace' ? ok([{ id: 'c1' }]) : fail()));
    await expect(fetchWorkloadDynatraceMappings(scope)).rejects.toThrow(/entity mappings/);
  });

  it('throws when the connection list fails', async () => {
    mockFetch.mockResolvedValue(fail());
    await expect(fetchWorkloadDynatraceMappings(scope)).rejects.toThrow(/configurations/);
  });

  it('does not ask for mappings without a system id', async () => {
    mockFetch.mockResolvedValue(ok([{ id: 'c1' }]));
    await expect(fetchWorkloadDynatraceMappings({ system_under_test_id: '' })).resolves.toEqual({
      configs: [{ id: 'c1' }],
      mappings: [],
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});
