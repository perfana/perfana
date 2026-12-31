import { TestRun as TestRunEntity } from '../../../entities';
import { TestRunsMapperService } from './test-runs-mapper.service';

describe('TestRunsMapperService', () => {
  it('returns why a run was aborted', () => {
    const entity = {
      id: 'uuid-1',
      testRunId: 'run-1',
      abort: true,
      abortMessage: 'Alert abort: High CPU',
      createdAt: new Date(0),
      updatedAt: new Date(0),
    } as TestRunEntity;

    expect(new TestRunsMapperService().mapEntityToTestRun(entity)).toMatchObject({
      abort: true,
      abort_message: 'Alert abort: High CPU',
    });
  });
});
