import {
  Box,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  Chip,
  IconButton,
  Tooltip,
  Button,
  Checkbox
} from '@mui/material';
import {
  Edit as EditIcon,
  Delete as DeleteIcon,
  MonitorHeart as MonitorHeartIcon,
} from '@mui/icons-material';
import { ApplicationDashboard } from '@/lib/types';
import { filterSystemTags } from '@perfana/shared/utils';
import { filterDashboards, grafanaDashboardUrl } from './dashboard-list';

interface DashboardTableProps {
  dashboards: ApplicationDashboard[];
  searchText: string;
  selectedTags: string[];
  selectedDashboardIds: Set<string>;
  /** Used to fill `var-system_under_test` in the Grafana link. */
  systemName?: string;
  onEdit: (dashboard: ApplicationDashboard) => void;
  onDelete: (dashboard: ApplicationDashboard) => void;
  onClearSearch: () => void;
  onClearTags: () => void;
  onSelectAll: () => void;
  onSelectOne: (id: string) => void;
}

export default function DashboardTable({
  dashboards,
  searchText,
  selectedTags,
  selectedDashboardIds,
  systemName,
  onEdit,
  onDelete,
  onClearSearch,
  onClearTags,
  onSelectAll,
  onSelectOne
}: DashboardTableProps) {

  // Placeholders (Dynatrace, performance-test, Splunk, Loki, Elasticsearch) are hidden, and the section's
  // select-all and copy counts use this same list.
  const filteredDashboards = filterDashboards(dashboards, searchText, selectedTags);
  // Only selections among the rows on screen decide the header checkbox.
  const selectedVisibleCount = filteredDashboards.filter(d => selectedDashboardIds.has(d.id)).length;

  return (
    <TableContainer sx={{ maxHeight: 600 }}>
      <Table stickyHeader sx={{ minWidth: 650 }} aria-label="application dashboards table">
        <TableHead>
          <TableRow>
            <TableCell padding="checkbox" sx={{ backgroundColor: 'background.paper' }}>
              <Checkbox
                checked={selectedVisibleCount > 0 && selectedVisibleCount === filteredDashboards.length}
                indeterminate={selectedVisibleCount > 0 && selectedVisibleCount < filteredDashboards.length}
                onChange={onSelectAll}
                inputProps={{ 'aria-label': 'Select all dashboards' }}
              />
            </TableCell>
            <TableCell sx={{ backgroundColor: 'background.paper' }}><strong>Dashboard Name</strong></TableCell>
            <TableCell sx={{ backgroundColor: 'background.paper' }}><strong>Label</strong></TableCell>
            <TableCell sx={{ backgroundColor: 'background.paper' }}><strong>Variables</strong></TableCell>
            <TableCell sx={{ backgroundColor: 'background.paper' }}><strong>Variable Values</strong></TableCell>
            <TableCell sx={{ backgroundColor: 'background.paper' }}><strong>Tags</strong></TableCell>
            <TableCell align="center" sx={{ backgroundColor: 'background.paper' }}><strong>Actions</strong></TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {filteredDashboards.length === 0 ? (
            <TableRow>
              <TableCell colSpan={7} sx={{ textAlign: 'center', py: 4 }}>
                <Typography variant="body2" color="text.secondary">
                  {searchText || selectedTags.length > 0
                    ? 'No dashboards match the current filters'
                    : 'No dashboards found'
                  }
                </Typography>
                {(searchText || selectedTags.length > 0) && (
                  <Box sx={{ mt: 1, display: 'flex', gap: 1, justifyContent: 'center' }}>
                    {searchText && (
                      <Button 
                        size="small" 
                        onClick={onClearSearch} 
                      >
                        Clear search
                      </Button>
                    )}
                    {selectedTags.length > 0 && (
                      <Button 
                        size="small" 
                        onClick={onClearTags} 
                      >
                        Clear tags
                      </Button>
                    )}
                  </Box>
                )}
              </TableCell>
            </TableRow>
          ) : (
            filteredDashboards.map((dashboard) => (
              <TableRow
                key={dashboard.id}
                hover
                selected={selectedDashboardIds.has(dashboard.id)}
              >
                <TableCell padding="checkbox">
                  <Checkbox
                    checked={selectedDashboardIds.has(dashboard.id)}
                    onChange={() => onSelectOne(dashboard.id)}
                    inputProps={{ 'aria-label': `Select dashboard ${dashboard.dashboard_name}` }}
                  />
                </TableCell>
                <TableCell>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Typography variant="body2" fontWeight="medium">
                      {dashboard.dashboard_name}
                    </Typography>
                    {/* The row is no longer dropped optimistically on batch delete, so
                        a deletion that fails permanently says so here instead of the
                        dashboard silently reappearing on the next reload. */}
                    {dashboard.deletion_status === 'failed' ? (
                      <Chip label="Deletion failed" size="small" color="error" variant="outlined" />
                    ) : dashboard.deletion_status ? (
                      <Chip
                        label={dashboard.deletion_status === 'deleting' ? 'Deleting…' : 'Queued for deletion'}
                        size="small"
                        variant="outlined"
                      />
                    ) : null}
                  </Box>
                </TableCell>
                <TableCell>
                  <Typography variant="body2">
                    {dashboard.dashboard_label}
                  </Typography>
                </TableCell>
                <TableCell>
                  {dashboard.variables && dashboard.variables.length > 0 ? (
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                      {dashboard.variables
                        .filter(variable => variable && !Array.isArray(variable) && typeof variable.name === 'string' && !['system_under_test', 'test_environment'].includes(variable.name))
                        .map((variable, index) => (
                          <Chip
                            key={index}
                            label={variable.name}
                            sx={{
                              height: '24px',
                              fontWeight: 600,
                              backdropFilter: 'blur(8px)',
                              transition: 'all 0.2s ease',
                              background: (theme) => theme.palette.mode === 'dark'
                                ? 'linear-gradient(135deg, rgba(56, 142, 232, 0.18) 0%, rgba(56, 142, 232, 0.28) 100%)'
                                : 'linear-gradient(135deg, rgba(25, 118, 210, 0.08) 0%, rgba(30, 136, 229, 0.12) 100%)',
                              border: (theme) => theme.palette.mode === 'dark'
                                ? '1px solid rgba(56, 142, 232, 0.5)' : '1px solid rgba(25, 118, 210, 0.3)',
                              color: (theme) => theme.palette.mode === 'dark' ? '#90caf9' : theme.palette.primary.dark,
                              '&:hover': {
                                transform: 'translateY(-1px)',
                                boxShadow: (theme) => theme.palette.mode === 'dark'
                                  ? '0 4px 12px rgba(56, 142, 232, 0.3)' : '0 4px 12px rgba(25, 118, 210, 0.2)',
                                border: (theme) => theme.palette.mode === 'dark'
                                  ? '1px solid rgba(56, 142, 232, 0.7)' : '1px solid rgba(25, 118, 210, 0.5)',
                              },
                              '& .MuiChip-label': {
                                px: 1,
                                py: 0,
                                fontSize: '0.75rem'
                              }
                            }}
                          />
                        ))}
                    </Box>
                  ) : (
                    <Typography variant="body2" color="text.secondary">
                      No variables
                    </Typography>
                  )}
                </TableCell>
                <TableCell>
                  {dashboard.variables && dashboard.variables.length > 0 ? (
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                      {dashboard.variables
                        .filter(variable => variable && !Array.isArray(variable) && typeof variable.name === 'string' && !['system_under_test', 'test_environment'].includes(variable.name))
                        .map((variable, index) => {
                          // Collection substitutes only the first value, so show that one
                          // and flag the rest instead of listing them as if they applied.
                          const values = Array.isArray(variable.values) ? variable.values : variable.values ? [String(variable.values)] : [];
                          const ignored = values.length - 1;
                          return (
                            <Typography key={index} variant="caption">
                              <strong>{variable.name}:</strong> {values[0] || '(empty)'}
                              {ignored > 0 && (
                                <Tooltip title={`Only the first value is used when collecting metrics. Ignored: ${values.slice(1).join(', ')}`}>
                                  <Box component="span" sx={{ color: 'warning.main', ml: 0.5 }}>
                                    (+{ignored} ignored)
                                  </Box>
                                </Tooltip>
                              )}
                            </Typography>
                          );
                        })}
                    </Box>
                  ) : (
                    <Typography variant="body2" color="text.secondary">
                      -
                    </Typography>
                  )}
                </TableCell>
                <TableCell>
                  {dashboard.tags && dashboard.tags.length > 0 ? (
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                      {filterSystemTags(dashboard.tags).map((tag, index) => (
                          <Chip
                            key={index}
                            label={tag}
                            sx={{
                              height: '24px',
                              fontWeight: 600,
                              backdropFilter: 'blur(8px)',
                              transition: 'all 0.2s ease',
                              background: (theme) => theme.palette.mode === 'dark'
                                ? 'linear-gradient(135deg, rgba(186, 104, 200, 0.18) 0%, rgba(186, 104, 200, 0.28) 100%)'
                                : 'linear-gradient(135deg, rgba(156, 39, 176, 0.08) 0%, rgba(171, 71, 188, 0.12) 100%)',
                              border: (theme) => theme.palette.mode === 'dark'
                                ? '1px solid rgba(186, 104, 200, 0.5)' : '1px solid rgba(156, 39, 176, 0.3)',
                              color: (theme) => theme.palette.mode === 'dark' ? '#ce93d8' : '#9c27b0',
                              '&:hover': {
                                transform: 'translateY(-1px)',
                                boxShadow: (theme) => theme.palette.mode === 'dark'
                                  ? '0 4px 12px rgba(186, 104, 200, 0.3)' : '0 4px 12px rgba(156, 39, 176, 0.2)',
                                border: (theme) => theme.palette.mode === 'dark'
                                  ? '1px solid rgba(186, 104, 200, 0.7)' : '1px solid rgba(156, 39, 176, 0.5)',
                              },
                              '& .MuiChip-label': {
                                px: 1,
                                py: 0,
                                fontSize: '0.75rem'
                              }
                            }}
                          />
                        ))}
                    </Box>
                  ) : (
                    <Typography variant="body2" color="text.secondary">
                      No tags
                    </Typography>
                  )}
                </TableCell>
                <TableCell align="center">
                  <Box sx={{ display: 'flex', gap: 1, justifyContent: 'center' }}>
                    {(() => {
                      const url = grafanaDashboardUrl(dashboard, systemName);
                      return (
                        <Tooltip
                          title={url ? 'View in Grafana' : 'No Grafana URL for this dashboard: its instance has no client URL or no longer exists'}
                        >
                          {/* span: a disabled button takes no pointer events, so the tooltip needs a wrapper */}
                          <span>
                            <IconButton
                              size="small"
                              disabled={!url}
                              aria-label={`View ${dashboard.dashboard_name} in Grafana`}
                              onClick={() => {
                                if (url) window.open(url, '_blank', 'noopener,noreferrer');
                              }}
                            >
                              <MonitorHeartIcon />
                            </IconButton>
                          </span>
                        </Tooltip>
                      );
                    })()}

                    <Tooltip title="Edit Configuration">
                      <IconButton
                        size="small"
                        onClick={() => onEdit(dashboard)}
                      >
                        <EditIcon />
                      </IconButton>
                    </Tooltip>
                    
                    <Tooltip title="Delete Configuration">
                      <IconButton
                        size="small"
                        color="error"
                        onClick={() => onDelete(dashboard)}
                      >
                        <DeleteIcon />
                      </IconButton>
                    </Tooltip>
                  </Box>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </TableContainer>
  );
}