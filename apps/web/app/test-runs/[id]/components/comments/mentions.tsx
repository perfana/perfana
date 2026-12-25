'use client';

import React from 'react';
import { Box } from '@mui/material';
import type { CommentMention } from '@perfana/shared/constants/comment-cards';

/** The `@…` being typed at the caret: where it starts and what follows the `@`. */
export function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  // Up to three words, so a full name can be typed out; an `@` inside a word is an email address.
  const match = /(?:^|[\s(])@([^\s@]*(?: [^\s@]+){0,2} ?)$/.exec(text.slice(0, caret));
  return match ? { start: caret - match[1]!.length - 1, query: match[1]! } : null;
}

/** Longest name first, so `@Ann Lee` is not read as a mention of Ann. */
const byLength = (people: CommentMention[]) => [...people].sort((a, b) => b.name.length - a.name.length);

const pattern = (people: CommentMention[]) =>
  new RegExp(`(${byLength(people).map((p) => `@${p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).join('|')})`, 'g');

/** The ids of the people the text names. Two people with the same name are both mentioned. */
export function mentionedIds(text: string, people: CommentMention[]): string[] {
  if (people.length === 0) return [];
  const named = new Set(text.match(pattern(people)) ?? []);
  return people.filter((p) => named.has(`@${p.name}`)).map((p) => p.id);
}

/** A comment's text with the people it mentions highlighted. */
export function CommentBody({ comment }: { comment: { body: string | null; mentions?: CommentMention[] } }) {
  const { body, mentions } = comment;
  if (!body || !mentions?.length) return <>{body}</>;
  return (
    <>
      {body.split(pattern(mentions)).map((part, i) =>
        // The pattern's one group puts the names at the odd places.
        i % 2 === 1 ? (
          <Box key={i} component="span" data-testid="mention" sx={{ color: 'readable.primary', fontWeight: 600 }}>{part}</Box>
        ) : (
          part
        ),
      )}
    </>
  );
}
