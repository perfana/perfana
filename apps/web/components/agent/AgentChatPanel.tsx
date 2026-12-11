'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, type UIMessage } from 'ai';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Drawer,
  Fab,
  IconButton,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { AutoAwesome, Close, DeleteSweep, Send, Stop, Build } from '@mui/icons-material';
import { authenticatedFetch } from '@/lib/api';
import { env } from '@/lib/env';
import { readFromStorage, removeFromStorage, writeToStorage } from '@/lib/safe-storage';

/**
 * "Ask Perfana": the in-app AI agent, docked on the right of a test run page. The API keeps no
 * history (Phase 1); the API streams each turn and runs the Perfana MCP tools as the signed-in user.
 * The conversation is kept per run in this browser's localStorage, so a link the agent gave (it opens
 * a new tab) or a reload finds it again. Only the text is kept: tool results can run to hundreds of
 * kilobytes, and a stored tool part without its output would be rejected when the history is sent back.
 */

const MAX_STORED_MESSAGES = 60;
const storageKey = (testRunId: string) => `perfana.agent.chat.${testRunId}`;

/** What is stored: each message with its text parts only, the last MAX_STORED_MESSAGES. */
export function toStoredMessages(messages: UIMessage[]): UIMessage[] {
  return messages
    .map((m) => ({ ...m, parts: m.parts.filter((p) => p.type === 'text') }))
    .filter((m) => m.parts.length > 0)
    .slice(-MAX_STORED_MESSAGES);
}

type AgentStatus = { available: true; provider: string; model: string; source: string } | { available: false; reason: string };

const QUICK_ACTIONS = [
  { label: 'Analyse this run', prompt: 'Analyse this run: verdict, the most likely root cause with evidence, and what to do next.' },
  { label: 'Why did it regress?', prompt: 'Why did this run regress against its baseline? Investigate the regressions and tell me the most likely cause.' },
  { label: 'Write an investigation', prompt: 'Analyse this run and write your findings back to Perfana as comments and a draft investigation.' },
  { label: 'Generate a report', prompt: 'Generate a report for this run with the default template and give me the link.' },
];

const PANEL_WIDTH = 460;

/** authenticatedFetch takes a string URL and plain-object headers; the transport may send either form. */
const agentFetch: typeof fetch = (input, init) =>
  authenticatedFetch(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, {
    ...init,
    headers: Object.fromEntries(new Headers(init?.headers).entries()),
  });

const toolLabel = (name: string) => name.replace(/^mcp__perfana__/, '').replace(/_/g, ' ');

function ToolChip({ name, state }: { name: string; state: string }) {
  const running = state === 'input-streaming' || state === 'input-available';
  return (
    <Chip
      size="small"
      variant="outlined"
      icon={running ? <CircularProgress size={12} /> : <Build sx={{ fontSize: 14 }} />}
      label={toolLabel(name)}
      color={state === 'output-error' ? 'error' : 'default'}
      sx={{ my: 0.25, mr: 0.5, fontSize: 12 }}
    />
  );
}

function MessageView({ message }: { message: UIMessage }) {
  const isUser = message.role === 'user';
  return (
    <Box sx={{ alignSelf: isUser ? 'flex-end' : 'stretch', maxWidth: isUser ? '85%' : '100%' }}>
      <Box
        sx={{
          px: isUser ? 1.5 : 0,
          py: isUser ? 1 : 0,
          borderRadius: 2,
          bgcolor: isUser ? 'action.selected' : 'transparent',
          fontSize: 14,
          '& p': { my: 0.75 },
          '& table': { borderCollapse: 'collapse', fontSize: 13, my: 1, display: 'block', maxWidth: '100%', overflowX: 'auto' },
          '& th, & td': { border: 1, borderColor: 'divider', px: 0.75, py: 0.25 },
          '& pre, & code': { fontFamily: 'monospace', fontSize: 12 },
          '& pre': { overflowX: 'auto' },
          '& a': { color: 'readable.primary' },
        }}
      >
        {message.parts.map((part, i) => {
          if (part.type === 'text') {
            return isUser ? (
              <Typography key={i} sx={{ whiteSpace: 'pre-wrap', fontSize: 14 }}>
                {part.text}
              </Typography>
            ) : (
              <ReactMarkdown key={i} remarkPlugins={[remarkGfm]} components={{ a: (p) => <a {...p} target="_blank" rel="noreferrer" /> }}>
                {part.text}
              </ReactMarkdown>
            );
          }
          if (part.type === 'dynamic-tool') return <ToolChip key={i} name={part.toolName} state={part.state} />;
          if (part.type.startsWith('tool-')) {
            const p = part as { type: string; state: string };
            return <ToolChip key={i} name={p.type.slice(5)} state={p.state} />;
          }
          return null;
        })}
      </Box>
    </Box>
  );
}

export function AgentChatPanel({ testRunId }: { testRunId: string }) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const transport = useMemo(
    () => new DefaultChatTransport({ api: `${env.API_URL}/agent/chat`, fetch: agentFetch, body: { testRunId } }),
    [testRunId],
  );
  const { messages, sendMessage, status: chatStatus, stop, error, setMessages, clearError } = useChat({ id: `agent-${testRunId}`, transport });
  const busy = chatStatus === 'submitted' || chatStatus === 'streaming';

  // Restore after mount, not as useChat's initial messages: the page is server-rendered and the
  // drawer's content is in the DOM while closed, so a stored history would not match the server HTML.
  useEffect(() => {
    const stored = readFromStorage<UIMessage[]>(storageKey(testRunId), []);
    if (Array.isArray(stored) && stored.length > 0) setMessages(stored);
  }, [testRunId, setMessages]);

  // Save once a turn has finished, not on every streamed token. An empty list is never written:
  // on mount it is the not-yet-restored state, and only New conversation clears the stored chat.
  useEffect(() => {
    if (!busy && messages.length > 0) writeToStorage(storageKey(testRunId), toStoredMessages(messages));
  }, [messages, busy, testRunId]);

  const newConversation = () => {
    setMessages([]);
    removeFromStorage(storageKey(testRunId));
  };

  // Asked on load, not on open: the button only appears when an agent is configured for the run.
  useEffect(() => {
    let live = true;
    authenticatedFetch(`/agent/status?testRunId=${encodeURIComponent(testRunId)}`)
      .then(async (r) => live && setStatus(r.ok ? await r.json() : { available: false, reason: `The agent is unavailable (${r.status})` }))
      .catch(() => live && setStatus({ available: false, reason: 'The agent is unavailable' }));
    return () => {
      live = false;
    };
  }, [testRunId]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages]);

  const send = (text: string) => {
    if (!text.trim() || busy) return;
    clearError();
    sendMessage({ text: text.trim() });
    setInput('');
  };

  if (status?.available !== true) return null;

  return (
    <>
      {!open && (
        <Tooltip title="Ask Perfana: discuss, analyse and report on this run with the AI agent" placement="left">
          <Fab
            color="primary"
            variant="extended"
            onClick={() => setOpen(true)}
            sx={{ position: 'fixed', right: 24, bottom: 24, zIndex: (t) => t.zIndex.drawer - 1, textTransform: 'none' }}
          >
            <AutoAwesome sx={{ mr: 1 }} />
            Ask Perfana
          </Fab>
        </Tooltip>
      )}
      <Drawer
        anchor="right"
        variant="persistent"
        open={open}
        PaperProps={{ sx: { width: { xs: '100%', sm: PANEL_WIDTH }, display: 'flex', flexDirection: 'column' } }}
      >
        <Stack direction="row" alignItems="center" sx={{ px: 2, py: 1.5, borderBottom: 1, borderColor: 'divider' }}>
          <AutoAwesome color="primary" sx={{ mr: 1 }} />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="subtitle1" fontWeight={600}>
              Ask Perfana
            </Typography>
            <Typography variant="caption" color="text.secondary" noWrap component="div">
              {`${testRunId} · ${status.provider}/${status.model}`}
            </Typography>
          </Box>
          <Tooltip title="New conversation">
            <span>
              <IconButton size="small" onClick={newConversation} disabled={busy || messages.length === 0} aria-label="New conversation">
                <DeleteSweep fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
          <IconButton size="small" onClick={() => setOpen(false)} aria-label="Close Ask Perfana">
            <Close fontSize="small" />
          </IconButton>
        </Stack>

        <Box ref={scrollRef} sx={{ flex: 1, overflowY: 'auto', px: 2, py: 2, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {messages.length === 0 && (
            <Box>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                Ask about this run, or start with one of these. Comments, investigations and reports the agent writes are
                marked as AI drafts; you review and publish them.
              </Typography>
              <Stack direction="row" flexWrap="wrap" gap={1}>
                {QUICK_ACTIONS.map((a) => (
                  <Button key={a.label} size="small" variant="outlined" onClick={() => send(a.prompt)} sx={{ textTransform: 'none' }}>
                    {a.label}
                  </Button>
                ))}
              </Stack>
            </Box>
          )}
          {messages.map((m) => (
            <MessageView key={m.id} message={m} />
          ))}
          {chatStatus === 'submitted' && <CircularProgress size={18} />}
          {error && <Alert severity="error">{error.message || 'The agent failed'}</Alert>}
        </Box>

        <Box
          component="form"
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
          sx={{ p: 1.5, borderTop: 1, borderColor: 'divider', display: 'flex', gap: 1, alignItems: 'flex-end' }}
        >
          <TextField
            fullWidth
            multiline
            maxRows={6}
            size="small"
            placeholder="Ask about this run…"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send(input);
              }
            }}
            inputProps={{ 'aria-label': 'Message to Ask Perfana' }}
          />
          {busy ? (
            <IconButton onClick={() => stop()} aria-label="Stop" color="primary">
              <Stop />
            </IconButton>
          ) : (
            <IconButton type="submit" disabled={!input.trim()} aria-label="Send" color="primary">
              <Send />
            </IconButton>
          )}
        </Box>
      </Drawer>
    </>
  );
}
