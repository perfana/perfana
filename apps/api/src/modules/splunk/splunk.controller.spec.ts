import { BadRequestException } from '@nestjs/common';
import { SplunkController } from './splunk.controller';

// Value: protects=panel-links refuses an empty, absent or over-255-char service before the service runs (the column is varchar(255)); fails_when=the guard is removed or its bound moves; why_new=new route, mirrors the Elasticsearch controller; seam=none; no_claim=the global ValidationPipe
describe('SplunkController panel links', () => {
  const ctx = { userId: 'u', roles: ['r'] } as never;
  const service = { runPanelLinks: jest.fn(async () => []), runSummary: jest.fn(async () => ({ configured: false })) };
  const controller = new SplunkController(service as never);
  beforeEach(() => {
    service.runPanelLinks.mockClear();
    service.runSummary.mockClear();
  });

  it.each([['empty', ''], ['256 characters', 'a'.repeat(256)], ['absent', undefined]])('refuses a %s service', (_name, value) => {
    expect(() => controller.runPanelLinks('run-1', value as never, ctx)).toThrow(BadRequestException);
    expect(service.runPanelLinks).not.toHaveBeenCalled();
  });

  it('passes 1 and 255 characters through, with the caller', () => {
    controller.runPanelLinks('run-1', '(none)', ctx);
    controller.runPanelLinks('run-1', 'a'.repeat(255), ctx);
    expect(service.runPanelLinks).toHaveBeenNthCalledWith(1, 'run-1', '(none)', 'u', ['r']);
    expect(service.runPanelLinks).toHaveBeenCalledTimes(2);
  });
});

// Value: protects=the summary refuses an empty or over-255-char baseline and passes an absent one through as the default; fails_when=the baseline guard is removed or the parameter is not forwarded; why_new=new query parameter; seam=none; no_claim=whether the baseline names a real run
describe('SplunkController summary baseline', () => {
  const ctx = { userId: 'u', roles: ['r'] } as never;
  const service = { runSummary: jest.fn(async () => ({ configured: false })), runPanelLinks: jest.fn(async () => []) };
  const controller = new SplunkController(service as never);
  beforeEach(() => service.runSummary.mockClear());

  it.each([['empty', ''], ['256 characters', 'b'.repeat(256)]])('refuses a %s baseline', (_name, value) => {
    expect(() => controller.runSummary('run-1', ctx, value)).toThrow(BadRequestException);
    expect(service.runSummary).not.toHaveBeenCalled();
  });

  it('forwards an absent baseline as undefined, and a valid one unchanged', () => {
    controller.runSummary('run-1', ctx);
    controller.runSummary('run-1', ctx, 'control-group');
    expect(service.runSummary).toHaveBeenNthCalledWith(1, 'run-1', 'u', ['r'], undefined);
    expect(service.runSummary).toHaveBeenNthCalledWith(2, 'run-1', 'u', ['r'], 'control-group');
  });
});
