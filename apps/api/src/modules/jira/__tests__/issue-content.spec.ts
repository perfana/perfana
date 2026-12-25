import { esc, IssueContent, issueDescription, issueSummary, JIRA_SUMMARY_LIMIT, JIRA_TEXT_LIMIT } from '../issue-content';

const base = (over: Partial<IssueContent> = {}): IssueContent => ({
  run: { testRunId: 'shop-00042', system: 'Shop', environment: 'acc', workload: 'load', release: '2.1', startTime: new Date('2026-12-01T10:00:00Z'), duration: 3723, url: 'https://perfana.example/test-runs/shop-00042?system=Shop' },
  commentUrl: (c) => `https://perfana.example/c/${c.id}`,
  ...over,
});
const comment = (id: string, body: string, over = {}) => ({
  id, cardKey: 'graphs', parentId: null, body, authorName: 'Ann', itemLabel: null, markerSeq: null, markerTime: null, chartContext: null,
  createdAt: new Date(), editedAt: null, deletedAt: null, tag: null, ...over,
});
const slo = (n: number) => ({ dashboard: 'JVM', metric: `m${n}`, requirement: '< 5', actual: '9', failing: ['a', 'b'] });

describe('issue content', () => {
  it('neutralises markup in text that is not ours', () => {
    expect(esc('[~admin] !x.png! {html}a|b *bold*')).toBe('\\[\\~admin\\] \\!x.png\\! \\{html\\}a\\|b \\*bold*');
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

  it('caps the tables and says how many are left; a section that failed to load says so', () => {
    const text = issueDescription(base({ failedSlos: Array.from({ length: 13 }, (_, i) => slo(i)), regressions: null }));
    expect(text).toContain('Failed SLOs (13)');
    expect(text).toContain('3 more failed SLOs in Perfana.');
    expect(text).toContain('h3. Regressions\nThese could not be read');
    expect(issueDescription(base({ failedSlos: [] }))).not.toContain('Failed SLOs');
  });

  it('puts replies under their comment, skips deleted ones and what the investigation already tells', () => {
    const c = comment('c1', 'told');
    const text = issueDescription(base({
      story: { url: 'https://perfana.example/s', data: { title: 'Why', authorName: 'Bob', summary: 'It was the pool', steps: [{ position: 1, note: 'see', comment: c }] } as never },
      comments: [c, comment('c2', 'root'), comment('c3', 'answer', { parentId: 'c2', authorName: 'Cy' }), comment('c4', 'gone', { deletedAt: new Date() })],
    }));
    expect(text).toContain('It was the pool');
    expect(text.match(/told/g)).toHaveLength(1);
    expect(text).toContain('*Cy* replied:\n{quote}\nanswer');
    expect(text).not.toContain('gone');
  });

  it('stays under the Jira limits whatever the run holds', () => {
    const text = issueDescription(base({ comments: Array.from({ length: 200 }, (_, i) => comment(`c${i}`, '['.repeat(1900))) }));
    expect(text.length).toBeLessThan(JIRA_TEXT_LIMIT - 500);
    expect(text).toContain('more comments in Perfana.');
    expect(issueSummary(base({ story: { url: '', data: { title: 'x'.repeat(400) } as never } }))).toHaveLength(JIRA_SUMMARY_LIMIT);
  });

  it('names what is wrong in the summary', () => {
    expect(issueSummary(base({ failedSlos: [slo(1)] }))).toBe('[Performance] Shop: 1 failed SLO (shop-00042)');
    expect(issueSummary(base())).toBe('[Performance] Shop: Performance issue (shop-00042)');
  });
});
