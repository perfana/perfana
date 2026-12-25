'use client';

import NextLink from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  Alert, alpha, Box, Button, Chip, Link, Paper, Skeleton, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tooltip, Typography,
} from '@mui/material';
import type { Theme } from '@mui/material/styles';
import { format, parseISO } from 'date-fns';
import { fetchManagementSummary, type ManagementSummary, type Release, type ReleaseWorkload } from '@/lib/api';
import { useOrganizationContext } from '@/lib/contexts/organization-context';
import { RESULT_STYLE } from '@/components/systems/run-result-style';
import { healthState } from '@/components/systems/system-summary';
import { describeWorkload, passRate, rankSystems, releaseVerdict, workloadFigures } from './management-summary';

const STATE_COLOR = { good: 'success', warning: 'warning', bad: 'error' } as const;

const tint = (state: keyof typeof STATE_COLOR) => (theme: Theme) => alpha(theme.palette[STATE_COLOR[state]].main, 0.35);

const systemHref = (name: string) => `/test-runs?${new URLSearchParams({ system: name })}`;

function ReleaseCard({ release, organizationId }: { release: Release; organizationId: string | null }) {
  const verdict = releaseVerdict(release);
  const runHref = (w: ReleaseWorkload) =>
    `/test-runs/${encodeURIComponent(w.testRunId)}?${new URLSearchParams({
      system: release.systemName,
      environment: w.environment,
      workload: w.workload,
      ...(organizationId ? { organizationId } : {}),
    })}`;
  return (
    <Paper variant="outlined" component="article" aria-label={`${release.systemName} ${release.version}`} sx={{ minWidth: 0 }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 1, px: 2, py: 1.5 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{release.systemName}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>Version {release.version}</Typography>
        </Box>
        <Chip
          size="small"
          label={verdict.text}
          sx={{ fontWeight: 600, ...(verdict.state !== 'none' && { bgcolor: tint(verdict.state) }) }}
        />
      </Box>
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {release.workloads.map((w) => {
          const style = RESULT_STYLE[w.result];
          const figures = workloadFigures(w);
          return (
            <Box component="li" key={w.testRunId} sx={{ px: 2, py: 1.25, borderTop: 1, borderColor: 'divider' }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Box aria-hidden sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: style.color, flexShrink: 0 }} />
                <Link component={NextLink} href={runHref(w)} underline="hover" variant="body2" sx={{ fontWeight: 600, color: 'readable.primary', minWidth: 0, overflowWrap: 'anywhere' }}>
                  {w.environment} / {w.workload}
                </Link>
                <Typography variant="caption" color="text.secondary" sx={{ ml: 'auto', whiteSpace: 'nowrap' }}>
                  {style.label} · {format(new Date(w.startTime), 'd MMM')}
                </Typography>
              </Box>
              <Typography variant="body2" sx={{ mt: 0.25, overflowWrap: 'anywhere' }}>{describeWorkload(w)}</Typography>
              {figures && <Typography variant="caption" color="text.secondary" component="div">{figures}</Typography>}
            </Box>
          );
        })}
      </Box>
      {release.untested.length > 0 && (
        <Typography variant="body2" sx={{ px: 2, py: 1.25, borderTop: 1, borderColor: 'divider', color: 'readable.warning', overflowWrap: 'anywhere' }}>
          Not tested with this version: {release.untested.map((u) => `${u.environment} / ${u.workload}`).join(', ')}
        </Typography>
      )}
    </Paper>
  );
}

function RateCell({ cells, title }: { cells: Array<{ passed: number; failed: number; runs: number }>; title: string }) {
  const rate = passRate(cells);
  const runs = cells.reduce((sum, c) => sum + c.runs, 0);
  const passed = cells.reduce((sum, c) => sum + c.passed, 0);
  const judged = passed + cells.reduce((sum, c) => sum + c.failed, 0);
  if (runs === 0) return <TableCell sx={{ p: 0.25, border: 0 }} />;
  const text = `${title}: ${rate === null ? `${runs} test run${runs === 1 ? '' : 's'} without a result` : `${passed} of ${judged} test run${judged === 1 ? '' : 's'} passed`}`;
  return (
    <TableCell sx={{ p: 0.25, border: 0 }}>
      <Tooltip title={text} describeChild>
        <Box
          tabIndex={0}
          sx={{ minWidth: 48, py: 1, borderRadius: 0.5, textAlign: 'center', fontSize: 13, fontWeight: 500, bgcolor: rate === null ? 'action.selected' : tint(healthState(rate)) }}
        >
          {rate === null ? '–' : `${rate}%`}
        </Box>
      </Tooltip>
    </TableCell>
  );
}

function Heatmap({ data }: { data: ManagementSummary }) {
  const systems = rankSystems(data.systems);
  const idle = data.systems.length - systems.length;
  if (systems.length === 0) {
    return <Typography color="text.secondary">No test runs finished in the last {data.weeks.length} weeks.</Typography>;
  }
  const head = { p: 0.25, border: 0, textAlign: 'center', fontSize: 12, color: 'text.secondary', whiteSpace: 'nowrap' } as const;
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <TableContainer>
        {/* base.css gives every table a background, a row hover and uppercase headers. */}
        <Table
          size="small"
          aria-label="Passed test runs per system and week"
          sx={{ '&&, && tr, && tr:hover, && th': { bgcolor: 'transparent', boxShadow: 'none' }, '&& th': { textTransform: 'none', letterSpacing: 'normal' } }}
        >
          <TableHead>
            <TableRow>
              <TableCell sx={{ ...head, textAlign: 'left' }}>System</TableCell>
              {data.weeks.map((week) => <TableCell key={week} sx={head}>{format(parseISO(week), 'd MMM')}</TableCell>)}
              <TableCell sx={{ ...head, fontWeight: 600 }}>Total</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {systems.map((system) => (
              <TableRow key={system.id}>
                <TableCell component="th" scope="row" sx={{ p: 0.25, pr: 2, border: 0, minWidth: 140, maxWidth: 260, overflowWrap: 'anywhere' }}>
                  <Link component={NextLink} href={systemHref(system.name)} underline="hover" variant="body2" sx={{ fontWeight: 600, color: 'readable.primary' }}>
                    {system.name}
                  </Link>
                </TableCell>
                {system.weeks.map((cell, i) => (
                  <RateCell key={data.weeks[i]} cells={[cell]} title={`Week of ${format(parseISO(data.weeks[i]!), 'd MMM')}`} />
                ))}
                <RateCell cells={system.weeks} title={`Last ${data.weeks.length} weeks`} />
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5 }}>
        Share of the test runs that passed: green from 80%, orange from 50%, red below that. A dash is a week with test runs but no result, an empty week had no test runs.
        {idle > 0 && ` ${idle} system${idle === 1 ? ' was' : 's were'} not tested in these weeks.`}
      </Typography>
    </Paper>
  );
}

/** How the systems do over time and whether their newest versions are good, for who does not open test runs. */
export function ManagementSection() {
  const { currentOrganizationId } = useOrganizationContext();
  const { data, isError, refetch } = useQuery({
    queryKey: ['management', currentOrganizationId],
    queryFn: () => fetchManagementSummary(currentOrganizationId || undefined),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });

  if (!data) {
    return isError ? (
      <Alert severity="error" action={<Button size="small" color="inherit" onClick={() => refetch()}>Retry</Button>}>
        Could not load the management overview
      </Alert>
    ) : (
      <Skeleton variant="rounded" height={320} />
    );
  }
  return (
    <>
      <Box component="section" aria-labelledby="releases-title" sx={{ mb: 5 }}>
        <Typography id="releases-title" variant="h6" component="h2">Release scorecard</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          The version of each system that was tested last, against the version before it
        </Typography>
        {data.releases.length === 0 ? (
          <Typography color="text.secondary">No test run of the last {data.weeks.length} weeks has a version. Set the version when you start a test to see it here.</Typography>
        ) : (
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'repeat(2, minmax(0, 1fr))' }, gap: 2, alignItems: 'start' }}>
            {data.releases.map((r) => <ReleaseCard key={r.systemId} release={r} organizationId={currentOrganizationId} />)}
          </Box>
        )}
      </Box>
      <Box component="section" aria-labelledby="heatmap-title" sx={{ mb: 5 }}>
        <Typography id="heatmap-title" variant="h6" component="h2">Systems per week</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>The systems that fail most are on top</Typography>
        <Heatmap data={data} />
      </Box>
    </>
  );
}
