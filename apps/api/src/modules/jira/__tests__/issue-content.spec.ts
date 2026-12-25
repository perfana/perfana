import { esc, IssueContent, issueDescription, issueSummary, JIRA_SUMMARY_LIMIT, JIRA_TEXT_LIMIT, reportDescription, runResult } from '../issue-content';

const base = (over: Partial<IssueContent> = {}): IssueContent => ({
  run: { testRunId: 'shop-00042', system: 'Shop', environment: 'acc', workload: 'load', release: '2.1', startTime: new Date('2026-12-01T10:00:00Z'), duration: 3723, url: 'https://perfana.example/test-runs/shop-00042?system=Shop' },
  commentUrl: (c) => `https://perfana.example/c/${c.id}`,
  ...over,
});
const comment = (id: string, body: string, over = {}) => ({
  id, cardKey: 'graphs', parentId: null, body, authorName: 'Ann', itemLabel: null, markerSeq: null, markerTime: null, chartContext: null,
  createdAt: new Date(), editedAt: null, deletedAt: null, tag: null, ...over,
});
describe('issue content', () => {
  it('neutralises markup in text that is not ours', () => {
    expect(esc('[~admin] !x.png! {html}a|b *bold*')).toBe('\\[\\~admin\\] \\!x.png\\! \\{html\\}a\\|b \\*bold*');
    expect(esc('C:\\temp')).toBe('C:&#92;temp');
    expect(esc('checkout-service_v2 took 5-6 s')).toBe('checkout-service_v2 took 5-6 s');
  });

  it('describes the run with its links, duration and the last run that passed', () => {
    const text = issueDescription(base({ lastPassed: { testRunId: 'shop-00040', release: '2.0', url: 'https://perfana.example/40' } }));
    expect(text).toContain('[Open test run shop-00042 in Perfana|https://perfana.example/test-runs/shop-00042?system=Shop]');
    expect(text).toContain('||Duration|1h 2m 3s|');
    expect(text).toContain('[shop-00040|https://perfana.example/40] (release 2.0)');
  });

  it('never links a javascript: address', () => {
    const text = issueDescription(base({ run: { ...base().run, ciUrl: 'javascript:alert(1)' } }));
    expect(text).toContain('||CI build|javascript:alert(1)|');
  });

  it('puts replies under their comment, skips deleted ones and what the investigation already tells', () => {
    const c = comment('c1', 'told');
    const text = issueDescription(base({
      story: { url: 'https://perfana.example/s', data: { title: 'Why', authorName: 'Bob', summary: 'It was the pool', steps: [{ position: 1, note: 'see', comment: c }] } as never },
      comments: [c, comment('c2', 'root\n\na|b'), comment('c3', 'answer', { parentId: 'c2', authorName: 'Cy' }), comment('c4', 'gone', { deletedAt: new Date() })],
    }));
    expect(text).toContain('It was the pool');
    expect(text.match(/told/g)).toHaveLength(1);
    expect(text).toContain('||Step||Type||On||Finding||\n|1| |[Graphs|https://perfana.example/c/c1]|told \\\\ see|');
    expect(text).toContain('||Type||On||Comment||By||\n| |[Graphs|https://perfana.example/c/c2]|root \\\\ a\\|b|Ann|\n|↳ Reply| |answer|Cy|');
    expect(text).not.toContain('gone');
  });

  it('stays under the Jira limits whatever the run holds', () => {
    const text = issueDescription(base({ comments: Array.from({ length: 200 }, (_, i) => comment(`c${i}`, '['.repeat(1900))) }));
    expect(text.length).toBeLessThan(JIRA_TEXT_LIMIT - 500);
    expect(text).toContain('more comments in Perfana.');
    expect(issueSummary(base({ story: { url: '', data: { title: 'x'.repeat(400) } as never } }))).toHaveLength(JIRA_SUMMARY_LIMIT);
  });

  it('names what is wrong in the summary', () => {
    expect(issueSummary(base({ failedSlos: 1 }))).toBe('[Performance] Shop: 1 failed SLO (shop-00042)');
    expect(issueSummary(base())).toBe('[Performance] Shop: Performance issue (shop-00042)');
  });

  it('shortens the tables of a report until it fits Jira, and only then cuts', () => {
    const run = { testRunId: 'shop-1', url: 'https://perfana.example.com/r' };
    const tried: number[] = [];
    const fits = reportDescription(run, true, (rows) => { tried.push(rows); return 'x'.repeat(rows > 25 ? 40_000 : 100); });
    expect(tried).toEqual([Infinity, 50, 25]);
    expect(fits).toContain('The complete report is attached as a PDF.');
    const long = reportDescription(run, false, () => 'line\n'.repeat(10_000));
    expect(long.length).toBeLessThanOrEqual(30_002);
    expect(long).toMatch(/line\n…$/);
    expect(long).not.toContain('PDF');
  });

  it.each([
    ['all passed', [true, true], { conclusion: 'PASSED', regressionCount: 0 }, /All 2 SLOs passed.*No regressions/],
    ['a failure', [true, false], { conclusion: 'REGRESSION', regressionCount: 3 }, /1 of 2 SLOs failed.*3 regressions/],
    ['an SLO that was not judged', [true, null], null, /^1 of 2 SLOs passed, 1 not evaluated.*No anomaly detection result/],
    ['no SLOs and no baseline', [], { conclusion: 'INSUFFICIENT_DATA', regressionCount: 0 }, /^No SLO results.*Not compared/],
    ['an unreadable result', null, null, /^SLO results could not be loaded/],
  ])('gives the result of a run as evidence: %s', (_n, checks, adapt, expected) => {
    const text = runResult(checks?.map((meets_requirement) => ({ meets_requirement })) ?? null, adapt);
    expect(text).toMatch(expected);
    expect(issueDescription(base({ result: text }))).toContain(`||Result|${text}|\n||System`);
  });
});
