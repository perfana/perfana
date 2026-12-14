import { selectorsFromPresetSeries } from './report-data-fetcher.service';

// A preset stores the panel's id beside the title it was saved under. The stored panel is
// renamed for display (perf-test `Transaction RT Avg` is what ds_metrics holds, `Transaction
// RT` is what a preset saved), so the selector has to carry the id or the report finds nothing.
describe('selectorsFromPresetSeries', () => {
  it('keeps the panel id, so a renamed panel still matches its stored rows', () => {
    const [selector] = selectorsFromPresetSeries([
      { dashboardLabel: 'Performance test metrics Eafspraak2024', panelId: 101, panelTitle: 'Transaction RT', metricName: 'EAF_10_Wijzig_afspraak' },
    ]);
    expect(selector.panelId).toBe(101);
    expect(selector.panelTitle).toBe('Transaction RT');
    expect(selector.metricName).toBe('EAF_10_Wijzig_afspraak');
  });

  it('keeps two panels that share a saved title apart by their ids', () => {
    const selectors = selectorsFromPresetSeries([
      { dashboardLabel: 'Perf', panelId: 101, panelTitle: 'Transaction RT', metricName: 'T01' },
      { dashboardLabel: 'Perf', panelId: 102, panelTitle: 'Transaction RT', metricName: 'T01' },
    ]);
    expect(selectors.map((s) => s.panelId)).toEqual([101, 102]);
  });

  it('still drops an exact repeat of the same series', () => {
    const selectors = selectorsFromPresetSeries([
      { dashboardLabel: 'Perf', panelId: 101, panelTitle: 'Transaction RT', metricName: 'T01' },
      { dashboardLabel: 'Perf', panelId: 101, panelTitle: 'Transaction RT', metricName: 'T01' },
    ]);
    expect(selectors).toHaveLength(1);
  });
});
