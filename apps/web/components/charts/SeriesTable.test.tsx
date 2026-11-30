/**
 * With dozens of series the row for the line under the pointer was below the screen, and
 * scrolling to it moved the chart away. The table now scrolls inside its own box and brings
 * the focused row into view there, never by scrolling the page.
 */
import React from 'react';
import { render } from '@testing-library/react';
import SeriesTable, { type SeriesRow } from './SeriesTable';

const rows: SeriesRow[] = Array.from({ length: 40 }, (_, i) => ({
  id: `s${i}`,
  name: `series ${i}`,
  color: '#000',
  axis: 'L',
  stats: null,
}));

// jsdom lays nothing out: give each row a 25px slot and the box a 250px window.
function layOut(container: HTMLElement) {
  const row = container.querySelector('[data-series-id="s0"]') as HTMLElement;
  const box = row.parentElement as HTMLElement;
  Array.from(box.children as HTMLCollectionOf<HTMLElement>).forEach((el, i) => {
    Object.defineProperty(el, 'offsetTop', { configurable: true, value: i * 25 });
    Object.defineProperty(el, 'offsetHeight', { configurable: true, value: 25 });
  });
  Object.defineProperty(box, 'clientHeight', { configurable: true, value: 250 });
  return box;
}

it('scrolls the focused row into view inside the table, down and back up', () => {
  const { container, rerender } = render(<SeriesTable rows={rows} mode="light" />);
  const box = layOut(container);
  const scrollIntoView = jest.fn();
  Element.prototype.scrollIntoView = scrollIntoView;

  rerender(<SeriesTable rows={rows} mode="light" focusId="s30" />);
  expect(box.scrollTop).toBe(30 * 25 + 25 - 250); // row 30's bottom at the box's bottom

  rerender(<SeriesTable rows={rows} mode="light" focusId="s25" />);
  expect(box.scrollTop).toBe(525); // already visible: no jump

  rerender(<SeriesTable rows={rows} mode="light" focusId="s2" />);
  expect(box.scrollTop).toBe(50); // row 2's top at the box's top

  expect(scrollIntoView).not.toHaveBeenCalled();
});
