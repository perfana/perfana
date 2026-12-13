import { diffLines, fieldDiffLines, withContext } from '@/lib/text-line-diff';

const letters = (...xs: string[]) => xs;

describe('diffLines', () => {
  it('lists every line of both sides in order, removed lines before added ones', () => {
    expect(diffLines(letters('a', 'c'), letters('a', 'b', 'c'))).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'add', text: 'b' },
      { kind: 'same', text: 'c' },
    ]);
    expect(diffLines(letters('a', 'x', 'c'), letters('a', 'y', 'c'))).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'remove', text: 'x' },
      { kind: 'add', text: 'y' },
      { kind: 'same', text: 'c' },
    ]);
  });
});

describe('withContext', () => {
  it('keeps three unchanged lines either side of a change and gaps the rest', () => {
    const before = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
    const after = ['1', '2', '3', '4', 'FIVE', '6', '7', '8', '9'];

    expect(withContext(diffLines(before, after))).toEqual([
      { kind: 'same', text: '2' },
      { kind: 'same', text: '3' },
      { kind: 'same', text: '4' },
      { kind: 'remove', text: '5' },
      { kind: 'add', text: 'FIVE' },
      { kind: 'same', text: '6' },
      { kind: 'same', text: '7' },
      { kind: 'same', text: '8' },
    ]);
  });

  it('shows a gap between two changes that are far apart', () => {
    const before = ['x', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'y'];
    const after = ['X', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'Y'];

    expect(withContext(diffLines(before, after), 1)).toEqual([
      { kind: 'remove', text: 'x' },
      { kind: 'add', text: 'X' },
      { kind: 'same', text: 'a' },
      { kind: 'gap' },
      { kind: 'same', text: 'g' },
      { kind: 'remove', text: 'y' },
      { kind: 'add', text: 'Y' },
    ]);
  });
});

describe('fieldDiffLines', () => {
  it('diffs two strings line by line, with context', () => {
    expect(fieldDiffLines('one\ntwo', 'one\n2')).toEqual([
      { kind: 'same', text: 'one' },
      { kind: 'remove', text: 'two' },
      { kind: 'add', text: '2' },
    ]);
  });

  it('shows a non-text value as one removed and one added line', () => {
    expect(fieldDiffLines(null, { a: 1 })).toEqual([{ kind: 'add', text: '{"a":1}' }]);
    expect(fieldDiffLines(true, false)).toEqual([
      { kind: 'remove', text: 'true' },
      { kind: 'add', text: 'false' },
    ]);
  });
});
