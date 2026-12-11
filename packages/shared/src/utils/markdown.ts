/**
 * Minimal markdown -> HTML for report text blocks.
 *
 * Lives in shared because two places must agree on the STRUCTURE of the output:
 * the API renders it into the report/PDF, and the web editor renders the live
 * preview beside the input. A second implementation would drift.
 *
 * ponytail: escape-then-transform, so no sanitizer (and no marked/DOMPurify/jsdom)
 * is needed — every `<` in the source is already `&lt;` before the first tag is
 * emitted, so no author-supplied HTML can survive. Supported: headings, bold,
 * italic, inline code, links, bullet/ordered lists, paragraphs, and pipe tables
 * (a `| a | b |` header, a `|---|:--:|` separator, then rows; the leading pipe is
 * required, and a `|` inside a cell cannot be escaped). Not supported:
 * images, blockquotes, nested lists, nested emphasis, `_underscore_`
 * emphasis (metric names are full of underscores). Swap in marked + a sanitizer
 * if those are asked for.
 *
 * Typography is NOT shared: `styled: true` (the default) bakes the print-oriented
 * inline styles the PDF needs; the web preview passes `styled: false` and styles
 * the tags via the theme, so it stays readable in dark mode.
 */

const STYLED_DEFAULT = true;

export interface RenderMarkdownOptions {
  /** Bake print inline styles into the output. Off for themed web rendering. */
  styled?: boolean;
}

/** The "Enable Markdown" switch default. One source of truth across api + web. */
export const TEXT_BLOCK_MARKDOWN_DEFAULT = true;

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#039;',
};

const escapeHtml = (text: string): string =>
  (text ?? '').replace(/[&<>"']/g, char => HTML_ESCAPES[char] || char);

// Inline styles rather than a stylesheet: the print/PDF path has no cascade of
// its own to hook into, and every other report renderer does the same.
//
// H_RESET is load-bearing, not decoration. A text block is emitted as
// `<section class="text-block">`, so an author's `## Summary` matches the report
// stylesheet's `section h2` rule and would print with the brand colour and a
// full-width underline — indistinguishable from a real report section title,
// which is exactly what the toolbar's Heading button would produce by default.
// An inline style attribute outranks any selector, so this neutralises the
// document chrome without the shared package needing to know the API's CSS.
const H_RESET = 'color:inherit; border:0; padding:0; ';
const H_STYLE: Record<number, string> = {
  1: `${H_RESET}font-size:18px; font-weight:700; margin:0 0 10px;`,
  2: `${H_RESET}font-size:16px; font-weight:700; margin:14px 0 8px;`,
  3: `${H_RESET}font-size:14px; font-weight:700; margin:12px 0 6px;`,
  4: `${H_RESET}font-size:13px; font-weight:700; margin:12px 0 6px;`,
  5: `${H_RESET}font-size:12px; font-weight:600; margin:10px 0 6px;`,
  6: `${H_RESET}font-size:11px; font-weight:600; margin:10px 0 6px;`,
};
const P_STYLE = 'margin:0 0 10px;';
const LIST_STYLE = 'margin:0 0 10px; padding-left:22px;';
const CODE_STYLE =
  'font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:0.92em; background:#f3f4f6; padding:1px 4px; border-radius:3px;';

const TABLE_STYLE = 'border-collapse:collapse; margin:0 0 10px; font-size:0.92em;';
const CELL_STYLE = 'border:1px solid #d1d5db; padding:4px 8px;';
const TH_STYLE = `${CELL_STYLE} background:#f3f4f6; font-weight:600;`;

const attr = (style: string, styled: boolean): string => (styled ? ` style="${style}"` : '');

// Relative, anchor, http(s) and mailto only. The `(?![/\\])` excludes BOTH
// protocol-relative forms: `//evil.com` and `/\evil.com`. The backslash matters
// because WHATWG URL resolution (what Chrome and Puppeteer use) treats U+005C as
// U+002F for special schemes, so `/\evil.com` resolves off-origin exactly like
// `//evil.com` does.
const SAFE_HREF = /^(https?:\/\/|mailto:|\/(?![/\\])|#)/i;

// Single pass with alternation so precedence falls out of match order:
// code wins over bold wins over italic.
//
// Emphasis requires a non-space character adjacent to both delimiters, so prose
// like `2 * 3 * 4 = 24` and glob patterns keep their literal asterisks. The
// closing side is written as `[^*\n]*[^\s*]` rather than a `(?<!\s)` lookbehind
// ON PURPOSE: this module is imported into browser code, lookbehind is a
// SyntaxError in Safari/iOS before 16.4, and the literal is a module-scope const,
// so an unsupported browser would fail to evaluate the whole chunk and take the
// report builder down with it rather than degrading.
//
// The link label is bounded to one line and MAX_INLINE_LINK_LABEL_LENGTH chars
// on purpose: unbounded `[^\]]+` backtracks char-by-char from every unclosed
// `[` to end-of-string, which is O(n^2) (20k stray `[` measured at 582ms), and
// this runs on every keystroke in the editor preview as well as server-side in
// the PDF render. Do not raise it — callers that build a label from
// user-supplied text (e.g. the report builder's "Link to section" picker)
// must pre-truncate to this cap instead, or the whole `[label](#anchor)`
// silently prints as literal text rather than becoming a link.
//
// The href allows one level of balanced parens so Grafana/wiki URLs survive.
export const MAX_INLINE_LINK_LABEL_LENGTH = 200;
// Built via the RegExp constructor (rather than a `{1,200}` literal) so the
// enforced cap and the exported constant above can never drift apart.
const INLINE = new RegExp(
  '`([^`]+)`|\\*\\*(?!\\s)([^*\\n]*[^\\s*])\\*\\*|\\*(?!\\s)([^*\\n]*[^\\s*])\\*|' +
    `\\[([^\\]\\n]{1,${MAX_INLINE_LINK_LABEL_LENGTH}})\\]\\(((?:[^()\\s]|\\([^()\\s]*\\))+)\\)`,
  'g',
);

function inline(text: string, styled: boolean): string {
  return text.replace(INLINE, (match, code, bold, italic, label, href) => {
    if (code) return `<code${attr(CODE_STYLE, styled)}>${code}</code>`;
    if (bold) return `<strong>${bold}</strong>`;
    if (italic) return `<em>${italic}</em>`;
    return SAFE_HREF.test(href) ? `<a href="${href}">${label}</a>` : match;
  });
}

/**
 * Render the content as plain text — the "Enable Markdown = off" branch.
 * Shared so the API renderer and the web preview cannot disagree about it.
 */
export function renderPlainText(source: string, options: RenderMarkdownOptions = {}): string {
  const styled = options.styled ?? STYLED_DEFAULT;
  const margin = styled ? 'margin:0 0 10px; ' : '';
  return `<p style="${margin}white-space:pre-wrap;">${escapeHtml(source)}</p>`;
}

const TABLE_ROW = /^\|.*\|?$/;
const TABLE_SEPARATOR = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/;

/** `| a | b |` -> ['a', 'b']: the outer pipes are optional delimiters, not empty cells. */
const tableCells = (line: string): string[] =>
  line.replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());

function renderTable(header: string, separator: string, rows: string[], styled: boolean): string {
  const align = tableCells(separator).map(c =>
    c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : '',
  );
  const cell = (tag: 'th' | 'td', text: string, i: number) => {
    // text-align is always set when styled: a text block may itself be centred or justified.
    const style = (tag === 'th' ? TH_STYLE : CELL_STYLE) + ` text-align:${align[i] || 'left'};`;
    const unstyledAlign = align[i] ? ` style="text-align:${align[i]};"` : '';
    return `<${tag}${styled ? ` style="${style}"` : unstyledAlign}>${inline(text, styled)}</${tag}>`;
  };
  const columns = tableCells(header);
  const head = `<tr>${columns.map((c, i) => cell('th', c, i)).join('')}</tr>`;
  // Every row gets the header's column count: GFM pads a short row and drops extra cells.
  const body = rows
    .map(r => {
      const cells = tableCells(r);
      return `<tr>${columns.map((_, i) => cell('td', cells[i] ?? '', i)).join('')}</tr>`;
    })
    .join('');
  return `<table${attr(TABLE_STYLE, styled)}><thead>${head}</thead><tbody>${body}</tbody></table>`;
}

export function renderMarkdown(source: string, options: RenderMarkdownOptions = {}): string {
  const styled = options.styled ?? STYLED_DEFAULT;
  const escaped = escapeHtml(source).replace(/\r\n?/g, '\n');

  const out: string[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;

  const flushParagraph = () => {
    if (!paragraph.length) return;
    // inline() runs per line, THEN the lines are joined, so the renderer's own
    // `<br>` can never be swallowed into a link href by the INLINE regex.
    const html = paragraph.map(line => inline(line, styled)).join('<br>');
    out.push(`<p${attr(P_STYLE, styled)}>${html}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    const tag = list.ordered ? 'ol' : 'ul';
    const items = list.items.map(item => `<li>${inline(item, styled)}</li>`).join('');
    out.push(`<${tag}${attr(LIST_STYLE, styled)}>${items}</${tag}>`);
    list = null;
  };

  const lines = escaped.split('\n');
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!.trim();

    // A table needs its separator on the next line; a lone `| ... |` stays a paragraph.
    const next = lines[index + 1]?.trim() ?? '';
    if (TABLE_ROW.test(line) && TABLE_SEPARATOR.test(next) && next.includes('-')) {
      flushParagraph();
      flushList();
      const rows: string[] = [];
      index += 2;
      while (index < lines.length && TABLE_ROW.test(lines[index]!.trim())) rows.push(lines[index++]!.trim());
      index--;
      out.push(renderTable(line, next, rows, styled));
      continue;
    }

    if (!line) {
      // Deliberately does NOT flush the list: a blank line between bullets keeps
      // one list, matching CommonMark's loose lists. Only a non-list line ends it.
      flushParagraph();
      continue;
    }

    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      const level = heading[1]!.length;
      out.push(
        `<h${level}${attr(H_STYLE[level]!, styled)}>${inline(heading[2]!, styled)}</h${level}>`,
      );
      continue;
    }

    // The optional-content form keeps an empty bullet (`- `) an empty list item
    // rather than a stray paragraph containing a dash.
    const bullet = /^[-*](?:\s+(.*))?$/.exec(line);
    const ordered = /^\d+[.)](?:\s+(.*))?$/.exec(line);
    if (bullet || ordered) {
      flushParagraph();
      const isOrdered = !!ordered;
      if (list && list.ordered !== isOrdered) flushList();
      if (!list) list = { ordered: isOrdered, items: [] };
      list.items.push((bullet?.[1] ?? ordered?.[1]) || '');
      continue;
    }

    flushList();
    paragraph.push(line);
  }

  flushParagraph();
  flushList();

  return out.join('\n');
}
