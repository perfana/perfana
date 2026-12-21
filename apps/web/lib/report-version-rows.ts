import type { ReportListItem } from '@/lib/api/reports';

export interface ReportListRow {
  report: ReportListItem;
  /** How many versions the lineage holds, 1 for a report with none beside it. */
  groupSize: number;
  /** An earlier version, shown under its lineage's newest row. */
  isOlder: boolean;
  /** Key both the newest row and its earlier versions share. */
  groupKey: string;
}

/**
 * One row per lineage, its newest version first. Earlier versions follow only for a lineage whose
 * key is in `openGroups`. Lineages keep the order the list came in.
 */
export function groupReportRows(
  reports: ReportListItem[],
  openGroups: ReadonlySet<string>,
): ReportListRow[] {
  const groups = new Map<string, ReportListItem[]>();
  for (const report of reports) {
    // The first version has no group id; every later one carries the first one's id.
    const key = report.version_group_id ?? report.id;
    const members = groups.get(key);
    if (members) members.push(report);
    else groups.set(key, [report]);
  }

  const rows: ReportListRow[] = [];
  for (const [groupKey, members] of groups) {
    const newestFirst = [...members].sort((a, b) => (b.version_number ?? 1) - (a.version_number ?? 1));
    const groupSize = members.length;
    rows.push({ report: newestFirst[0], groupSize, isOlder: false, groupKey });
    if (openGroups.has(groupKey)) {
      for (const report of newestFirst.slice(1)) {
        rows.push({ report, groupSize, isOlder: true, groupKey });
      }
    }
  }
  return rows;
}
