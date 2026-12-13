import { parseChartSpec } from '../AgentChatPanel';

jest.mock('@ai-sdk/react', () => ({ useChat: jest.fn() }));
jest.mock('ai', () => ({ DefaultChatTransport: jest.fn() }));
jest.mock('react-markdown', () => () => null);
jest.mock('remark-gfm', () => () => null);
jest.mock('@/components/ResponsivePlot', () => () => null);

describe('parseChartSpec', () => {
  it('reads a title and series of one length', () => {
    const spec = parseChartSpec(
      '{"title":"api","series":[{"name":"avg","x":["10:00","10:01"],"y":[212,240]}]}'
    );
    expect(spec).toEqual({
      title: 'api',
      type: 'line',
      series: [{ name: 'avg', x: ['10:00', '10:01'], y: [212, 240] }],
    });
  });

  it('reads type bar and treats anything else as a line', () => {
    const bar = parseChartSpec('{"type":"bar","series":[{"name":"baseline","x":["SELECT","JDBC"],"y":[2.3,6.1]}]}');
    expect(bar?.type).toBe('bar');
    const other = parseChartSpec('{"type":"pie","series":[{"name":"a","x":[1],"y":[1]}]}');
    expect(other?.type).toBe('line');
  });

  it('refuses a series whose x and y differ in length', () => {
    expect(
      parseChartSpec('{"series":[{"name":"a","x":[1,2],"y":[1]}]}')
    ).toBeNull();
  });

  it('turns a non-numeric y into a gap, not a dropped series', () => {
    const spec = parseChartSpec(
      '{"series":[{"name":"a","x":[1,2],"y":["n/a",5]}]}'
    );
    expect(spec?.series[0].y).toEqual([null, 5]);
  });

  it('returns null for half-streamed or non-spec JSON, so the code shows instead', () => {
    expect(parseChartSpec('{"series":[{"name":"a"')).toBeNull();
    expect(parseChartSpec('{"title":"no series"}')).toBeNull();
  });

  it('caps the series count and the points per series', () => {
    const many = Array.from({ length: 9 }, (_, s) => ({
      name: `s${s}`,
      x: Array.from({ length: 600 }, (_, i) => i),
      y: Array.from({ length: 600 }, () => 1),
    }));
    const spec = parseChartSpec(JSON.stringify({ series: many }));
    expect(spec?.series).toHaveLength(6);
    expect(spec?.series[0].x).toHaveLength(500);
  });
});
