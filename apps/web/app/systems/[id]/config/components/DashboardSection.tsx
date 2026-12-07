import { useState } from 'react';
import {
  Box,
  Paper,
  Alert,
  AlertTitle,
  CircularProgress,
  Typography,
  Toolbar,
  IconButton,
  Tooltip,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
  Button,
  FormControlLabel,
  Checkbox,
  List,
  ListItem,
  ListItemText,
} from '@mui/material';
import {
  Delete as DeleteIcon,
  Close as CloseIcon,
  ContentCopy as CopyIcon,
  Add as AddIcon,
} from '@mui/icons-material';
import { ApplicationDashboard } from './types';
import { filterSystemTags } from '@perfana/shared/utils';
import { filterDashboards, visibleDashboards } from './dashboard-list';
import { authenticatedFetch } from '@/lib/api';
import FilterBar from './FilterBar';
import DashboardTable from './DashboardTable';
import { CopyToScopeDialog, type CopyTarget } from './shared/CopyToScopeDialog';
import { copyDashboards } from '@/lib/api/config-copy';

interface OrphanedDashboard {
  applicationDashboardId: string;
  grafanaDashboardName: string;
  grafanaDashboardUid: string;
}

interface BatchDeleteInfo {
  orphanedDashboards: OrphanedDashboard[];
  nonOrphanedCount: number;
}

interface DashboardSectionProps {
  systemId: string;
  systemName?: string;
  selectedEnvironment: string;
  selectedWorkload: string;
  dashboards: ApplicationDashboard[];
  loading: boolean;
  /** Why the list could not be loaded, or null. Distinct from an empty list — see below. */
  error?: string | null;
  /** Re-runs the fetch, so a transient failure does not need a page reload. */
  onRetry?: () => void;
  searchText: string;
  onSearchChange: (text: string) => void;
  selectedTags: string[];
  onTagToggle: (tag: string) => void;
  onClearTags: () => void;
  onAddDashboard: () => void;
  onEditDashboard: (dashboard: ApplicationDashboard) => void;
  onDeleteDashboard: (dashboard: ApplicationDashboard) => void;
  onBatchDelete: (ids: string[], deleteFromGrafana?: boolean) => Promise<void>;
}

export default function DashboardSection({
  systemId,
  systemName,
  selectedEnvironment,
  selectedWorkload,
  dashboards,
  loading,
  error,
  onRetry,
  searchText,
  onSearchChange,
  selectedTags,
  onTagToggle,
  onClearTags,
  onAddDashboard,
  onEditDashboard,
  onDeleteDashboard,
  onBatchDelete
}: DashboardSectionProps) {
  // Multi-select state
  const [selectedDashboardIds, setSelectedDashboardIds] = useState<Set<string>>(new Set());
  const [batchDeleteDialogOpen, setBatchDeleteDialogOpen] = useState(false);
  const [batchDeleteInfo, setBatchDeleteInfo] = useState<BatchDeleteInfo | null>(null);
  const [batchDeleteFromGrafana, setBatchDeleteFromGrafana] = useState(false);
  const [batchDeleteLoading, setBatchDeleteLoading] = useState(false);
  const [batchDeleteError, setBatchDeleteError] = useState<string | null>(null);
  const [copyDialogOpen, setCopyDialogOpen] = useState(false);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // The rows this tab shows: artificial placeholders are not Grafana dashboards and are
  // configured in their own tabs. Every count and selection below goes through this list,
  // the same one DashboardTable renders.
  const shownDashboards = visibleDashboards(dashboards);

  // Get all unique tags from the shown dashboards (excluding system tags)
  const getAllDashboardTags = () => {
    const allTags = new Set<string>();
    shownDashboards.forEach(dashboard => {
      if (dashboard.tags) {
        const filteredTags = filterSystemTags(dashboard.tags);
        filteredTags.forEach(tag => allTags.add(tag));
      }
    });
    return Array.from(allTags).sort();
  };

  const filteredDashboards = filterDashboards(dashboards, searchText, selectedTags);

  // Multi-select handlers
  const handleSelectAll = () => {
    const allSelected =
      filteredDashboards.length > 0 && filteredDashboards.every(d => selectedDashboardIds.has(d.id));
    if (allSelected) {
      setSelectedDashboardIds(new Set());
    } else {
      setSelectedDashboardIds(new Set(filteredDashboards.map(d => d.id)));
    }
  };

  const handleSelectOne = (id: string) => {
    const newSelected = new Set(selectedDashboardIds);
    if (newSelected.has(id)) {
      newSelected.delete(id);
    } else {
      newSelected.add(id);
    }
    setSelectedDashboardIds(newSelected);
  };

  const handleClearSelection = () => {
    setSelectedDashboardIds(new Set());
  };

  // Batch delete handlers
  const handleBatchDeleteClick = async () => {
    const idsToDelete = Array.from(selectedDashboardIds);

    try {
      setBatchDeleteLoading(true);
      // Fetch batch delete info to check for orphaned dashboards
      const response = await authenticatedFetch('/grafana/application-dashboards/batch-delete-info', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ids: idsToDelete }),
      });

      if (response.ok) {
        const info = await response.json();
        setBatchDeleteInfo(info);
      } else {
        setBatchDeleteInfo(null);
      }
    } catch (err) {
      console.error('Error fetching batch delete info:', err);
      setBatchDeleteInfo(null);
    } finally {
      setBatchDeleteLoading(false);
    }

    setBatchDeleteFromGrafana(false);
    setBatchDeleteError(null);
    setBatchDeleteDialogOpen(true);
  };

  const handleBatchDeleteConfirm = async () => {
    const idsToDelete = Array.from(selectedDashboardIds);
    setBatchDeleteError(null);
    setBatchDeleteLoading(true);
    try {
      await onBatchDelete(idsToDelete, batchDeleteFromGrafana);
    } catch (err) {
      // Keep the dialog open with the selection, and say why: the queue refused the batch.
      setBatchDeleteError(
        err && typeof err === 'object' && 'message' in err
          ? (err as Error).message
          : 'Failed to queue dashboards for deletion',
      );
      return;
    } finally {
      setBatchDeleteLoading(false);
    }
    setActionSuccess(
      `${idsToDelete.length} dashboard${idsToDelete.length !== 1 ? 's' : ''} queued for deletion — this runs in the background.`
    );
    setBatchDeleteDialogOpen(false);
    setBatchDeleteInfo(null);
    setBatchDeleteFromGrafana(false);
    handleClearSelection();
  };

  const handleBatchDeleteCancel = () => {
    setBatchDeleteDialogOpen(false);
    setBatchDeleteInfo(null);
    setBatchDeleteFromGrafana(false);
    setBatchDeleteError(null);
  };

  const handleCopy = async (target: CopyTarget) => {
    const result = await copyDashboards({
      sourceSystemUnderTestId: systemId,
      sourceTestEnvironment: selectedEnvironment,
      targetSystemUnderTestId: target.systemUnderTestId,
      targetTestEnvironment: target.testEnvironment,
      conflictStrategy: target.conflictStrategy,
      // "Copy all" sends the shown rows explicitly: omitting `ids` copies every row of the
      // environment, artificial placeholders included.
      ids: selectedDashboardIds.size > 0
        ? Array.from(selectedDashboardIds)
        : shownDashboards.map(d => d.id),
    });
    setActionSuccess(`Copied ${result.copied} dashboard${result.copied !== 1 ? 's' : ''}${result.skipped > 0 ? `, skipped ${result.skipped} duplicate${result.skipped !== 1 ? 's' : ''}` : ''}`);
  };

  if (!selectedEnvironment) {
    return (
      <Paper sx={{ p: 3, mb: 3, mx: 3 }}>
        <Alert severity="info">
          Please select a test environment above to view configured dashboards.
        </Alert>
      </Paper>
    );
  }

  if (loading) {
    return (
      <Paper sx={{ p: 3, mb: 3, mx: 3 }}>
        <Box display="flex" justifyContent="center" alignItems="center" minHeight="200px">
          <CircularProgress />
          <Typography variant="body1" sx={{ ml: 2 }}>
            Loading application dashboards...
          </Typography>
        </Box>
      </Paper>
    );
  }

  // Before the empty state, always. A failed request also leaves `dashboards` empty, and
  // reporting that as "none found" is what made a broken API read as deleted data: the rows
  // were all still there, and the page said the system had none.
  if (error) {
    return (
      <Paper sx={{ p: 3, mb: 3, mx: 3 }}>
        <Alert
          severity="error"
          action={
            onRetry ? (
              <Button color="inherit" size="small" onClick={onRetry}>
                Retry
              </Button>
            ) : undefined
          }
        >
          <AlertTitle>Could not load dashboards</AlertTitle>
          {error} Your configured dashboards have not been changed — this page could not read
          them. If it keeps happening, the API log will name the cause.
        </Alert>
      </Paper>
    );
  }

  if (shownDashboards.length === 0) {
    // The add button lives in the FilterBar, which this branch does not render, so the
    // empty state carries its own: an environment's first dashboard is added from here.
    return (
      <Paper sx={{ p: 3, mb: 3, mx: 3 }}>
        <Alert
          severity="info"
          action={
            <Button color="inherit" size="small" startIcon={<AddIcon />} onClick={onAddDashboard}>
              Add Dashboard
            </Button>
          }
        >
          No Grafana dashboards configured for {systemName} in {selectedEnvironment} environment
          {selectedWorkload && ` with ${selectedWorkload} workload`}.
        </Alert>
      </Paper>
    );
  }

  return (
    <>
      <Paper sx={{ p: 3, mb: 3, mx: 3 }}>
        {/* Copy / batch-delete success alert */}
        {actionSuccess && (
          <Alert severity="success" sx={{ mb: 2 }} onClose={() => setActionSuccess(null)}>
            {actionSuccess}
          </Alert>
        )}

        <FilterBar
          searchText={searchText}
          onSearchChange={onSearchChange}
          selectedTags={selectedTags}
          availableTags={getAllDashboardTags()}
          onTagToggle={onTagToggle}
          onClearTags={onClearTags}
          showAddButton={true}
          onAddClick={onAddDashboard}
          addButtonText="Add Dashboard"
          placeholder="Search dashboards by name, label, or tags..."
        />

        {/* Batch Actions Toolbar */}
        {selectedDashboardIds.size > 0 && (
          <Paper sx={{ mb: 2 }}>
            <Toolbar
              sx={{
                pl: { sm: 2 },
                pr: { xs: 1, sm: 1 },
                bgcolor: (theme) => theme.palette.mode === 'dark' ? 'rgba(56, 142, 232, 0.15)' : 'rgba(25, 118, 210, 0.08)',
              }}
            >
              <Typography
                sx={{ flex: '1 1 100%' }}
                color="primary"
                variant="subtitle1"
                component="div"
              >
                {selectedDashboardIds.size} dashboard{selectedDashboardIds.size > 1 ? 's' : ''} selected
              </Typography>
              <Tooltip title="Copy selected to another scope">
                <IconButton onClick={() => setCopyDialogOpen(true)} color="primary">
                  <CopyIcon />
                </IconButton>
              </Tooltip>
              <Tooltip title="Delete selected">
                <IconButton onClick={handleBatchDeleteClick} color="error">
                  <DeleteIcon />
                </IconButton>
              </Tooltip>
              <Tooltip title="Clear selection">
                <IconButton onClick={handleClearSelection}>
                  <CloseIcon />
                </IconButton>
              </Tooltip>
            </Toolbar>
          </Paper>
        )}
        {/* Copy to button (when nothing selected, copies all) */}
        {selectedDashboardIds.size === 0 && (
          <Box sx={{ mb: 2, display: 'flex', justifyContent: 'flex-end' }}>
            <Button
              variant="outlined"
              size="small"
              startIcon={<CopyIcon />}
              onClick={() => setCopyDialogOpen(true)}
            >
              Copy all to...
            </Button>
          </Box>
        )}

        <DashboardTable
          dashboards={dashboards}
          searchText={searchText}
          selectedTags={selectedTags}
          selectedDashboardIds={selectedDashboardIds}
          systemName={systemName}
          onEdit={onEditDashboard}
          onDelete={onDeleteDashboard}
          onClearSearch={() => onSearchChange('')}
          onClearTags={onClearTags}
          onSelectAll={handleSelectAll}
          onSelectOne={handleSelectOne}
        />
      </Paper>

      {/* Copy to Scope Dialog */}
      <CopyToScopeDialog
        open={copyDialogOpen}
        onClose={() => setCopyDialogOpen(false)}
        onCopy={handleCopy}
        currentScope={{
          systemId,
          systemName: systemName || '',
          environment: selectedEnvironment,
        }}
        itemCount={shownDashboards.length}
        selectedCount={selectedDashboardIds.size > 0 ? selectedDashboardIds.size : undefined}
        itemType="dashboards"
        supportsWorkload={false}
      />

      {/* Batch Delete Confirmation Dialog */}
      <Dialog open={batchDeleteDialogOpen} onClose={handleBatchDeleteCancel} maxWidth="sm" fullWidth>
        <DialogTitle>Delete Multiple Dashboards</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Are you sure you want to delete {selectedDashboardIds.size} dashboard{selectedDashboardIds.size > 1 ? 's' : ''}? This action cannot be undone.
          </DialogContentText>

          {batchDeleteInfo && batchDeleteInfo.orphanedDashboards.length > 0 && (
            <Box sx={{ mt: 2 }}>
              <Alert severity="warning" sx={{ mb: 2 }}>
                The following {batchDeleteInfo.orphanedDashboards.length} dashboard{batchDeleteInfo.orphanedDashboards.length > 1 ? 's are' : ' is'} not used by any other system or environment. You can optionally delete {batchDeleteInfo.orphanedDashboards.length > 1 ? 'them' : 'it'} from Grafana as well.
              </Alert>
              <List dense sx={{ bgcolor: 'action.hover', borderRadius: 1, mb: 2 }}>
                {batchDeleteInfo.orphanedDashboards.map((orphan) => (
                  <ListItem key={orphan.applicationDashboardId}>
                    <ListItemText
                      primary={orphan.grafanaDashboardName}
                      secondary={`UID: ${orphan.grafanaDashboardUid}`}
                    />
                  </ListItem>
                ))}
              </List>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={batchDeleteFromGrafana}
                    onChange={(e) => setBatchDeleteFromGrafana(e.target.checked)}
                    color="error"
                  />
                }
                label={`Also delete ${batchDeleteInfo.orphanedDashboards.length} dashboard${batchDeleteInfo.orphanedDashboards.length > 1 ? 's' : ''} from Grafana`}
              />
            </Box>
          )}
          {batchDeleteError && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {batchDeleteError}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={handleBatchDeleteCancel}>Cancel</Button>
          <Button onClick={handleBatchDeleteConfirm} color="error" variant="contained" disabled={batchDeleteLoading}>
            Delete {selectedDashboardIds.size} Dashboard{selectedDashboardIds.size > 1 ? 's' : ''}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}