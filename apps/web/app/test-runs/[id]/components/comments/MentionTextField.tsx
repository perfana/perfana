'use client';

import React, { useRef, useState } from 'react';
import { MenuItem, MenuList, Paper, Popper, TextField, type TextFieldProps } from '@mui/material';
import type { CommentMention } from '@perfana/shared/constants/comment-cards';
import { mentionQuery } from './mentions';

const MAX_OPTIONS = 6;

/** A text field that offers people after an `@`. */
export function MentionTextField({
  text,
  onText,
  people,
  onMentionStart,
  onKeyDown,
  inputProps,
  ...props
}: Omit<TextFieldProps, 'value' | 'onChange'> & {
  text: string;
  onText: (text: string) => void;
  people: CommentMention[];
  /** An `@` was typed: time to load the people. */
  onMentionStart: () => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  const query = mention?.query.trim().toLowerCase() ?? '';
  const options = mention ? people.filter((p) => p.name.toLowerCase().includes(query)).slice(0, MAX_OPTIONS) : [];
  const open = options.length > 0;

  const track = (value: string, caret: number) => {
    const next = mentionQuery(value, caret);
    if (next) onMentionStart();
    setMention(next);
    setActive(0);
  };
  const pick = (person: CommentMention) => {
    const field = input.current;
    if (!mention || !field) return;
    const before = `${text.slice(0, mention.start)}@${person.name} `;
    onText(before + text.slice(mention.start + 1 + mention.query.length));
    setMention(null);
    // After React has written the new value, which moves the caret to the end.
    requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(before.length, before.length);
    });
  };

  return (
    <>
      <TextField
        {...props}
        value={text}
        inputRef={input}
        inputProps={{ ...inputProps, 'aria-autocomplete': 'list', 'aria-expanded': open }}
        onChange={(e) => {
          onText(e.target.value);
          track(e.target.value, e.target.selectionStart ?? e.target.value.length);
        }}
        onBlur={() => setMention(null)}
        onKeyDown={(e) => {
          if (open && !e.metaKey && !e.ctrlKey) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((active + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
              return;
            }
            if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault();
              pick(options[active]!);
              return;
            }
            if (e.key === 'Escape') {
              e.stopPropagation(); // closes the list, not the comment
              setMention(null);
              return;
            }
          }
          onKeyDown?.(e);
        }}
      />
      <Popper open={open} anchorEl={input.current} placement="bottom-start" sx={{ zIndex: 'tooltip' }}>
        <Paper elevation={6}>
          <MenuList dense role="listbox" aria-label="People to mention">
            {options.map((p, i) => (
              // Mouse down, not click: a click comes after the field has lost focus and the list is gone.
              <MenuItem key={p.id} role="option" selected={i === active} aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); pick(p); }}>
                {p.name}
              </MenuItem>
            ))}
          </MenuList>
        </Paper>
      </Popper>
    </>
  );
}
