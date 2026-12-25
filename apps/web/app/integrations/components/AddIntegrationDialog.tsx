'use client';

import {
  Box,
  Typography,
  Grid,
  Card,
  CardContent,
  Button,
  Avatar,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
} from '@mui/material';
import {
  Timeline,
  LocalFireDepartment,
  Speed,
  Article, BugReport, MenuBook,
} from '@mui/icons-material';
import { IntegrationType, IntegrationTypeDefinition } from '../types';

/**
 * Integration type definitions for Add Integration dialog
 */
export const INTEGRATION_TYPES: IntegrationTypeDefinition[] = [
  {
    id: 'grafana',
    name: 'Grafana',
    description: 'Powerful visualization and monitoring platform for creating interactive dashboards and alerting on your metrics.',
    category: 'Visualization',
    icon: <Timeline />,
    color: '#F46800',
    features: ['Dashboard Visualization', 'Alerting', 'Snapshots', 'Multiple Data Sources'],
  },
  {
    id: 'dynatrace',
    name: 'Dynatrace',
    description: 'All-in-one APM and observability platform providing deep insights into application performance, infrastructure monitoring, and real user experience.',
    category: 'APM',
    icon: <Speed />,
    color: '#1496FF',
    features: ['APM', 'Real User Monitoring', 'Infrastructure Monitoring', 'Distributed Tracing', 'AI-Powered Analysis'],
  },
  {
    id: 'pyroscope',
    name: 'Pyroscope',
    description: 'Continuous profiling platform that helps you understand CPU, memory, and other resource usage patterns in your applications.',
    category: 'Profiling',
    icon: <LocalFireDepartment />,
    color: '#FF6B35',
    features: ['CPU Profiling', 'Memory Profiling', 'Goroutine Profiling', 'Flame Graphs'],
  },
  {
    id: 'tracing',
    name: 'Distributed Tracing',
    description: 'Connect distributed tracing platforms (Tempo, Jaeger, Elastic APM) to analyze request flows and identify bottlenecks across microservices.',
    category: 'Distributed Tracing',
    icon: <Timeline />,
    color: '#9C27B0',
    features: ['Request Flow Analysis', 'Service Dependencies', 'Latency Breakdown', 'Error Tracking'],
  },
  {
    id: 'splunk',
    name: 'Splunk',
    description: 'Turn Splunk log events into metrics per test run: error and warning counts, exceptions by type, or any value your logs carry. They take part in anomaly detection, SLOs, graphs and reports like any other metric.',
    category: 'Logs',
    icon: <Article />,
    color: '#65A637',
    features: ['Log levels over time', 'Errors by host', 'Exceptions by type', 'SPL filters'],
  },
  {
    id: 'loki',
    name: 'Loki',
    description: 'Turn Loki logs into metrics per test run through the Loki datasource on your Grafana: lines by level, errors by service, log volume, or any value your logs carry. The run page shows top log patterns, new ones since the baseline, and the latest error lines.',
    category: 'Logs',
    icon: <Article />,
    color: '#F2A900',
    features: ['Through your Grafana', 'Errors by service', 'Top log patterns', 'LogQL pipelines'],
  },
  {
    id: 'elasticsearch',
    name: 'Elasticsearch',
    description: 'Turn Elasticsearch logs into metrics per test run through the Elasticsearch datasource on your Grafana: documents by level, errors by service, log volume, or any numeric field your logs carry. The run page shows top log patterns, new ones since the baseline, and the latest error lines.',
    category: 'Logs',
    icon: <Article />,
    color: '#00BFB3',
    features: ['Through your Grafana', 'Errors by service', 'Top log patterns', 'Lucene filters'],
  },
  {
    id: 'confluence',
    name: 'Confluence',
    description: 'Publish generated reports as Confluence pages, with tables, status lozenges and charts as images. Publishing a report again updates its page.',
    category: 'Reporting',
    icon: <MenuBook />,
    color: '#1868DB',
    features: ['Cloud and Data Center', 'Charts as images', 'Republish updates the page', 'Space and parent page'],
  },
  {
    id: 'jira',
    name: 'Jira',
    description: 'Create a Jira issue from a test run or an investigation, with the failed SLOs, regressions, errors, comments and links back to Perfana. The run shows its issues and their status.',
    category: 'Issue tracking',
    icon: <BugReport />,
    color: '#357DE8',
    features: ['Cloud and Data Center', 'Edit before creating', 'Links back to the run', 'Status on the run'],
  },
];

interface AddIntegrationDialogProps {
  open: boolean;
  onClose: () => void;
  onSelect: (integrationType: IntegrationType) => void;
}

export function AddIntegrationDialog({
  open,
  onClose,
  onSelect,
}: AddIntegrationDialogProps) {
  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Add Integration</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
          Select an integration to configure and connect to your Perfana instance.
        </Typography>
        <Grid container spacing={2}>
          {INTEGRATION_TYPES.map((integration) => (
            <Grid size={{ xs: 12, sm: 6 }} key={integration.id}>
              <Card
                sx={{
                  cursor: 'pointer',
                  transition: 'all 0.2s',
                  '&:hover': {
                    boxShadow: 4,
                    transform: 'translateY(-2px)',
                  },
                }}
                onClick={() => {
                  onClose();
                  onSelect(integration.id);
                }}
              >
                <CardContent>
                  <Box sx={{ display: 'flex', alignItems: 'flex-start', mb: 2 }}>
                    <Avatar
                      sx={{
                        bgcolor: `${integration.color}20`,
                        color: integration.color,
                        mr: 2,
                        width: 48,
                        height: 48,
                      }}
                    >
                      {integration.icon}
                    </Avatar>
                    <Box sx={{ flex: 1 }}>
                      <Typography variant="h6" sx={{ fontSize: '1rem', fontWeight: 600, mb: 0.5 }}>
                        {integration.name}
                      </Typography>
                    </Box>
                  </Box>
                  <Typography variant="body2" color="text.secondary" sx={{ fontSize: '0.875rem' }}>
                    {integration.description}
                  </Typography>
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
