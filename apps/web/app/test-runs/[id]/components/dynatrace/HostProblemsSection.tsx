'use client';

import {
  Box,
  Paper,
  Typography,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Chip
} from '@mui/material';
import { Warning, CheckCircle } from '@mui/icons-material';
import { HostProblemResponse } from '@/lib/dynatrace';

/**
 * Dynatrace's problem `severityLevel` values. The chip used to key on
 * CRITICAL/HIGH/MEDIUM/LOW, which Dynatrace never sends, so every chip was grey.
 */
const SEVERITY_TONES: Record<string, SeverityTone> = {
  AVAILABILITY: 'error',
  ERROR: 'error',
  PERFORMANCE: 'warning',
  RESOURCE_CONTENTION: 'warning',
  MONITORING_UNAVAILABLE: 'warning',
  CUSTOM_ALERT: 'info',
  INFO: 'info',
};

const SEVERITY_LABELS: Record<string, string> = {
  AVAILABILITY: 'Availability',
  ERROR: 'Error',
  PERFORMANCE: 'Performance',
  RESOURCE_CONTENTION: 'Resource contention',
  MONITORING_UNAVAILABLE: 'Monitoring unavailable',
  CUSTOM_ALERT: 'Custom alert',
  INFO: 'Info',
};

export type SeverityTone = 'error' | 'warning' | 'info' | 'default';

export function severityTone(severityLevel: string | null | undefined): SeverityTone {
  return SEVERITY_TONES[(severityLevel ?? '').trim().toUpperCase()] ?? 'default';
}

/** Known levels get a readable label; an unknown one is title-cased from its code. */
export function severityLabel(severityLevel: string | null | undefined): string {
  const key = (severityLevel ?? '').trim().toUpperCase();
  if (!key) return 'Unknown';
  return SEVERITY_LABELS[key]
    ?? key.toLowerCase().split('_').filter(Boolean)
      .map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
      .join(' ');
}

interface HostProblemsSectionProps {
  problems: HostProblemResponse[];
}

export default function HostProblemsSection({
  problems
}: HostProblemsSectionProps) {
  const formatTimestamp = (timestamp: string): string => {
    return new Date(timestamp).toLocaleString();
  };

  const formatTimeRange = (start: string, end?: string): string => {
    const startTime = formatTimestamp(start);
    if (!end) return `${startTime} - Ongoing`;
    return `${startTime} - ${formatTimestamp(end)}`;
  };

  return (
    <Paper
      elevation={1}
      sx={{
        p: 4,
        borderRadius: 3,
        backgroundColor: 'background.paper',
        border: '1px solid',
        borderColor: 'divider',
      }}
    >
      <Box sx={{ mb: 3 }}>
        <Typography variant="h6" sx={{ fontWeight: 700, color: 'text.primary', mb: 0.5 }}>
          Problems & Health Status
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Detected issues and health events during test execution
        </Typography>
      </Box>

      {problems.length === 0 ? (
        <Box
          sx={{
            p: 4,
            textAlign: 'center',
            borderRadius: 2,
            backgroundColor: 'rgba(76, 175, 80, 0.05)',
            border: '1px solid rgba(76, 175, 80, 0.2)',
          }}
        >
          <CheckCircle
            sx={{
              fontSize: '3rem',
              color: 'rgba(76, 175, 80, 0.8)',
              mb: 1,
            }}
          />
          <Typography variant="body1" sx={{ fontWeight: 600, color: 'rgba(76, 175, 80, 0.8)' }}>
            No problems detected during test
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            Host was healthy throughout the test execution
          </Typography>
        </Box>
      ) : (
        <TableContainer>
          <Table>
            <TableHead>
              <TableRow>
                <TableCell>Severity</TableCell>
                <TableCell>Problem Title</TableCell>
                <TableCell>Status</TableCell>
                <TableCell>Time Range</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {problems.map((problem) => (
                <TableRow key={problem.problemId} hover>
                  <TableCell>
                    {/* `color` + outlined uses the palette's `.main` shade, which reads
                        on both surfaces; no hand-picked hex or `.dark` shade here. */}
                    <Chip
                      icon={<Warning />}
                      label={severityLabel(problem.severityLevel)}
                      title={problem.severityLevel}
                      size="small"
                      color={severityTone(problem.severityLevel)}
                      variant="outlined"
                      sx={{ fontWeight: 600 }}
                    />
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" sx={{ fontWeight: 500 }}>
                      {problem.title}
                    </Typography>
                    {problem.impactLevel && (
                      <Typography variant="caption" color="text.secondary">
                        Impact: {problem.impactLevel}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell>
                    <Chip
                      label={problem.status}
                      size="small"
                      color={problem.status === 'RESOLVED' ? 'success' : 'warning'}
                      variant="outlined"
                    />
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" color="text.secondary">
                      {formatTimeRange(problem.startTime, problem.endTime)}
                    </Typography>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Paper>
  );
}
