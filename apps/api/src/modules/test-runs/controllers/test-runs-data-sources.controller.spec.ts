/**
 * Value: protects=input parsing on the trace routes GET /test-runs/:id/traces/summary and /traces/compare;
 * fails_when=a missing filter, a loose or inverted window, or a missing baseline reaches the service (a loose
 * bound becomes a window from 1 January, an inverted one an empty or upstream-error answer); why_new=the trace
 * routes were added without controller coverage; seam=none;
 * no_claim=does not cover the access gate (test-runs-data-sources.service.spec.ts covers that).
 */
import { BadRequestException } from '@nestjs/common';
import { TestRunsDataSourcesController } from './test-runs-data-sources.controller';

describe('TestRunsDataSourcesController trace routes', () => {
  const ctx = { userId: 'user-1', roles: ['user'] } as any;
  const full = { service: 'checkout', scenario: 'Checkout', transaction: 'T04' };

  let svc: { getTraceSummary: jest.Mock; compareRunTraces: jest.Mock };
  let controller: TestRunsDataSourcesController;

  beforeEach(() => {
    svc = {
      getTraceSummary: jest.fn().mockResolvedValue({ totalCount: 0 }),
      compareRunTraces: jest.fn().mockResolvedValue({}),
    };
    controller = new TestRunsDataSourcesController(svc as any);
  });

  const summary = (q: Record<string, string | undefined>) =>
    controller.getTraceSummary('run-1', ctx, q.service, q.scenario, q.transaction, q.sampler, q.startTime, q.endTime);

  describe('getTraceSummary', () => {
    it.each([
      ['service', { scenario: 'Checkout', transaction: 'T04' }],
      ['scenario', { service: 'checkout', transaction: 'T04' }],
      ['transaction', { service: 'checkout', scenario: 'Checkout' }],
    ])('refuses a missing %s without calling the service', async (_name, q) => {
      await expect(summary(q)).rejects.toBeInstanceOf(BadRequestException);
      expect(svc.getTraceSummary).not.toHaveBeenCalled();
    });

    it('treats an empty sampler as absent and leaves both bounds to the run', async () => {
      await summary({ ...full, sampler: '' });
      expect(svc.getTraceSummary).toHaveBeenCalledWith(
        'run-1',
        { ...full, sampler: undefined, startTime: undefined, endTime: undefined },
        'user-1',
        ['user'],
      );
    });

    it.each([
      ['a bare year', '2026'],
      ['a date without a time', '2026-12-18'],
      ['a time without an offset', '2026-12-18T10:00:00'],
      ['a word', 'yesterday'],
    ])('refuses %s as a window bound without calling the service', async (_label, value) => {
      await expect(summary({ ...full, startTime: value })).rejects.toBeInstanceOf(BadRequestException);
      await expect(summary({ ...full, endTime: value })).rejects.toBeInstanceOf(BadRequestException);
      expect(svc.getTraceSummary).not.toHaveBeenCalled();
    });

    it('accepts a Z or a numeric offset, with fractional seconds, and forwards the window unchanged', async () => {
      await summary({ ...full, startTime: '2026-12-18T10:00:00Z', endTime: '2026-12-18T11:00:00.500+01:00' });
      expect(svc.getTraceSummary).toHaveBeenCalledWith(
        'run-1',
        expect.objectContaining({ startTime: '2026-12-18T10:00:00Z', endTime: '2026-12-18T11:00:00.500+01:00' }),
        'user-1',
        ['user'],
      );
    });

    it('compares the instants, not the text: a window that is ordered across offsets is accepted', async () => {
      // 10:00+01:00 is 09:00Z, which is before 09:30Z even though the text reads later.
      await summary({ ...full, startTime: '2026-12-18T10:00:00+01:00', endTime: '2026-12-18T09:30:00Z' });
      expect(svc.getTraceSummary).toHaveBeenCalledTimes(1);
    });

    it('refuses a window whose start is not before its end, equal bounds included', async () => {
      await expect(
        summary({ ...full, startTime: '2026-12-18T11:00:00Z', endTime: '2026-12-18T10:00:00Z' }),
      ).rejects.toThrow('startTime must be before endTime');
      await expect(
        summary({ ...full, startTime: '2026-12-18T10:00:00Z', endTime: '2026-12-18T10:00:00Z' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(svc.getTraceSummary).not.toHaveBeenCalled();
    });
  });

  describe('compareRunTraces', () => {
    it('refuses a missing baseline without calling the service', async () => {
      await expect(
        controller.compareRunTraces('run-1', ctx, undefined, 'checkout', 'Checkout', 'T04'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(svc.compareRunTraces).not.toHaveBeenCalled();
    });

    it.each([
      ['service', undefined, 'Checkout', 'T04'],
      ['scenario', 'checkout', undefined, 'T04'],
      ['transaction', 'checkout', 'Checkout', undefined],
    ])('refuses a missing %s without calling the service', async (_name, service, scenario, transaction) => {
      await expect(
        controller.compareRunTraces('run-1', ctx, 'run-0', service, scenario, transaction),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(svc.compareRunTraces).not.toHaveBeenCalled();
    });

    it('forwards the baseline and the request, with an empty sampler absent', async () => {
      await controller.compareRunTraces('run-1', ctx, 'run-0', 'checkout', 'Checkout', 'T04', '');
      expect(svc.compareRunTraces).toHaveBeenCalledWith(
        'run-1',
        'run-0',
        { service: 'checkout', scenario: 'Checkout', transaction: 'T04', sampler: undefined },
        'user-1',
        ['user'],
      );
    });
  });
});
