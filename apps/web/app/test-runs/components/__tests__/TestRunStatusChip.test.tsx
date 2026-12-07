import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { TestRunStatusChip } from '../TestRunStatusChip';
import type { TestRun } from '@/types/test-runs';

const run = (over: Partial<TestRun>) =>
  ({ completed: true, abort: false, ...over }) as unknown as TestRun;

describe('TestRunStatusChip', () => {
  it('marks a run whose deletion failed, so it can be found and retried', () => {
    render(<TestRunStatusChip testRun={run({ deletion_status: 'failed' })} />);
    expect(screen.getByText('Deletion failed')).toBeInTheDocument();
  });

  it('shows the run status when no deletion failed', () => {
    render(<TestRunStatusChip testRun={run({})} />);
    expect(screen.getByText('Completed')).toBeInTheDocument();
    expect(screen.queryByText('Deletion failed')).not.toBeInTheDocument();
  });
});
