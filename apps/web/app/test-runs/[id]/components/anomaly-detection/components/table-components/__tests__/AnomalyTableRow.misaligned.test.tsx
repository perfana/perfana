/**
 * A series of a group whose pods are rarely measured together carries its warning on its own row,
 * where the reader is looking at the number it makes unreliable.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { AnomalyTableRow } from '../AnomalyTableRow';
import type { AnomalyData } from '../../../types';

const row: AnomalyData = {
  dashboard_label: 'Pod Metrics',
  panel_title: 'Container restarts',
  metric_name: 'api (sum)',
  unit: '',
  classification: 'unclassified',
  conclusion_label: 'No change',
  test_value: '1',
  control_group_value: '1',
  difference: '0',
  application_dashboard_id: 'ad-1',
  panel_id: '32',
};

function renderRow(misaligned?: React.ComponentProps<typeof AnomalyTableRow>['misaligned']) {
  const onToggleExpanded = jest.fn();
  render(
    <AnomalyTableRow
      row={row}
      rowKey="k"
      index={0}
      isExpanded={false}
      isLast={false}
      testRunId="run-1"
      drawerData={{}}
      onToggleExpanded={onToggleExpanded}
      onOpenActionMenu={jest.fn()}
      onStaleChipClick={jest.fn()}
      hasActionMenu={false}
      misaligned={misaligned}
    />,
  );
  return { onToggleExpanded };
}

describe('AnomalyTableRow — misaligned group warning', () => {
  it('marks the row with what goes wrong', () => {
    const { onToggleExpanded } = renderRow({ applicationDashboardId: 'ad-1', panelId: 32, group: 'api', members: 2, avgMembers: 1 });
    const icon = screen.getByLabelText(/Its 2 pods are rarely measured at the same moment \(on average 1\.0 at a time\), so this value is unreliable\./);
    icon.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    // Clicking the marker must not expand the row under it.
    expect(onToggleExpanded).not.toHaveBeenCalled();
  });

  it('shows nothing on a row with no misaligned group', () => {
    renderRow();
    expect(screen.queryByLabelText(/rarely measured at the same moment/)).not.toBeInTheDocument();
  });
});
