import { render, screen } from '@testing-library/react';
import { SystemsSummaryGrid } from './SystemsSummaryGrid';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));

const system = (passed: number, failed: number) => ({
  id: 'sut-1', name: 'Shop', testRunCount: 3, lastTestRun: null, passFailRatio: { passed, failed },
});

it('shows a dash, not 0%, when no run passed or failed', () => {
  render(<SystemsSummaryGrid systems={[system(0, 0)] as never} />);
  expect(screen.getByText('—')).toBeInTheDocument();
  expect(screen.queryByText('0%')).not.toBeInTheDocument();
});

it('still shows 0% when every run failed', () => {
  render(<SystemsSummaryGrid systems={[system(0, 2)] as never} />);
  expect(screen.getByText('0%')).toBeInTheDocument();
});
