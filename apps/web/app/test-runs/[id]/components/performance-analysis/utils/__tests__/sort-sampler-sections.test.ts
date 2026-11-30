import { buildSamplerSections, sortSamplerSections, sectionSamples } from '../controller-sections';
import type { SamplerStat } from '../../types/performance-analysis.types';

const s = (name: string, p95: number, loop?: string): SamplerStat =>
  ({
    sampler_name: name,
    p95_response_time: p95,
    parent_controllers: loop ? [{ name: loop, class: 'org.apache.jmeter.control.LoopController' }] : null,
  }) as unknown as SamplerStat;

const names = (secs: ReturnType<typeof buildSamplerSections>) =>
  secs.flatMap(sectionSamples).map((x) => x.sampler_name);

describe('sortSamplerSections', () => {
  const samples = [s('b', 5), s('req10', 1, 'L'), s('req2', 9, 'L'), s('a', 3)];

  it('sorts by name within each level, naturally, keeping bands contiguous', () => {
    expect(names(sortSamplerSections(buildSamplerSections(samples), 'sampler_name', 'asc'))).toEqual([
      'a', 'b', 'req2', 'req10',
    ]);
  });

  it('places a band at its first member after sorting numerically', () => {
    expect(names(sortSamplerSections(buildSamplerSections(samples), 'p95_response_time', 'desc'))).toEqual([
      'req2', 'req10', 'b', 'a',
    ]);
  });
});
