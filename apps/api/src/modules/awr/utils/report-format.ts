/**
 * AWR report format checks.
 *
 * Only Oracle's HTML report type can be parsed: every section parser reads
 * HTML tables (see HtmlAwrParser), and there is no text-report parser. A text
 * report (`awrrpt.sql` with report type `text`) used to be accepted, stored and
 * then fail parsing with nothing useful to say, so it is refused up front.
 */

/** The message shown whenever a text (non-HTML) AWR report is refused. */
export const AWR_TEXT_REPORT_MESSAGE =
  'AWR reports must be HTML; generate the report with report type html';

/** How much of the content to sniff for HTML markup. */
const SNIFF_BYTES = 64 * 1024;

/** True for a file name or URL path ending in .txt or .text (query string and fragment ignored). */
export function hasTextReportExtension(nameOrUrl: string): boolean {
  const path = nameOrUrl.split(/[?#]/, 1)[0] ?? '';
  return /\.(txt|text)$/i.test(path.trim());
}

/**
 * True when the content carries HTML markup. An Oracle HTML AWR report opens
 * with `<html>` and is built from `<table>`s; a text report has neither.
 */
export function looksLikeHtml(content: string): boolean {
  if (!content) return false;
  return /<\s*(!doctype\s+html|html|head|body|table)\b/i.test(content.slice(0, SNIFF_BYTES));
}
