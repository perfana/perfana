/**
 * The save dialog pre-fills the description from the series list. It named the panel once
 * per series, so a busy chart produced more than the API's 1000 characters on its own and
 * the save failed with nothing typed by the user.
 */
import { GraphPresetUtils, PRESET_DESCRIPTION_MAX, type SeriesConfig } from '@/lib/graph-presets';

const series = (dashboardLabel: string, panelTitle: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({ dashboardLabel, panelTitle, metricName: `m${i}` }) as SeriesConfig);

it('names each panel once, however many of its series are on the chart', () => {
  const text = GraphPresetUtils.generateDescription([
    ...series('Perf', 'Response times', 40),
    ...series('Perf', 'Throughput', 3),
  ]);
  expect(text).toBe('Perf: Response times, Throughput');
});

it('never suggests more than the API accepts', () => {
  const many = Array.from({ length: 200 }, (_, i) => series(`Dashboard ${i}`, `Panel title ${i}`, 1)[0]!);
  const text = GraphPresetUtils.generateDescription(many);
  expect(text.length).toBe(PRESET_DESCRIPTION_MAX);
  expect(text.endsWith('…')).toBe(true);
});
