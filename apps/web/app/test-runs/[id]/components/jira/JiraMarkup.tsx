import React from 'react';
import { Box } from '@mui/material';
import {
  FormatBold, FormatItalic, FormatListBulleted, FormatListNumbered, Link as LinkIcon, Title,
} from '@mui/icons-material';
import type { FieldSyntax } from '@/components/reports/report-generation/MarkdownField';

/**
 * Jira wiki markup as Jira shows it: what Perfana writes (issue-content.ts and storage-to-wiki.ts in the
 * API) and the common marks a user adds. Builds elements, never HTML, because comments and error texts
 * are other people's. Markup it does not know stays as typed.
 */

const MARKS: Record<string, keyof React.JSX.IntrinsicElements> = { '*': 'strong', _: 'em', '+': 'u', '-': 's' };

/** One alternative per kind; the order matters, since an escaped character must not start a mark. */
const INLINE = new RegExp([
  String.raw`(?<backslash>&#92;)`,
  String.raw`(?<br>\\\\(?=\s|$))`,
  String.raw`\\(?<literal>[^\w\s])`,
  String.raw`\[(?:(?<text>(?:\\.|[^\]\\|])+)\|)?(?<href>https?:\/\/[^\]\s|]+)\]`,
  String.raw`(?<url>https?:\/\/[^\s|\\\]{}]+)`,
  String.raw`\{color:(?<colour>#[0-9a-fA-F]{6}|[a-z]+)\}(?<coloured>.*?)\{color\}`,
  String.raw`\{\{(?<code>.+?)\}\}`,
  String.raw`(?<![\w*_+-])(?<mark>[*_+-])(?=[^\s*_+-])(?<marked>(?:\\.|(?!\k<mark>)[^\\])*?(?:\\.|[^\s\\]))\k<mark>(?![\w*])`,
].join('|'), 'g');

function inline(text: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    const g = m.groups!;
    const key = m.index;
    if (m.index > at) out.push(text.slice(at, m.index));
    at = m.index + m[0].length;
    const href = g.href ?? g.url;
    if (g.backslash) out.push('\\');
    else if (g.br) out.push(<br key={key} />);
    else if (g.literal) out.push(g.literal);
    else if (href) out.push(<a key={key} href={href} target="_blank" rel="noopener noreferrer">{g.text ? inline(g.text) : href}</a>);
    else if (g.colour) out.push(<span key={key} style={{ color: g.colour }}>{inline(g.coloured ?? '')}</span>);
    else if (g.code) out.push(<code key={key}>{inline(g.code)}</code>);
    else if (g.mark) out.push(React.createElement(MARKS[g.mark]!, { key }, inline(g.marked ?? '')));
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/** A bar inside a [link|url] or after a backslash is not a cell border. */
function row(line: string, key: number): React.ReactElement {
  const cells = [...line.matchAll(/(\|\|?)((?:\\.|\[(?:\\.|[^\]\\])*\]|[^|\\[]|\\|\[)*)/g)];
  if (cells.length > 1 && !cells[cells.length - 1]![2]!.trim()) cells.pop(); // the closing border
  return (
    <tr key={key}>
      {cells.map((c, i) => React.createElement(c[1] === '||' ? 'th' : 'td', { key: i }, inline(c[2]!.trim())))}
    </tr>
  );
}

const LIST = /^([*#]+|-) (.*)/;
const HEADING = /^h([1-6])\. (.*)/;
const IMAGE = /^!([^!|\s]+)(?:\|[^!]*)?!$/;
const FENCE = /^\{(noformat|code)(?::[^}]*)?\}$/;
const PANEL = /^\{panel(?::[^}]*)?\}$/;
const isText = (line: string): boolean =>
  !!line.trim() && !line.startsWith('|') && line !== '----' && ![LIST, HEADING, IMAGE, FENCE, PANEL].some((r) => r.test(line));

function blocks(lines: string[]): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let i = 0;
  /** The lines from here on that pass. */
  const take = (test: (line: string) => boolean): string[] => {
    const from = i;
    while (i < lines.length && test(lines[i]!)) i++;
    return lines.slice(from, i);
  };
  while (i < lines.length) {
    const key = i;
    const line = lines[i]!;
    const fence = FENCE.exec(line);
    const heading = HEADING.exec(line);
    const image = IMAGE.exec(line);
    if (fence) {
      i++;
      const text = take((l) => l !== `{${fence[1]}}`);
      i++;
      out.push(<pre key={key}>{text.join('\n')}</pre>);
    } else if (PANEL.test(line)) {
      i++;
      const content = take((l) => l !== '{panel}');
      i++;
      const title = /title=([^|}]*)/.exec(line)?.[1];
      out.push(<div key={key} className="panel">{title && <strong>{title}</strong>}{blocks(content)}</div>);
    } else if (line.startsWith('|')) {
      out.push(<table key={key}><tbody>{take((l) => l.startsWith('|')).map(row)}</tbody></table>);
    } else if (LIST.test(line)) {
      const counts: number[] = [];
      out.push(
        <div key={key} role="list">
          {take((l) => LIST.test(l)).map((l, n) => {
            const [, marks, text] = LIST.exec(l)!;
            const depth = marks!.length;
            counts.length = Math.min(counts.length, depth);
            counts[depth - 1] = (counts[depth - 1] ?? 0) + 1;
            return <div key={n} role="listitem" style={{ marginLeft: 20 * depth }}>{marks!.endsWith('#') ? `${counts[depth - 1]}.` : '•'} {inline(text!)}</div>;
          })}
        </div>,
      );
    } else if (heading) {
      i++;
      out.push(React.createElement(`h${heading[1]}`, { key }, inline(heading[2]!)));
    } else if (image) {
      i++;
      out.push(<div key={key} className="image">Image {image[1]}, shown here in Jira</div>);
    } else if (line === '----') {
      i++;
      out.push(<hr key={key} />);
    } else if (isText(line)) {
      out.push(<p key={key}>{take(isText).map((l, n) => <React.Fragment key={n}>{n > 0 && <br />}{inline(l)}</React.Fragment>)}</p>);
    } else {
      i++;
    }
  }
  return out;
}

/** On white in both themes: the status colours in the text are Jira's, chosen for its page. */
export const JiraMarkup = React.memo(function JiraMarkup({ text }: { text: string }) {
  return (
    <Box
      sx={{
        minHeight: '100%', p: 2, bgcolor: '#fff', color: '#172b4d', fontSize: 14, lineHeight: 1.45, overflowWrap: 'anywhere',
        // styles/base.css dresses bare elements for Perfana's own theme; none of that is in Jira.
        '& h1, & h2, & h3, & h4, & h5, & h6, & p, & th, & td, & tr:hover, & pre, & code': { color: 'inherit', bgcolor: 'transparent', letterSpacing: 'normal', lineHeight: 'inherit' },
        '& p, & table, & pre, & .panel, & .image': { my: 1 },
        '& h1, & h2, & h3, & h4, & h5, & h6': { fontSize: 14, fontWeight: 600, mt: 2, mb: 0.5 },
        '& h1': { fontSize: 22 }, '& h2': { fontSize: 18 }, '& h3': { fontSize: 16 },
        '& a': { color: '#0052cc' },
        '& table': { borderCollapse: 'collapse', overflowWrap: 'normal', width: 'auto', bgcolor: 'transparent', borderRadius: 0, boxShadow: 'none' },
        '& th, & td': { border: '1px solid #c1c7d0', px: 1, py: 0.5, textAlign: 'left', verticalAlign: 'top' },
        '& th': { bgcolor: '#f4f5f7', fontSize: 'inherit', fontWeight: 600, textTransform: 'none' },
        '& > :first-child': { mt: 0 },
        '& hr': { border: 0, borderTop: '1px solid #c1c7d0' },
        '& pre, & .panel': { border: '1px solid #c1c7d0', borderRadius: 0.5, p: 1 },
        '& code': { bgcolor: '#f4f5f7', border: 0, px: 0.5, py: 0 },
        '& pre': { bgcolor: '#f4f5f7', fontSize: 12, whiteSpace: 'pre-wrap' },
        '& .image': { border: '1px dashed #8993a4', color: '#5e6c84', p: 3, textAlign: 'center' },
      }}
    >
      {blocks(text.split(/\r?\n/))}
    </Box>
  );
});

/** The report sections' editor, writing Jira's markup. */
export const JIRA_SYNTAX: FieldSyntax = {
  tools: [
    { key: 'bold', title: 'Bold', Icon: FormatBold, wrap: '*', sample: 'bold text' },
    { key: 'italic', title: 'Italic', Icon: FormatItalic, wrap: '_', sample: 'italic text' },
    { key: 'heading', title: 'Heading', Icon: Title, prefix: 'h2. ', sample: 'Heading' },
    { key: 'bullets', title: 'Bulleted list', Icon: FormatListBulleted, prefix: '* ', sample: 'List item' },
    { key: 'numbers', title: 'Numbered list', Icon: FormatListNumbered, prefix: '# ', sample: 'List item' },
    { key: 'link', title: 'Link', Icon: LinkIcon, link: ['|', ']'], sample: 'link text' },
  ],
  blockMarker: /^(h[1-6]\.\s+|([*#]+|-)\s+)/,
  preview: (text) => <JiraMarkup text={text} />,
};
