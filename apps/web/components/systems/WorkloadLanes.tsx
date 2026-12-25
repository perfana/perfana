'use client';

import { type FocusEvent, type KeyboardEvent, useRef, useState } from 'react';
import NextLink from 'next/link';
import { Box, Button, ClickAwayListener, Link, Paper, Popper } from '@mui/material';
import { ChatBubble } from '@mui/icons-material';
import type { SystemRunDetail, SystemRunRef, SystemSummary, SystemWorkload } from '@/lib/api';
import { RESULT_STYLE } from './run-result-style';
import { RunDetails } from './RunDetails';
import { type Attention, attentionCount, attentionLabels, MAX_LANES, sameVersion, shortAge, summarizeVersion, visibleWorkloads } from './system-summary';
import { useRunDialog } from './useRunDialog';

/** As many as the API returns per workload. */
const SLOTS = 8;
const LANE_COLUMNS = `132px repeat(${SLOTS}, minmax(0, 1fr))`;

interface WorkloadLanesProps {
  workloads: SystemWorkload[];
  versions: SystemSummary['versions'];
  runHref: (run: SystemRunRef, extra?: Record<string, string>) => string;
  /** The test runs list, filtered on this environment and workload. */
  laneHref: (lane: SystemWorkload) => string;
  /** Rings the runs this badge counts and fades the others. */
  highlight: Attention | null;
}

/** A lane per environment and workload with its last runs, the latest on the right. */
export function WorkloadLanes({ workloads, versions, runHref, laneHref, highlight }: WorkloadLanesProps) {
  const [showAll, setShowAll] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  const [lanes, setLanes] = useState<HTMLDivElement | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const dialog = useRunDialog();

  const isHighlighted = (run: SystemRunDetail) => highlight !== null && attentionCount(run, highlight) > 0;
  // With nothing to point at, fading every run would only look broken.
  const highlighting = workloads.some((w) => w.runs.some(isHighlighted));
  const visible = visibleWorkloads(workloads, showAll || highlighting);
  const open = visible.flatMap((w) => w.runs).find((run) => run.testRunId === dialog.openId) ?? null;
  const openButton = open && buttons.current.get(open.testRunId);
  const arrowLeft = openButton ? openButton.offsetLeft + openButton.offsetWidth / 2 : 0;

  const closeAndRefocus = () => {
    // Focus first: `show` ignores the focus event while the dialog is kept open, and close() wins after it.
    openButton?.focus();
    dialog.close();
  };

  const handleBlur = (e: FocusEvent) => {
    if (!root.current?.contains(e.relatedTarget as Node | null)) dialog.leave();
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !open) return;
    e.stopPropagation();
    closeAndRefocus();
  };

  return (
    <ClickAwayListener onClickAway={() => dialog.kept && dialog.close()}>
      <Box ref={root} onMouseLeave={dialog.leave} onBlur={handleBlur} onKeyDown={handleKeyDown}>
        <Box ref={setLanes} sx={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: 0.75 }}>
          <Box aria-hidden sx={{ display: 'grid', gridTemplateColumns: LANE_COLUMNS, columnGap: 0.5, fontSize: 11, lineHeight: '16px', color: 'text.secondary' }}>
            <Box component="span" sx={{ whiteSpace: 'nowrap' }}>Environment / Workload</Box>
            <Box component="span" sx={{ gridColumn: 'span 4' }}>Older</Box>
            <Box component="span" sx={{ gridColumn: 'span 4', textAlign: 'right' }}>Latest</Box>
          </Box>

          {visible.map((lane) => {
            const name = `${lane.environment} / ${lane.workload}`;
            const latest = lane.runs[0];
            return (
              <Box key={name} role="group" aria-label={`${name}, last runs, oldest first`} sx={{ display: 'grid', gridTemplateColumns: LANE_COLUMNS, columnGap: 0.5, alignItems: 'center' }}>
                <Box sx={{ minWidth: 0 }}>
                  <Link component={NextLink} href={laneHref(lane)} color="text.primary" underline="hover" sx={{ display: 'block', fontSize: 14, lineHeight: '20px', overflowWrap: 'anywhere' }}>
                    {name}
                  </Link>
                  {latest && (
                    <Box sx={{ display: 'flex', gap: 0.5, color: 'text.secondary', fontSize: 11, lineHeight: '15px', whiteSpace: 'nowrap' }}>
                      {/* Only the version gives way: a long one must not push the age out of view. */}
                      <Box component="span" title={latest.version ?? undefined} sx={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {latest.version ?? 'No version'}
                      </Box>
                      <Box component="span" sx={{ flexShrink: 0 }}>· {shortAge(latest.createdAt)}</Box>
                    </Box>
                  )}
                </Box>
                {Array.from({ length: Math.max(0, SLOTS - lane.runs.length) }, (_, i) => (
                  <Box key={`empty-${i}`} aria-hidden sx={{ height: 28, borderRadius: 0.5, bgcolor: 'action.hover' }} />
                ))}
                {[...lane.runs].reverse().map((run) => {
                  const style = RESULT_STYLE[run.result];
                  const isOpen = run.testRunId === open?.testRunId;
                  const ringed = isHighlighted(run);
                  const inFocus = highlighting ? ringed || isOpen : !open || sameVersion(run, open);
                  return (
                    <Box
                      component="button"
                      type="button"
                      key={run.testRunId}
                      ref={(el: HTMLButtonElement | null) => {
                        if (el) buttons.current.set(run.testRunId, el);
                        else buttons.current.delete(run.testRunId);
                      }}
                      aria-haspopup="dialog"
                      aria-expanded={isOpen}
                      aria-label={`${run.aborted ? 'Aborted' : style.label}, ${name}, ${run.version ? `version ${run.version}` : 'no version'}, ${[shortAge(run.createdAt), ...attentionLabels(run)].join(', ')}`}
                      onMouseEnter={() => dialog.hover(run.testRunId)}
                      onMouseLeave={dialog.cancel}
                      onFocus={(e: FocusEvent) => {
                        // Keyboard only: opening on mouse down could put the dialog under the pointer before the click.
                        if (e.currentTarget.matches(':focus-visible')) dialog.show(run.testRunId);
                      }}
                      onClick={() => dialog.toggle(run.testRunId)}
                      sx={{
                        position: 'relative',
                        height: 28,
                        minWidth: 0,
                        p: 0,
                        border: 0,
                        borderRadius: 0.5,
                        cursor: 'pointer',
                        bgcolor: style.color,
                        color: 'common.white',
                        font: 'inherit',
                        fontSize: 12,
                        fontWeight: 700,
                        opacity: inFocus ? 1 : 0.35,
                        outline: 'none',
                        boxShadow: (theme) =>
                          isOpen || ringed
                            ? `0 0 0 1px ${theme.palette.background.paper}, 0 0 0 3px ${isOpen ? theme.palette.text.primary : theme.palette.primary.main}`
                            : 'none',
                      }}
                    >
                      {style.mark}
                      {run.unreviewed && (
                        <Box
                          component="span"
                          data-testid="unreviewed-mark"
                          sx={{ position: 'absolute', top: -4, right: -4, width: 11, height: 11, borderRadius: '50%', bgcolor: 'primary.main', border: 2, borderColor: 'background.paper' }}
                        />
                      )}
                      {run.unreadComments > 0 && (
                        <Box
                          component="span"
                          data-testid="unread-mark"
                          sx={{ position: 'absolute', bottom: -4, right: -4, width: 15, height: 15, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: 'background.paper', color: 'primary.main' }}
                        >
                          <ChatBubble sx={{ fontSize: 11 }} />
                        </Box>
                      )}
                    </Box>
                  );
                })}
              </Box>
            );
          })}
        </Box>

        {workloads.length > MAX_LANES && (
          <Button size="small" onClick={() => setShowAll(!showAll)} aria-expanded={showAll} sx={{ mt: 0.5, ml: -0.5 }}>
            {showAll ? 'Show fewer workloads' : `Show all ${workloads.length} workloads`}
          </Button>
        )}

        {/* In the card, not in a portal: the pointer and focus stay inside `root` on the way to it. */}
        <Popper
          open={Boolean(open)}
          anchorEl={lanes}
          placement="bottom"
          disablePortal
          modifiers={[
            { name: 'flip', options: { fallbackPlacements: ['top'], padding: 8 } },
            // On a small screen neither side fits: cover the lanes rather than leave the viewport.
            { name: 'preventOverflow', options: { altAxis: true, tether: false, padding: 8 } },
          ]}
          sx={{
            zIndex: 'tooltip',
            width: lanes ? lanes.offsetWidth + 16 : undefined,
            // The padding bridges the gap between the lanes and the dialog for the pointer.
            py: 1,
            '& .arrow': { position: 'absolute', left: arrowLeft + 8 - 6, width: 12, height: 12, bgcolor: 'background.paper', border: 1, borderColor: 'inherit', clipPath: 'polygon(0 0, 100% 0, 0 100%)' },
            '&[data-popper-placement^="bottom"] .arrow': { top: 2, transform: 'rotate(45deg)' },
            '&[data-popper-placement^="top"] .arrow': { bottom: 2, transform: 'rotate(225deg)' },
          }}
        >
          {open && (
            <Paper
              role="dialog"
              aria-label={`Test run ${open.testRunId}`}
              elevation={8}
              onMouseEnter={dialog.cancel}
              sx={{ border: 1, borderColor: dialog.kept ? 'text.secondary' : 'divider', borderRadius: 1 }}
            >
              <Box className="arrow" aria-hidden />
              <Box sx={{ maxHeight: 'calc(100vh - 32px)', overflowY: 'auto' }}>
                <RunDetails
                  run={open}
                  versionSummary={summarizeVersion(open.version ? versions[open.version] : undefined)}
                  href={runHref(open)}
                  commentsHref={runHref(open, { comments: 'next' })}
                  kept={dialog.kept}
                  onClose={closeAndRefocus}
                />
              </Box>
            </Paper>
          )}
        </Popper>
      </Box>
    </ClickAwayListener>
  );
}
