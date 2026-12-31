/** The part of a Pyroscope profile the caller lookup reads. */
export interface Flamebearer {
  names: string[];
  /** Per depth, bars of [gap after the previous bar, total, self, name index]. */
  levels: number[][];
}

export interface FlamegraphCallers {
  function: string;
  /** Share of the whole profile, in percent. */
  percentage: number;
  /** The most common ways this function was reached, largest first. */
  calledFrom: Array<{
    /** Share of this function's own samples, in percent. */
    percentage: number;
    /** Callers from the outside in, `a > b`; the last one calls the function. `...` marks a cut path. */
    path: string;
  }>;
}

export interface CallerLimits {
  /** At most this many functions. */
  functions: number;
  /** At most this many callers per path. */
  depth: number;
}

/** Below this share of the profile a function gets no callers: the answer is re-sent on every later model call. */
const MIN_FUNCTION_PERCENTAGE = 1;
const MAX_PATHS = 2;
/** A path that brings in less than this share of the function is left out. */
const MIN_PATH_PERCENTAGE = 10;

/**
 * Frames left out of a path. Java's reflection frames carry a generated address (`LambdaForm$MH.0x...`)
 * that splits one caller into several, and they fill the depth before the code that matters.
 */
const PLUMBING = /^(java\/lang\/invoke\/|jdk\/internal\/reflect\/|sun\/reflect\/|java\/lang\/reflect\/Method\.invoke$|\.unknown)/;

interface Bar {
  start: number;
  end: number;
  self: number;
  name: number;
  parent: Bar | null;
}

/** The bars that have samples of their own, each linked to the bar it was called from. */
function barsWithSelf(levels: number[][]): Bar[] {
  const result: Bar[] = [];
  let above: Bar[] = [];
  for (const level of levels) {
    const bars: Bar[] = [];
    let x = 0;
    let p = 0;
    for (let i = 0; i + 3 < level.length; i += 4) {
      const start = x + (level[i] ?? 0);
      const end = start + (level[i + 1] ?? 0);
      x = end;
      // Both levels run left to right, so the parent never lies before the previous bar's parent.
      while (p < above.length && (above[p]?.end ?? 0) <= start) p++;
      const candidate = above[p];
      const parent = candidate && candidate.start <= start ? candidate : null;
      const bar: Bar = { start, end, self: level[i + 2] ?? 0, name: level[i + 3] ?? -1, parent };
      bars.push(bar);
      if (bar.self > 0) result.push(bar);
    }
    above = bars;
  }
  return result;
}

/** The nearest callers of a bar, outermost first. Direct recursion counts as one caller. */
function callerPath(bar: Bar, names: string[], depth: number): string {
  const path: string[] = [];
  let previous = names[bar.name];
  // A bar without a parent is the root of the whole profile, which called nothing.
  for (let at = bar.parent; at?.parent; at = at.parent) {
    const name = names[at.name];
    if (!name || name === previous || PLUMBING.test(name)) continue;
    if (path.length === depth) {
      path.push('...');
      break;
    }
    path.push(name);
    previous = name;
  }
  return path.reverse().join(' > ');
}

const percent = (part: number, whole: number): number => Math.round((part / whole) * 1000) / 10;

/**
 * Which code called the hottest functions. Only the callers nearest to the function are given: a Java
 * stack is a hundred frames deep, most of it framework code that says nothing about the function.
 *
 * @param samples self samples per function, as the caller already counted them
 */
export function hottestCallers(
  { names, levels }: Flamebearer,
  samples: Map<string, number>,
  limits: CallerLimits,
): FlamegraphCallers[] {
  const total = Array.from(samples.values()).reduce((a, b) => a + b, 0);
  const hottest = Array.from(samples.entries())
    .filter(([, self]) => (self / total) * 100 >= MIN_FUNCTION_PERCENTAGE)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limits.functions);
  if (hottest.length === 0) return [];

  const paths = new Map<string, Map<string, number>>(hottest.map(([name]) => [name, new Map()]));
  for (const bar of barsWithSelf(levels)) {
    const ofFunction = paths.get(names[bar.name] ?? '');
    if (!ofFunction) continue;
    const path = callerPath(bar, names, limits.depth);
    if (path) ofFunction.set(path, (ofFunction.get(path) ?? 0) + bar.self);
  }

  return hottest.map(([name, self]) => ({
    function: name,
    percentage: percent(self, total),
    calledFrom: Array.from(paths.get(name) ?? [])
      .filter(([, count]) => (count / self) * 100 >= MIN_PATH_PERCENTAGE)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_PATHS)
      .map(([path, count]) => ({ percentage: percent(count, self), path })),
  }));
}
