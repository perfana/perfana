import * as cheerio from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import { esc, link, more } from './issue-content';

/**
 * Confluence storage format, as `htmlToStorage` writes it, to Jira wiki markup. A Jira description takes
 * no storage format, so an issue shows a report section by going through the Confluence writer and then
 * through this. Elements it does not know are unwrapped, so their text still arrives.
 */

// Jira's own palette, readable on white and in its dark theme.
const STATUS_COLOUR: Record<string, string> = { Green: '#00875a', Red: '#de350b', Yellow: '#b25f00', Blue: '#0052cc', Grey: '#6b778c' };
const INLINE: Record<string, string> = { strong: '*', em: '_', u: '+', del: '-', s: '-' };
/** Wider charts do not fit an issue's text column. */
const IMAGE_WIDTH = 800;

/** `maxRows` shortens every table, so a long report still shows all its sections. */
export function storageToWiki(storage: string, maxRows = Infinity): string {
  const $ = cheerio.load(storage, { xml: { decodeEntities: true } });

  const kids = (el: Element): string => el.children.map(convert).join('');
  const childTags = (el: Element, names: string[]): Element[] =>
    $(el).children(names.join(',')).toArray() as Element[];

  /** Text only, without a status pill's colour setting. */
  const plain = (el: Element): string => {
    const copy = $(el).clone();
    copy.find('ac\\:parameter').filter((_, p) => (p as Element).attribs['ac:name'] !== 'title').remove();
    return copy.text();
  };

  /** A cell is one line in wiki markup: blocks in it are joined with Jira's forced line break. */
  const cell = (el: Element): string => kids(el).trim().replace(/\s*\n\s*/g, ' \\\\ ') || ' ';

  function table(el: Element): string {
    const rows = $(el).find('tr').toArray().filter((tr) => $(tr).closest('table').get(0) === el) as Element[];
    const lines: string[] = [];
    const nested: string[] = [];
    let previous = '';
    let shown = 0;
    let total = 0;
    for (const row of rows) {
      const cells = childTags(row, ['th', 'td']);
      // Jira has no table in a table, and a chart needs the width: such rows follow the table, named after the row above.
      if ($(row).find('table, ac\\:image').length) {
        if (total <= maxRows) nested.push(`\n*${previous}*\n${cells.map(kids).join('\n')}`);
        continue;
      }
      if (!cells.length) continue;
      if (cells.some((c) => c.name === 'td') && ++total > maxRows) continue;
      if (total) shown = total;
      const mark = (c: Element): string => (c.name === 'th' ? '||' : '|');
      lines.push(cells.map((c) => mark(c) + cell(c)).join('') + mark(cells[cells.length - 1]!));
      previous = cells.slice(0, 2).map((c) => esc(plain(c).replace(/\s+/g, ' ').trim())).join(': ');
    }
    return `\n${lines.join('\n')}\n${more(total, shown, 'rows')}\n${nested.join('\n')}`;
  }

  function convert(node: AnyNode): string {
    if (node.type === 'text') return esc(node.data.replace(/\s+/g, ' '));
    if (node.type !== 'tag') return '';
    const el = node as Element;
    const name = el.name;
    if (name === 'ac:structured-macro' && el.attribs['ac:name'] === 'status') {
      const param = (p: string): string => $(el).children().filter((_, c) => (c as Element).attribs['ac:name'] === p).text().trim();
      return `{color:${STATUS_COLOUR[param('colour')] ?? STATUS_COLOUR.Grey}}*${esc(param('title'))}*{color}`;
    }
    if (name === 'ac:structured-macro' && el.attribs['ac:name'] === 'expand') {
      const title = $(el).children().first().text().trim();
      return `\n\n*${esc(title)}*\n${childTags(el, ['ac\\:rich-text-body']).map(kids).join('')}\n`;
    }
    if (name === 'ac:image') {
      const file = $(el).children().first().attr('ri:filename') ?? '';
      const width = Math.min(Number(el.attribs['ac:width']) || IMAGE_WIDTH, IMAGE_WIDTH);
      return /^[\w.-]+$/.test(file) ? `\n!${file}|width=${width}!\n` : '';
    }
    if (name === 'span') {
      const colour = /^color: (#[0-9a-f]{6});$/i.exec(el.attribs.style ?? '')?.[1];
      return colour ? `{color:${colour}}${kids(el)}{color}` : kids(el);
    }
    if (name === 'hr') return '\n----\n';
    if (name === 'pre' && !$(el).closest('td, th').length) return `\n{noformat}\n${$(el).text().replace(/\{noformat\}/g, '')}\n{noformat}\n`;
    if (name === 'table') return table(el);
    if (name === 'br') return '\n';
    if (name === 'a') return link($(el).text(), el.attribs.href ?? '');
    if (/^h[1-6]$/.test(name)) return `\n\n${name}. ${kids(el).trim()}\n`;
    if (name === 'p') return `\n${kids(el).trim()}\n`;
    if (name === 'li') {
      const marks = $(el).parents('ul, ol').toArray().map((l) => ((l as Element).name === 'ol' ? '#' : '*')).reverse().join('');
      return `\n${marks || '*'} ${kids(el).trim()}`;
    }
    const mark = INLINE[name];
    if (mark) {
      const inner = kids(el).trim();
      return inner ? `${mark}${inner}${mark}` : '';
    }
    return kids(el);
  }

  return $.root().contents().toArray().map(convert).join('')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * A report section without what only a report needs: the summary tiles between the section's own counts
 * and its first group (they repeat the counts), and the count chips under a group's heading, which
 * count the rows shown. A section without a group, such as "could not be loaded", stays as it is.
 */
export function withoutTiles(wiki: string): string {
  return withoutGroupChips(wiki.replace(/^(h2\. .*\n)[\s\S]*?(\{color:.*\n)[\s\S]*?(?=^h3\. )/m, '$1$2\n'));
}

export function withoutGroupChips(wiki: string): string {
  return wiki.replace(/^(h3\. .*\n)(?:\n*\{color:.*\n)+\n*/gm, '$1');
}
