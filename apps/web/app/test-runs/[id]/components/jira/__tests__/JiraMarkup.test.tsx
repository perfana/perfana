import { render, screen } from '@testing-library/react';
import { JiraMarkup } from '../JiraMarkup';

const html = (text: string) => render(<JiraMarkup text={text} />).container.firstElementChild!.innerHTML;

describe('JiraMarkup', () => {
  it('shows a table with links, status colours, line breaks and escaped bars', () => {
    html('||Result|{color:#de350b}*1 of 8 SLOs failed*{color} \\\\ ok|\n||Run|[shop\\|1|https://perfana.example.com/r?a=1&b=2]|\n|a\\|b| |');
    expect(screen.getAllByRole('row')).toHaveLength(3);
    expect(screen.getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Result', 'Run']);
    expect(screen.getByText('1 of 8 SLOs failed').parentElement).toHaveStyle({ color: '#de350b' });
    expect(screen.getByRole('link', { name: 'shop|1' })).toHaveAttribute('href', 'https://perfana.example.com/r?a=1&b=2');
    expect(screen.getAllByRole('cell').map((c) => c.textContent)).toEqual(['1 of 8 SLOs failed  ok', 'shop|1', 'a|b', '']);
  });

  it.each([
    ['h2. SLO results', '<h2>SLO results</h2>'],
    ['one\ntwo\n\nthree', '<p>one<br>two</p><p>three</p>'],
    ['*b* _i_ -s- +u+ {{c}}', '<p><strong>b</strong> <em>i</em> <s>s</s> <u>u</u> <code>c</code></p>'],
    ['p95 - p99 - max, a_b_c, 2*3*4', '<p>p95 - p99 - max, a_b_c, 2*3*4</p>'],
    ['\\*x\\* \\[~ann\\] C:&#92;tmp \\{html\\}', '<p>*x* [~ann] C:\\tmp {html}</p>'],
    ['*a\\*b*', '<p><strong>a*b</strong></p>'],
    ['{noformat}\n*x* |y|\n{noformat}\n----', '<pre>*x* |y|</pre><hr>'],
    ['{panel:title=Conclusion}\nPool\n{panel}', '<div class="panel"><strong>Conclusion</strong><p>Pool</p></div>'],
    ['{panel}\nnever closed', '<div class="panel"><p>never closed</p></div>'],
  ])('shows %j', (text, expected) => expect(html(text)).toBe(expected));

  it('numbers nested lists and names the charts that Jira will show', () => {
    html('* a\n*# b\n*# c\n!chart-001.png|width=800!');
    expect(screen.getAllByRole('listitem').map((i) => i.textContent)).toEqual(['• a', '1. b', '2. c']);
    expect(screen.getByText(/Image chart-001.png/)).toBeInTheDocument();
    expect(document.querySelector('img')).toBeNull();
  });

  it('makes no element or script link out of the text', () => {
    const out = html('<img src=x onerror=alert(1)> [x|javascript:alert(1)] {color:red;background:url(x)}y{color}');
    expect(out).toContain('&lt;img');
    expect(document.querySelector('img, a, span')).toBeNull();
  });
});
