import { hottestCallers, type Flamebearer } from './flamegraph-callers';

type Node = { name: string; self?: number; children?: Node[] };

const totalOf = (n: Node): number => (n.self ?? 0) + (n.children ?? []).reduce((sum, c) => sum + totalOf(c), 0);

/** Encodes a call tree the way Pyroscope does: per depth, [gap after the previous bar, total, self, name]. */
function encode(children: Node[]): { flamebearer: Flamebearer; samples: Map<string, number> } {
  const names: string[] = [];
  const levels: number[][] = [];
  const ends: number[] = [];
  const samples = new Map<string, number>();
  const visit = (node: Node, depth: number, start: number): void => {
    if (!names.includes(node.name)) names.push(node.name);
    const self = node.self ?? 0;
    (levels[depth] ??= []).push(start - (ends[depth] ?? 0), totalOf(node), self, names.indexOf(node.name));
    ends[depth] = start + totalOf(node);
    if (self > 0) samples.set(node.name, (samples.get(node.name) ?? 0) + self);
    let x = start + self;
    for (const child of node.children ?? []) {
      visit(child, depth + 1, x);
      x += totalOf(child);
    }
  };
  visit({ name: 'total', children }, 0, 0);
  return { flamebearer: { names, levels }, samples };
}

/** a > b > c, with `self` samples on the last one. */
const chain = (names: string[], self: number): Node =>
  names.reduceRight<Node | undefined>((child, name) => (child ? { name, children: [child] } : { name, self }), undefined) as Node;

function callers(tree: Node[], limits = { functions: 5, depth: 6 }) {
  const { flamebearer, samples } = encode(tree);
  return hottestCallers(flamebearer, samples, limits);
}

describe('hottestCallers', () => {
  it('names the callers of a function that is reached in two ways, across gaps between the bars', () => {
    const result = callers([
      { name: 'idle', self: 40 },
      { name: 'Controller.a', self: 5, children: [{ name: 'Service.load', children: [{ name: 'hot', self: 35 }] }] },
      { name: 'Controller.b', children: [{ name: 'other', self: 5 }, { name: 'hot', self: 15 }] },
    ]);

    expect(result.find(r => r.function === 'hot')).toEqual({
      function: 'hot',
      percentage: 50,
      calledFrom: [
        { percentage: 70, path: 'Controller.a > Service.load' },
        { percentage: 30, path: 'Controller.b' },
      ],
    });
  });

  it('counts one caller once when only the generated reflection frames differ', () => {
    const via = (address: string) =>
      chain(
        [
          'Spring.doInvoke',
          'java/lang/reflect/Method.invoke',
          'jdk/internal/reflect/DirectMethodHandleAccessor.invoke',
          `java/lang/invoke/LambdaForm$MH.${address}.invoke`,
          'CpuBurner.check',
          'multiply',
        ],
        10,
      );

    expect(callers([via('0x01'), via('0x02')])[0]?.calledFrom).toEqual([
      { percentage: 100, path: 'Spring.doInvoke > CpuBurner.check' },
    ]);
  });

  it('keeps the callers nearest to the function and marks the cut', () => {
    const tree = [chain(['a', 'b', 'c', 'hot'], 10)];

    expect(callers(tree, { functions: 5, depth: 2 })[0]?.calledFrom[0]?.path).toBe('... > b > c');
    expect(callers(tree, { functions: 5, depth: 3 })[0]?.calledFrom[0]?.path).toBe('a > b > c');
  });

  it('counts direct recursion as one caller', () => {
    expect(callers([chain(['walk', 'visit', 'visit', 'visit'], 10)])[0]?.calledFrom).toEqual([
      { percentage: 100, path: 'walk' },
    ]);
  });

  it('leaves out functions under 1% of the profile and paths under 10% of the function', () => {
    const result = callers([
      chain(['main', 'hot'], 950),
      chain(['rare', 'hot'], 41),
      chain(['main', 'small'], 9),
    ]);

    expect(result).toEqual([
      { function: 'hot', percentage: 99.1, calledFrom: [{ percentage: 95.9, path: 'main' }] },
    ]);
  });

  it('returns nothing for an empty profile', () => {
    expect(callers([])).toEqual([]);
  });
});
