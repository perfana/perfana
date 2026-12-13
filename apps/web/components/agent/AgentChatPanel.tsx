'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, type UIMessage } from 'ai';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Drawer,
  Fab,
  IconButton,
  Stack,
  TextField,
  Tooltip,
  Typography,
  useTheme,
} from '@mui/material';
import { AutoAwesome, Close, DeleteSweep, Send, Stop } from '@mui/icons-material';
import { authenticatedFetch } from '@/lib/api';
import { env } from '@/lib/env';
import { readFromStorage, removeFromStorage, writeToStorage } from '@/lib/safe-storage';
import ResponsivePlot from '@/components/ResponsivePlot';
import { CardStateContext, viewStateOf, type CardStateStore } from './agent-card-state';

/**
 * "Ask Perfana": the in-app AI agent, docked on the right of a test run page. The API keeps no
 * history (Phase 1); the API streams each turn and runs the Perfana MCP tools as the signed-in user.
 * The conversation is kept per run in this browser's localStorage, so a link the agent gave (it opens
 * a new tab) or a reload finds it again. Only the text is kept: tool results can run to hundreds of
 * kilobytes, and a stored tool part without its output would be rejected when the history is sent back.
 */

const MAX_STORED_MESSAGES = 60;
const storageKey = (testRunId: string) => `perfana.agent.chat.${testRunId}`;

/**
 * Where a link in the chat opens. A link to this Perfana (same origin, or relative) opens in the
 * same tab; the conversation is kept in localStorage, so it survives the page change. An external
 * link opens in a new tab. Ctrl/Cmd-click and middle-click open any link in a new tab, as usual.
 */
export function linkTargetFor(href: string | undefined, currentOrigin: string): '_blank' | undefined {
  if (!href) return '_blank';
  try {
    return new URL(href, currentOrigin).origin === currentOrigin ? undefined : '_blank';
  } catch {
    return '_blank';
  }
}

/** What is stored: each message with its text parts only, the last MAX_STORED_MESSAGES. */
export function toStoredMessages(messages: UIMessage[]): UIMessage[] {
  return messages
    .map((m) => ({ ...m, parts: m.parts.filter((p) => p.type === 'text') }))
    .filter((m) => m.parts.length > 0)
    .slice(-MAX_STORED_MESSAGES);
}

const CHART_MAX_SERIES = 6;
const CHART_MAX_POINTS = 500;

/**
 * `line` joins points in the order given, so it is for a series over time. `bar` draws one bar per x
 * category, side by side per series, so it is for comparing named things (spans, transactions, runs).
 */
export type ChartSpec = {
  title?: string;
  type: 'line' | 'bar';
  series: { name: string; x: (string | number)[]; y: (number | null)[] }[];
};

/**
 * The spec an agent wrote in a `chart` block, or null when it cannot be drawn. A series needs `x` and
 * `y` of one length; a non-numeric y becomes a gap rather than dropping the series.
 */
export function parseChartSpec(raw: string): ChartSpec | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const list = (parsed as { series?: unknown } | null)?.series;
  if (!Array.isArray(list)) return null;
  const series = list
    .flatMap((s) => {
      const { name, x, y } = (s ?? {}) as { name?: unknown; x?: unknown; y?: unknown };
      if (!Array.isArray(x) || !Array.isArray(y) || x.length === 0 || x.length !== y.length) return [];
      const n = Math.min(x.length, CHART_MAX_POINTS);
      const ys = y.slice(0, n).map((v) => (v === null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v)));
      return [{ name: String(name ?? ''), x: x.slice(0, n) as (string | number)[], y: ys }];
    })
    .slice(0, CHART_MAX_SERIES);
  if (series.length === 0) return null;
  const title = typeof (parsed as { title?: unknown }).title === 'string' ? (parsed as { title: string }).title : undefined;
  const type = (parsed as { type?: unknown }).type === 'bar' ? 'bar' : 'line';
  return { title, type, series };
}

function ChatChart({ spec }: { spec: ChartSpec }) {
  const theme = useTheme();
  return (
    <Box sx={{ my: 1, p: 1, border: 1, borderColor: 'divider', borderRadius: 1 }}>
      <ResponsivePlot
        data={spec.series.map((s) =>
          spec.type === 'bar'
            ? { type: 'bar' as const, name: s.name, x: s.x, y: s.y }
            : { type: 'scatter' as const, mode: 'lines' as const, name: s.name, x: s.x, y: s.y },
        )}
        layout={{
          title: spec.title ? { text: spec.title, font: { size: 13, color: theme.palette.text.primary } } : undefined,
          height: 260,
          margin: { l: 56, r: 24, t: spec.title ? 32 : 12, b: 32 },
          barmode: 'group',
          paper_bgcolor: 'rgba(0,0,0,0)',
          plot_bgcolor: 'rgba(0,0,0,0)',
          font: { color: theme.palette.text.secondary, size: 11 },
          xaxis: { gridcolor: theme.palette.divider, zerolinecolor: theme.palette.divider, automargin: true },
          yaxis: { gridcolor: theme.palette.divider, zerolinecolor: theme.palette.divider },
          showlegend: spec.series.length > 1,
          legend: { orientation: 'h', y: -0.2 },
        }}
        config={{ displayModeBar: false, responsive: true }}
        style={{ width: '100%' }}
        useResizeHandler
      />
    </Box>
  );
}

/** A `chart` block is drawn; any other code block keeps its <pre>. Half-streamed JSON stays as code. */
function MarkdownPre({ children }: { children?: ReactNode }) {
  const code = children as { props?: { className?: string; children?: unknown } } | undefined;
  if (code?.props?.className === 'language-chart') {
    const spec = parseChartSpec(String(code.props.children ?? '').trim());
    if (spec) return <ChatChart spec={spec} />;
  }
  return <pre>{children}</pre>;
}

type AgentStatus ={ available: true; provider: string; model: string; source: string } | { available: false; reason: string };

const QUICK_ACTIONS = [
  { label: 'Analyse this run', prompt: 'Analyse this run: verdict, the most likely root cause with evidence, and what to do next.' },
  { label: 'Why did it regress?', prompt: 'Why did this run regress against its baseline? Investigate the regressions and tell me the most likely cause.' },
  { label: 'Write an investigation', prompt: 'Analyse this run and write your findings back to Perfana as comments and a draft investigation.' },
  { label: 'Generate a report', prompt: 'Generate a report for this run with the default template and give me the link.' },
];

const PANEL_WIDTH = 460;
const PANEL_MIN_WIDTH = 320;
/** Widest the panel may be, as a share of the window, so the run page keeps room to read. */
const clampPanelWidth = (w: number) => Math.round(Math.min(Math.max(w, PANEL_MIN_WIDTH), window.innerWidth * 0.8));

/** authenticatedFetch takes a string URL and plain-object headers; the transport may send either form. */
const agentFetch: typeof fetch = (input, init) =>
  authenticatedFetch(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, {
    ...init,
    headers: Object.fromEntries(new Headers(init?.headers).entries()),
  });

const toolLabel = (name: string) => name.replace(/^mcp__perfana__/, '').replace(/_/g, ' ');

type ToolCall = { name: string; state: string };

/** The tool calls in one message, in order. */
export function toolCallsOf(message: UIMessage): ToolCall[] {
  const calls: ToolCall[] = [];
  for (const part of message.parts) {
    if (part.type === 'dynamic-tool') calls.push({ name: part.toolName, state: part.state });
    else if (part.type.startsWith('tool-')) {
      const p = part as { type: string; state: string };
      calls.push({ name: p.type.slice(5), state: p.state });
    }
  }
  return calls;
}

/**
 * One line for all of a message's tool calls ("Used 23 tools"), so the tools do not take a row
 * each. Click it to see the names as plain text.
 */
function ToolActivity({ tools }: { tools: ToolCall[] }) {
  const [open, setOpen] = useState(false);
  const running = tools.filter((t) => t.state === 'input-streaming' || t.state === 'input-available').length;
  const failed = tools.filter((t) => t.state === 'output-error').length;
  const plural = tools.length === 1 ? '' : 's';
  const summary =
    running > 0
      ? `Working: ${tools.length} tool call${plural}`
      : `Used ${tools.length} tool${plural}${failed > 0 ? ` (${failed} failed)` : ''}`;
  return (
    <Box sx={{ my: 0.5 }}>
      <Button
        size="small"
        color="inherit"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        startIcon={running > 0 ? <CircularProgress size={12} /> : undefined}
        sx={{ textTransform: 'none', fontSize: 12, color: 'text.secondary', px: 0.5, minWidth: 0 }}
      >
        {summary} {open ? '▴' : '▾'}
      </Button>
      {open && (
        <Typography sx={{ fontSize: 12, color: 'text.secondary', pl: 0.5, whiteSpace: 'pre-wrap' }}>
          {tools.map((t) => toolLabel(t.name)).join(' · ')}
        </Typography>
      )}
    </Box>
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
        {toolCallsOf(message).length > 0 && <ToolActivity tools={toolCallsOf(message)} />}
        {message.parts.map((part, i) => {
          if (part.type === 'text') {
            return isUser ? (
              <Typography key={i} sx={{ whiteSpace: 'pre-wrap', fontSize: 14 }}>
                {part.text}
              </Typography>
            ) : (
              <ReactMarkdown key={i} remarkPlugins={[remarkGfm]} components={{
                  a: (p) => {
                    const target = linkTargetFor(p.href, window.location.origin);
                    return <a {...p} target={target} rel={target ? 'noreferrer' : undefined} />;
                  },
                  pre: MarkdownPre,
                }}>
                {part.text}
              </ReactMarkdown>
            );
          }
          return null;
        })}
      </Box>
    </Box>
  );
}

/**
 * Wraps the run page's content. When the drawer is open on a wide screen the content gets a right
 * margin of the panel's width, so it reflows beside the drawer instead of sitting under it.
 */
export function AgentChatPanel({ testRunId, children }: { testRunId: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [cardStates] = useState<CardStateStore>(() => new Map());
  const [width, setWidth] = useState(PANEL_WIDTH);
  const [resizing, setResizing] = useState(false);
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
    sendMessage({ text: text.trim() }, { body: { viewState: viewStateOf(cardStates) } });
    setInput('');
  };

  const available = status?.available === true;

  // Always the same tree, agent or not: a status that lands after mount must not remount the cards.
  return (
    <CardStateContext.Provider value={cardStates}>
      {/* No transition while dragging: a 225 ms margin would trail the pointer. */}
      <Box sx={{ mr: { sm: open ? `${width}px` : 0 }, transition: resizing ? 'none' : 'margin-right 225ms' }}>{children}</Box>
      {available && (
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
        PaperProps={{ sx: { width: { xs: '100%', sm: width }, display: 'flex', flexDirection: 'column' } }}
      >
        {/* Drag the left edge (or use the arrow keys) to resize. Full width on phones, so no handle there. */}
        <Box
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize Ask Perfana"
          aria-valuenow={width}
          aria-valuemin={PANEL_MIN_WIDTH}
          tabIndex={0}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setResizing(true);
          }}
          onPointerMove={(e) => {
            if (resizing) setWidth(clampPanelWidth(window.innerWidth - e.clientX));
          }}
          onPointerUp={() => setResizing(false)}
          onPointerCancel={() => setResizing(false)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') setWidth((w) => clampPanelWidth(w + 16));
            if (e.key === 'ArrowRight') setWidth((w) => clampPanelWidth(w - 16));
          }}
          sx={{
            display: { xs: 'none', sm: 'block' },
            position: 'absolute',
            left: 0,
            top: 0,
            bottom: 0,
            width: 6,
            cursor: 'col-resize',
            zIndex: 1,
            '&:hover, &:focus-visible': { bgcolor: 'action.hover' },
          }}
        />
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
      )}
    </CardStateContext.Provider>
  );
}
