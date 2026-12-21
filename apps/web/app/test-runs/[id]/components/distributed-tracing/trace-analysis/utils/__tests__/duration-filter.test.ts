import { durationFilter, durationFilterText } from '../duration-filter';

it('reads empty, negative and unreadable fields as no limit, and keeps zero', () => {
  expect(durationFilter('', ' ')).toEqual({ minDurationMs: undefined, maxDurationMs: undefined });
  expect(durationFilter('-5', 'abc')).toEqual({ minDurationMs: undefined, maxDurationMs: undefined });
  expect(durationFilter('0', '20.5')).toEqual({ minDurationMs: 0, maxDurationMs: 20.5 });
});

it('puts the filter in words', () => {
  expect(durationFilterText()).toBeNull();
  expect(durationFilterText(100)).toBe('of 100 ms or longer');
  expect(durationFilterText(undefined, 500)).toBe('of 500 ms or shorter');
  expect(durationFilterText(0, 500)).toBe('between 0 and 500 ms');
});
