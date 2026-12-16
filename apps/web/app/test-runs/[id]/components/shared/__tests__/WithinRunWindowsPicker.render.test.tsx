import { render, screen } from '@testing-library/react';
import { WithinRunWindowsPicker, defaultRunWindows } from '../WithinRunWindowsPicker';

const startTime = '2026-11-25T10:00:00.000Z';
const endTime = '2026-11-25T11:00:00.000Z';

function picker(mode: 'run' | 'within') {
  render(
    <WithinRunWindowsPicker
      mode={mode}
      onModeChange={jest.fn()}
      startTime={startTime}
      endTime={endTime}
      value={defaultRunWindows(3600)}
      currentLabel="Current range"
    />,
  );
}

describe('WithinRunWindowsPicker', () => {
  it('shows the two ranges in within mode', () => {
    picker('within');
    expect(screen.getByText(/Baseline range:/)).toBeTruthy();
    expect(screen.getByText(/Current range:/)).toBeTruthy();
  });

  it('shows no ranges when comparing against another run', () => {
    picker('run');
    expect(screen.queryByText(/Baseline range:/)).toBeNull();
  });
});
