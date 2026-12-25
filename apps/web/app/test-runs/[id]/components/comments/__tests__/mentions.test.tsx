import { render, screen } from '@testing-library/react';
import { CommentBody, mentionedIds, mentionQuery } from '../mentions';

const ann = { id: '1', name: 'Ann' };
const annLee = { id: '2', name: 'Ann Lee (QA)' };

it.each([
  ['hi @an', { start: 3, query: 'an' }],
  ['@', { start: 0, query: '' }],
  ['hi @ann le', { start: 3, query: 'ann le' }],
  ['mail me@example', null], // an address, not a mention
  ['hi there', null],
])('reads the mention being typed in %j', (text, expected) => {
  expect(mentionQuery(text, text.length)).toEqual(expected);
});

it('takes the longest name, so one person is not mistaken for another', () => {
  expect(mentionedIds('see @Ann Lee (QA)', [ann, annLee])).toEqual(['2']);
  expect(mentionedIds('see @Ann', [ann, annLee])).toEqual(['1']);
  expect(mentionedIds('see Ann', [ann, annLee])).toEqual([]);
});

it('highlights the names and keeps the rest of the text', () => {
  const { container } = render(<CommentBody comment={{ body: 'a @Ann Lee (QA), b', mentions: [annLee] }} />);
  expect(screen.getByTestId('mention')).toHaveTextContent('@Ann Lee (QA)');
  expect(container).toHaveTextContent('a @Ann Lee (QA), b');
});
