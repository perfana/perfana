import { groupReportRows } from '@/lib/report-version-rows';
import type { ReportListItem } from '@/lib/api/reports';

function report(id: string, version_number: number, version_group_id: string | null): ReportListItem {
  return { id, version_number, version_group_id } as unknown as ReportListItem;
}

const NONE = new Set<string>();

describe('groupReportRows', () => {
  it('shows one row per lineage, the newest version, while collapsed', () => {
    const reports = [
      report('v1', 1, null),
      report('v2', 2, 'v1'),
    ];

    const rows = groupReportRows(reports, NONE);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ report: { id: 'v2' }, groupSize: 2, isOlder: false, groupKey: 'v1' });
  });

  it('shows earlier versions under the newest row once the lineage is open', () => {
    const reports = [
      report('v1', 1, null),
      report('v2', 2, 'v1'),
      report('v3', 3, 'v1'),
    ];

    const rows = groupReportRows(reports, new Set(['v1']));

    expect(rows.map((r) => [r.report.id, r.isOlder])).toEqual([
      ['v3', false],
      ['v2', true],
      ['v1', true],
    ]);
  });

  it('keeps a report with no versions as its own row, with no group to open', () => {
    const rows = groupReportRows([report('solo', 1, null)], NONE);

    expect(rows).toEqual([
      { report: expect.objectContaining({ id: 'solo' }), groupSize: 1, isOlder: false, groupKey: 'solo' },
    ]);
  });

  it('keeps the order lineages first appear in, and opens only the lineage named', () => {
    const reports = [
      report('b1', 1, null),
      report('a1', 1, null),
      report('a2', 2, 'a1'),
      report('b2', 2, 'b1'),
    ];

    const rows = groupReportRows(reports, new Set(['a1']));

    expect(rows.map((r) => r.report.id)).toEqual(['b2', 'a2', 'a1']);
  });
});
