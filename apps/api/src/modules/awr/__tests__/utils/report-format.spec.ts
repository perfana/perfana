import { hasTextReportExtension, looksLikeHtml } from '../../utils/report-format';

describe('report-format', () => {
  it.each([
    ['awrrpt.txt', true],
    ['AWRRPT.TEXT', true],
    ['https://x/awr.txt?sig=1#frag', true],
    ['awr.html', false],
    ['https://x/awr.html?name=a.txt', false],
    ['awr', false],
  ])('hasTextReportExtension(%s) = %s', (name, expected) => {
    expect(hasTextReportExtension(name)).toBe(expected);
  });

  it.each([
    ['<!DOCTYPE html><html>', true],
    ['<HTML><HEAD>', true],
    ['  <table border="0">', true],
    ['WORKLOAD REPOSITORY report for\nDB Name', false],
    ['select a from t where x < table_count', false],
    ['', false],
  ])('looksLikeHtml(%j) = %s', (content, expected) => {
    expect(looksLikeHtml(content)).toBe(expected);
  });
});
