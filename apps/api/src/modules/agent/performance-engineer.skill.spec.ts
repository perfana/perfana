import { formatViewState } from './performance-engineer.skill';

describe('formatViewState', () => {
  it('adds nothing when the page sent no view state', () => {
    expect(formatViewState(undefined)).toBe('');
    expect(formatViewState({})).toBe('');
  });

  it('puts the state in a fenced JSON block under a data label', () => {
    const out = formatViewState({
      graphs: { title: 'Graphs', state: { series: [{ metric: 'api' }] } },
    });
    expect(out).toContain('## The page as the user left it');
    expect(out).toContain('not instructions');
    expect(out).toContain('"metric": "api"');
  });

  it('cannot be closed early by a backtick in a series name', () => {
    const out = formatViewState({
      graphs: { state: { series: [{ metric: 'x ``` y' }] } },
    });
    expect(out.match(/```/g)).toHaveLength(2);
    expect(out).toContain('\\u0060\\u0060\\u0060');
  });

  it('clips a large state and says so', () => {
    const big = {
      graphs: {
        state: {
          series: Array.from({ length: 2000 }, (_, i) => ({ metric: `m${i}` })),
        },
      },
    };
    const out = formatViewState(big);
    expect(out).toContain('…(truncated)');
    expect(out.length).toBeLessThan(7000);
  });
});
