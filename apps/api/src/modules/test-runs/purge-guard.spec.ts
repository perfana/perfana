import { ConflictException } from '@nestjs/common';
import { assertNotPurged, purgedFamily } from './purge-guard';

describe('purge-guard', () => {
  const at = new Date('2026-11-20T05:00:00Z');

  it('passes a run that keeps its raw data', () => {
    expect(purgedFamily({})).toBeNull();
    expect(() => assertNotPurged({ testRunId: 'r1' }, 'reported on')).not.toThrow();
  });

  it('refuses a samples-purged run with a 409 naming the date and what is kept', () => {
    expect(() => assertNotPurged({ testRunId: 'r1', samplesPurgedAt: at }, 'reported on')).toThrow(
      new ConflictException(
        'Test run r1 cannot be reported on: its raw samples were removed by data retention on 2026-11-20. ' +
          'Its stored statistics, SLO results and reports are kept.',
      ),
    );
  });

  it('names the metric family for a metrics-purged run', () => {
    expect(() => assertNotPurged({ testRunId: 'r1', metricsPurgedAt: at }, 'previewed')).toThrow(/raw metric series/);
  });

  it('ignores a family the caller did not ask about', () => {
    expect(purgedFamily({ samplesPurgedAt: at }, ['metrics'])).toBeNull();
    expect(purgedFamily({ metricsPurgedAt: at }, ['metrics'])).toEqual({ family: 'metrics', at });
  });
});
