import { render, screen } from '@testing-library/react';
import HostProblemsSection, { severityLabel, severityTone } from './HostProblemsSection';
import type { HostProblemResponse } from '@/lib/dynatrace';

const problem = (severityLevel: string, id = severityLevel): HostProblemResponse => ({
  problemId: id,
  title: `Problem ${id}`,
  status: 'OPEN',
  severityLevel,
  startTime: '2026-07-22T10:00:00Z',
});

describe('HostProblemsSection severity', () => {
  // Dynatrace never sends CRITICAL/HIGH/MEDIUM/LOW, which is all the old map knew,
  // so every chip rendered grey.
  it.each([
    ['AVAILABILITY', 'error'],
    ['ERROR', 'error'],
    ['PERFORMANCE', 'warning'],
    ['RESOURCE_CONTENTION', 'warning'],
    ['MONITORING_UNAVAILABLE', 'warning'],
    ['CUSTOM_ALERT', 'info'],
    ['INFO', 'info'],
    ['availability', 'error'],
    ['SOMETHING_NEW', 'default'],
    ['', 'default'],
  ])('maps %s to %s', (level, tone) => {
    expect(severityTone(level)).toBe(tone);
  });

  it('gives readable labels, and title-cases an unknown code', () => {
    expect(severityLabel('RESOURCE_CONTENTION')).toBe('Resource contention');
    expect(severityLabel('CUSTOM_ALERT')).toBe('Custom alert');
    expect(severityLabel('SOMETHING_NEW')).toBe('Something new');
    expect(severityLabel(undefined)).toBe('Unknown');
  });

  it('renders a coloured chip per Dynatrace level', () => {
    render(<HostProblemsSection problems={[problem('AVAILABILITY'), problem('PERFORMANCE'), problem('CUSTOM_ALERT'), problem('WHO_KNOWS')]} />);
    const chip = (label: string) => screen.getByText(label).closest('.MuiChip-root')!;
    expect(chip('Availability')).toHaveClass('MuiChip-colorError');
    expect(chip('Performance')).toHaveClass('MuiChip-colorWarning');
    expect(chip('Custom alert')).toHaveClass('MuiChip-colorInfo');
    expect(chip('Who knows')).toHaveClass('MuiChip-colorDefault');
  });
});
