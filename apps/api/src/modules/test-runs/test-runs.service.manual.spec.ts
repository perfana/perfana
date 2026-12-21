import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { TestRunsService } from './test-runs.service';
import { ManualTestRunDto } from './dto/manual-test-run.dto';
import { Capability } from '../../constants/capabilities.constants';
import { createAuthorizationServiceMock } from '../../../test/mocks/authorization-service.mock';

// Built by hand rather than through Nest's TestingModule: the facade takes nine positional
// dependencies, and only four of them are touched here.
describe('TestRunsService.createManualTestRun', () => {
  const dto: ManualTestRunDto = {
    systemUnderTest: 'Checkout',
    testEnvironment: 'acceptance',
    workload: 'loadTest',
    tags: ['checkout'],
    plannedDuration: 1800,
    version: '2.0.0',
  };
  const userId = 'user-sub-1';
  const roles = ['user'];
  const orgId = '11111111-1111-4111-8111-111111111111';

  let mutation: {
    initTest: jest.Mock;
    updateRunningTest: jest.Mock;
  };
  let config: { associateStringBasedConfigs: jest.Mock };
  let authz: ReturnType<typeof createAuthorizationServiceMock>;
  let service: TestRunsService;
  let dataSource: { manager: { query: jest.Mock } };

  beforeEach(() => {
    mutation = {
      initTest: jest.fn().mockResolvedValue({ testRunId: 'Checkout-acceptance-loadTest-00001' }),
      updateRunningTest: jest.fn().mockResolvedValue({ id: 'run-1' }),
    };
    config = { associateStringBasedConfigs: jest.fn().mockResolvedValue(undefined) };
    authz = createAuthorizationServiceMock();
    authz.getAccessibleOrganizations.mockResolvedValue([orgId]);
    authz.getCapabilities.mockResolvedValue([Capability.TestRunUpdate]);

    const unused = {} as never;
    dataSource = { manager: { query: jest.fn().mockResolvedValue([]) } };
    service = new TestRunsService(
      unused,
      mutation as never,
      config as never,
      unused,
      unused,
      unused,
      unused,
      authz as never,
      dataSource as never,
    );
  });

  afterEach(() => jest.useRealTimers());

  it('reserves an id and creates the run through updateRunningTest, ending now and tagged', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-09T10:00:00.000Z'));

    const result = await service.createManualTestRun(dto, userId, roles, orgId);

    expect(result).toEqual({ id: 'run-1' });
    expect(authz.getCapabilities).toHaveBeenCalledWith(userId, roles, orgId);
    expect(mutation.initTest).toHaveBeenCalledWith(
      { systemUnderTest: 'Checkout', testEnvironment: 'acceptance', workload: 'loadTest' },
      userId,
      roles,
      orgId,
    );
    expect(mutation.updateRunningTest).toHaveBeenCalledWith(
      {
        systemUnderTest: 'Checkout',
        testEnvironment: 'acceptance',
        workload: 'loadTest',
        testRunId: 'Checkout-acceptance-loadTest-00001',
        version: '2.0.0',
        duration: 1800,
        start: '2026-12-09T10:00:00.000Z',
        end: '2026-12-09T10:00:00.000Z',
        completed: false,
        tags: ['checkout'],
      },
      userId,
      roles,
      orgId,
    );
    expect(config.associateStringBasedConfigs).toHaveBeenCalledWith('Checkout-acceptance-loadTest-00001', 'run-1');
    // Held from stale detection until the auto-config pass has seen it.
    expect(dataSource.manager.query).toHaveBeenCalledWith(
      'UPDATE test_runs SET auto_config_pending = true WHERE id = $1',
      ['run-1'],
    );
  });

  it('refuses a caller without test-run:update in the organization, and writes nothing', async () => {
    authz.getCapabilities.mockResolvedValue([Capability.TestRunRead]);

    await expect(service.createManualTestRun(dto, userId, roles, orgId)).rejects.toBeInstanceOf(ForbiddenException);
    expect(mutation.initTest).not.toHaveBeenCalled();
    expect(mutation.updateRunningTest).not.toHaveBeenCalled();
  });

  it('uses the first accessible organization when the caller names none', async () => {
    await service.createManualTestRun(dto, userId, roles, undefined);

    expect(authz.getAccessibleOrganizations).toHaveBeenCalledWith(userId);
    expect(mutation.updateRunningTest.mock.calls[0][3]).toBe(orgId);
  });

  it('refuses when the caller belongs to no organization', async () => {
    authz.getAccessibleOrganizations.mockResolvedValue([]);

    await expect(service.createManualTestRun(dto, userId, roles, undefined)).rejects.toBeInstanceOf(BadRequestException);
    expect(mutation.updateRunningTest).not.toHaveBeenCalled();
  });

  it('lets an API key create only in its own organization', async () => {
    const other = '22222222-2222-4222-8222-222222222222';

    await expect(
      service.createManualTestRun({ ...dto, organizationId: other }, 'api-key:abc', roles, orgId),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mutation.updateRunningTest).not.toHaveBeenCalled();

    await service.createManualTestRun(dto, 'api-key:abc', roles, orgId);
    expect(mutation.updateRunningTest.mock.calls[0][3]).toBe(orgId);
  });

  describe('with a start and end time', () => {
    const windowDto = { ...dto, plannedDuration: undefined, startTime: '2026-12-08T09:00:00.000Z', endTime: '2026-12-08T09:30:00.000Z' };

    beforeEach(() => jest.useFakeTimers().setSystemTime(new Date('2026-12-09T10:00:00.000Z')));

    it('records that window, takes the duration from it, and still creates the run through updateRunningTest', async () => {
      await service.createManualTestRun(windowDto, userId, roles, orgId);

      expect(mutation.initTest).toHaveBeenCalled();
      expect(mutation.updateRunningTest.mock.calls[0][0]).toEqual(
        expect.objectContaining({
          start: '2026-12-08T09:00:00.000Z',
          end: '2026-12-08T09:30:00.000Z',
          duration: 1800,
          completed: false,
          tags: ['checkout'],
        }),
      );
    });

    it('refuses a start without an end, or an end without a start, and reserves no id', async () => {
      await expect(
        service.createManualTestRun({ ...windowDto, endTime: undefined }, userId, roles, orgId),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.createManualTestRun({ ...windowDto, startTime: undefined }, userId, roles, orgId),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mutation.initTest).not.toHaveBeenCalled();
    });

    it('refuses an end that is not after the start', async () => {
      await expect(
        service.createManualTestRun({ ...windowDto, endTime: windowDto.startTime }, userId, roles, orgId),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mutation.initTest).not.toHaveBeenCalled();
    });

    it('refuses a window that rounds to no whole second', async () => {
      await expect(
        service.createManualTestRun({ ...windowDto, endTime: '2026-12-08T09:00:00.400Z' }, userId, roles, orgId),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mutation.initTest).not.toHaveBeenCalled();
    });

    it('refuses an end in the future, beyond the clock-skew allowance', async () => {
      await expect(
        service.createManualTestRun({ ...windowDto, endTime: '2026-12-09T10:05:00.000Z' }, userId, roles, orgId),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mutation.initTest).not.toHaveBeenCalled();
    });

    it('refuses a window longer than a week', async () => {
      await expect(
        service.createManualTestRun({ ...windowDto, startTime: '2026-11-30T09:00:00.000Z' }, userId, roles, orgId),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mutation.initTest).not.toHaveBeenCalled();
    });

    it('refuses no window and no planned duration', async () => {
      await expect(
        service.createManualTestRun({ ...dto, plannedDuration: undefined }, userId, roles, orgId),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mutation.initTest).not.toHaveBeenCalled();
    });
  });
});
