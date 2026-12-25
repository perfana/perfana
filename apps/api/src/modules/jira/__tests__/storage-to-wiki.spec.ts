import { htmlToStorage } from '../../confluence/storage-format';
import { SloRenderer } from '../../reports/renderers/slo-renderer';
import { pill } from '../../reports/renderers/report-style';
import { storageToWiki, withoutTiles } from '../storage-to-wiki';

const wiki = (html: string): string => storageToWiki(htmlToStorage(html).storage);

describe('storageToWiki', () => {
  it('writes headings, status colours, links and tables, with a multi-line cell on one line', () => {
    expect(wiki(`<h2>Errors</h2><p>See <a href="https://p.example/x?a=1&amp;b=2">run [1]</a></p>
      <table><thead><tr><th>Request</th><th>Status</th></tr></thead>
      <tbody><tr><td>GET a|b<div>/api/{id}</div></td><td>${pill('500', 'bad')}</td></tr><tr><td></td><td>x</td></tr></tbody></table>`))
      .toBe([
        'h2. Errors', '', 'See [run \\[1\\]|https://p.example/x?a=1&b=2]', '',
        '||Request||Status||', '|GET a\\|b \\\\ /api/\\{id\\}|{color:#de350b}*500*{color}|', '| |x|',
      ].join('\n'));
  });

  it('lists only the failed SLOs, with what failed in a table of its own after it', async () => {
    const check = (over: object) => ({
      evaluate_type: 'metric', dashboard_label: 'JVM', panel_title: 'Heap', requirement_operator: 'lt', requirement_value: 5, average_all: false, metric_unit: null,
      meets_requirement: false, status: 'COMPLETE', targets: [{ target: 'pod|1', value: 9, meets_requirement: false }], requirement: {}, ...over,
    });
    const renderer = new SloRenderer(
      { escapeHtml: (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;') } as never,
      { getSloCheckResults: jest.fn().mockResolvedValue([check({}), check({ dashboard_label: 'Fine', meets_requirement: true })]) } as never,
    );
    const text = withoutTiles(wiki(await renderer.renderSloSection(
      { type: 'slo', order: 0, title: 'Failed SLOs', config: { failedOnly: true, showFailureDetails: true } } as never, { testRunId: 'r' } as never,
    )));
    expect(text).toMatch(/^h2\. Failed SLOs\n\{color:#de350b\}\*1\/2 passed\*\{color\} .*\n\nh3\. other\n\|\|Dashboard/);
    expect(text).toContain('||Dashboard||Metric Name||Requirement||Actual||Status||\n|JVM|Heap|');
    expect(text).toMatch(/\n\n\*JVM: Heap\*\n+1 of 1 targets failed\n+\|\|Target\|\|Value\|\|Status\|\|\n\|pod\\\|1\|9/);
    expect(text).not.toContain('Fine');
  });

  it('keeps a section that could not be loaded', () => {
    const text = 'h2. Failed SLOs\n\nSLO results could not be loaded.';
    expect(withoutTiles(text)).toBe(text);
  });

  it('writes what only a whole report has: charts, lists, groups, colours and log text', () => {
    const image = '<ac:image ac:width="1200"><ri:attachment ri:filename="chart-001.png" /></ac:image>';
    expect(storageToWiki(`<p>a</p>${image}<hr />`)).toBe('a\n\n!chart-001.png|width=800!\n\n----');
    expect(storageToWiki('<ul><li>a<ol><li>b</li></ol></li></ul>')).toBe('* a\n*# b');
    expect(storageToWiki('<ac:structured-macro ac:name="expand"><ac:parameter ac:name="title">Checkout</ac:parameter><ac:rich-text-body><p>in</p></ac:rich-text-body></ac:structured-macro>')).toBe('*Checkout*\n\nin');
    expect(storageToWiki('<p><span style="color: #2f7f86;">■</span> P95</p>')).toBe('{color:#2f7f86}■{color} P95');
    expect(storageToWiki('<pre>x {noformat}[y]\n  z</pre>')).toBe('{noformat}\nx [y]\n z\n{noformat}'.replace('\n z', '\nz'));
    // A chart in a detail row leaves the table, named after the row it belongs to.
    expect(storageToWiki(`<table><tr><th>M</th></tr><tr><td>cpu<ac:structured-macro ac:name="status"><ac:parameter ac:name="colour">Red</ac:parameter><ac:parameter ac:name="title">▲</ac:parameter></ac:structured-macro></td></tr><tr><td>${image}</td></tr></table>`)).toBe('||M||\n|cpu{color:#de350b}*▲*{color}|\n\n*cpu▲*\n\n!chart-001.png|width=800!');
  });

  it('shortens tables to the given number of rows and says so', () => {
    const rows = ['a', 'b', 'c'].map((x) => `<tr><td>${x}</td></tr>`).join('');
    expect(storageToWiki(`<table><tr><th>M</th></tr>${rows}</table>`, 2)).toBe('||M||\n|a|\n|b|\n\n1 more rows in Perfana.');
  });
});
