import type { TracingService } from '@perfana/shared';
import { tracingServicesForRun } from './tracing-services-for-run';

const service = (id: string, testEnvironment: string | null, workload: string | null) =>
  ({ id, testEnvironment, workload }) as unknown as TracingService;

describe('tracingServicesForRun', () => {
  it('puts the most specific level first and drops other environments and workloads', () => {
    const all = [
      service('system', null, null),
      service('env', 'acc', null),
      service('other-env', 'prod', null),
      service('workload', 'acc', 'loadTest'),
      service('other-workload', 'acc', 'stressTest'),
    ];

    expect(tracingServicesForRun(all, { testEnvironment: 'acc', workload: 'loadTest' }).map((ts) => ts.id))
      .toEqual(['workload', 'env', 'system']);
  });
});
