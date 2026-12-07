'use client';

import { useState } from 'react';
import {
  Box,
  Paper,
  Typography,
  Button,
  Alert,
  CircularProgress,
  Tabs,
  Tab,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
} from '@mui/material';
import {
  Add as AddIcon,
  Upload as UploadIcon,
  Search as SearchIcon,
  Link as LinkIcon,
  ContentCopy as CopyIcon,
} from '@mui/icons-material';

// Types
import { DynatraceSectionProps } from './dynatrace-section/types';

// Hooks
import {
  useDynatraceQueries,
  useDynatraceEditPermission,
  DYNATRACE_UPDATE_ACTION,
  DYNATRACE_EDIT_DENIED_REASON,
} from './dynatrace-section/hooks';
import { RequiresPermission } from '@/components/auth/RequiresPermission';

// Components
import { QueriesTable, QueriesToolbar } from './dynatrace-section/components';
import DeleteConfirmationDialog from './DeleteConfirmationDialog';
import ImportDashboardDialog from './ImportDashboardDialog';
import AddDynatraceQueryDialog from './AddDynatraceQueryDialog';
import EditDynatraceQueryDialog from './EditDynatraceQueryDialog';
import DynatraceDeeplinkSection from './DynatraceDeeplinkSection';
import { CopyToScopeDialog, type CopyTarget } from './shared/CopyToScopeDialog';
import { copyDynatraceQueries } from '@/lib/api/config-copy';

export default function DynatraceSection({
  systemId,
  systemName,
  selectedEnvironment,
  selectedWorkload,
}: DynatraceSectionProps) {
  const [activeSubTab, setActiveSubTab] = useState(0);
  const [copyDialogOpen, setCopyDialogOpen] = useState(false);
  const [copySuccess, setCopySuccess] = useState<string | null>(null);
  // Adding, importing and copying queries need integration:dynatrace:update on the
  // Dynatrace connection, which only org admins hold. Gate the buttons the way the
  // row actions are gated, instead of letting a member submit and get a 403.
  const dynatraceEditPermission = useDynatraceEditPermission();

  // Use the custom hook for all query-related state and handlers
  const dynatraceQueries = useDynatraceQueries({
    systemId,
    systemName,
    selectedEnvironment,
    selectedWorkload,
  });

  const handleCopyQueries = async (target: CopyTarget) => {
    const selected = dynatraceQueries.selectedQueryIds;
    const result = await copyDynatraceQueries({
      sourceSystemUnderTestId: systemId,
      sourceTestEnvironment: selectedEnvironment ?? '',
      sourceWorkload: selectedWorkload ?? '',
      targetSystemUnderTestId: target.systemUnderTestId,
      targetTestEnvironment: target.testEnvironment,
      targetWorkload: target.workload || (selectedWorkload ?? ''),
      conflictStrategy: target.conflictStrategy,
      ids: selected.size > 0 ? Array.from(selected) : undefined,
    });
    setCopySuccess(
      `Copied ${result.copied} quer${result.copied === 1 ? 'y' : 'ies'}` +
        (result.skipped > 0 ? `, skipped ${result.skipped} existing` : ''),
    );
  };

  if (!selectedEnvironment || !selectedWorkload) {
    return (
      <Paper sx={{ p: 3, mb: 3, mx: 3 }}>
        <Typography variant="h6" gutterBottom>
          Dynatrace Queries
        </Typography>
        <Alert severity="info">
          Please select both environment and workload to configure Dynatrace queries.
        </Alert>
      </Paper>
    );
  }

  return (
    <Paper sx={{ p: 3, mb: 3, mx: 3 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 3 }}>
        <Box>
          <Typography variant="h6" gutterBottom>
            Dynatrace Configuration
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Configure Dynatrace settings for {systemName} - {selectedEnvironment} -{' '}
            {selectedWorkload}
          </Typography>
        </Box>
      </Box>

      {/* Subtabs for Entities and Queries */}
      <Box sx={{ borderBottom: 1, borderColor: 'divider', mb: 3 }}>
        <Tabs
          value={activeSubTab}
          onChange={(_, newValue) => setActiveSubTab(newValue)}
          aria-label="dynatrace configuration sections"
        >
          <Tab
            icon={<LinkIcon />}
            label="Entities"
            id="dynatrace-subtab-0"
            aria-controls="dynatrace-subtabpanel-0"
          />
          <Tab
            icon={<SearchIcon />}
            label="Queries"
            id="dynatrace-subtab-1"
            aria-controls="dynatrace-subtabpanel-1"
          />
        </Tabs>
      </Box>

      {/* Content for Queries Tab */}
      {activeSubTab === 1 && (
        <Box>
          <Box
            sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 3 }}
          >
            <Box>
              <Typography variant="h6" gutterBottom>
                Queries
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Configure Dynatrace queries for metric retrieval
              </Typography>
            </Box>
            <Box sx={{ display: 'flex', gap: 1 }}>
              {dynatraceQueries.queries.length > 0 && (
                <RequiresPermission
                  action={DYNATRACE_UPDATE_ACTION}
                  resourcePermissions={dynatraceEditPermission}
                  disabledReason={DYNATRACE_EDIT_DENIED_REASON}
                >
                  <Button
                    variant="outlined"
                    startIcon={<CopyIcon />}
                    onClick={() => setCopyDialogOpen(true)}
                    disabled={dynatraceQueries.loading}
                  >
                    {dynatraceQueries.selectedQueryIds.size > 0
                      ? `Copy ${dynatraceQueries.selectedQueryIds.size} to...`
                      : 'Copy to...'}
                  </Button>
                </RequiresPermission>
              )}
              <RequiresPermission
                action={DYNATRACE_UPDATE_ACTION}
                resourcePermissions={dynatraceEditPermission}
                disabledReason={DYNATRACE_EDIT_DENIED_REASON}
              >
                <Button
                  variant="outlined"
                  startIcon={<UploadIcon />}
                  onClick={dynatraceQueries.handleImportDashboard}
                  disabled={dynatraceQueries.loading}
                >
                  Import Dashboard
                </Button>
              </RequiresPermission>
              <RequiresPermission
                action={DYNATRACE_UPDATE_ACTION}
                resourcePermissions={dynatraceEditPermission}
                disabledReason={DYNATRACE_EDIT_DENIED_REASON}
              >
                <Button
                  variant="contained"
                  startIcon={<AddIcon />}
                  onClick={dynatraceQueries.handleAddQuery}
                  disabled={dynatraceQueries.loading}
                >
                  Add Query
                </Button>
              </RequiresPermission>
            </Box>
          </Box>

          {dynatraceQueries.error && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {dynatraceQueries.error}
            </Alert>
          )}

          {copySuccess && (
            <Alert severity="success" sx={{ mb: 2 }} onClose={() => setCopySuccess(null)}>
              {copySuccess}
            </Alert>
          )}

          {dynatraceQueries.loading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
              <CircularProgress />
            </Box>
          ) : dynatraceQueries.queries.length === 0 ? (
            <Alert severity="info">
              No Dynatrace queries configured for this environment and workload combination.
            </Alert>
          ) : (
            <>
              <QueriesToolbar
                selectedCount={dynatraceQueries.selectedQueryIds.size}
                onBatchDelete={dynatraceQueries.handleBatchDeleteClick}
                onBatchSetEnabled={dynatraceQueries.handleBatchSetEnabled}
                onClearSelection={dynatraceQueries.handleClearSelection}
              />

              <QueriesTable
                queries={dynatraceQueries.queries}
                selectedQueryIds={dynatraceQueries.selectedQueryIds}
                onSelectAll={dynatraceQueries.handleSelectAll}
                onSelectOne={dynatraceQueries.handleSelectOne}
                onEditQuery={dynatraceQueries.handleEditQuery}
                onDeleteQuery={dynatraceQueries.handleDeleteQuery}
                onToggleEnabled={dynatraceQueries.handleToggleEnabled}
              />
            </>
          )}

          {/* Batch Delete Confirmation Dialog */}
          <Dialog
            open={dynatraceQueries.batchDeleteDialogOpen}
            onClose={dynatraceQueries.handleBatchDeleteCancel}
          >
            <DialogTitle>Delete Multiple Dynatrace Queries</DialogTitle>
            <DialogContent>
              {dynatraceQueries.actionError && (
                <Alert severity="error" sx={{ mb: 2 }}>
                  {dynatraceQueries.actionError}
                </Alert>
              )}
              <DialogContentText>
                Are you sure you want to delete {dynatraceQueries.selectedQueryIds.size} quer
                {dynatraceQueries.selectedQueryIds.size > 1 ? 'ies' : 'y'}? This action cannot be
                undone.
              </DialogContentText>
            </DialogContent>
            <DialogActions>
              <Button onClick={dynatraceQueries.handleBatchDeleteCancel}>Cancel</Button>
              <Button
                onClick={dynatraceQueries.handleBatchDeleteConfirm}
                color="error"
                variant="contained"
                disabled={dynatraceQueries.deleteLoading}
              >
                Delete {dynatraceQueries.selectedQueryIds.size} Quer
                {dynatraceQueries.selectedQueryIds.size > 1 ? 'ies' : 'y'}
              </Button>
            </DialogActions>
          </Dialog>

          <Box sx={{ mt: 2 }}>
            <Typography variant="caption" color="text.secondary">
              Dynatrace queries allow Perfana to retrieve specific metrics from your Dynatrace
              environment and correlate them with test runs.
            </Typography>
          </Box>
        </Box>
      )}

      {/* Content for Entities Tab */}
      {activeSubTab === 0 && (
        <DynatraceDeeplinkSection
          systemId={systemId}
          systemName={systemName}
          selectedEnvironment={selectedEnvironment}
          selectedWorkload={selectedWorkload}
          onHostQueriesCreated={dynatraceQueries.fetchQueries}
          dynatraceEditPermission={dynatraceEditPermission}
        />
      )}

      {/* Import Dashboard Dialog */}
      <ImportDashboardDialog
        open={dynatraceQueries.importDialogOpen}
        onClose={dynatraceQueries.closeImportDialog}
        onImport={dynatraceQueries.handleImportQueries}
        systemName={systemName}
        environment={selectedEnvironment}
        loading={dynatraceQueries.importLoading}
        submitError={dynatraceQueries.actionError}
      />

      {/* Add Query Dialog */}
      <AddDynatraceQueryDialog
        open={dynatraceQueries.addDialogOpen}
        onClose={dynatraceQueries.closeAddDialog}
        onAdd={dynatraceQueries.handleAddQuerySubmit}
        systemId={systemId}
        environment={selectedEnvironment}
        workload={selectedWorkload}
        loading={dynatraceQueries.addLoading}
        submitError={dynatraceQueries.actionError}
      />

      {/* Edit Query Dialog */}
      <EditDynatraceQueryDialog
        open={dynatraceQueries.editDialogOpen}
        onClose={dynatraceQueries.closeEditDialog}
        onEdit={dynatraceQueries.handleEditQuerySubmit}
        query={dynatraceQueries.editingQuery}
        loading={dynatraceQueries.editLoading}
        submitError={dynatraceQueries.actionError}
      />

      {/* Copy to Scope Dialog */}
      <CopyToScopeDialog
        open={copyDialogOpen}
        onClose={() => setCopyDialogOpen(false)}
        onCopy={handleCopyQueries}
        currentScope={{
          systemId,
          systemName,
          environment: selectedEnvironment,
          workload: selectedWorkload,
        }}
        itemCount={dynatraceQueries.queries.length}
        selectedCount={
          dynatraceQueries.selectedQueryIds.size > 0
            ? dynatraceQueries.selectedQueryIds.size
            : undefined
        }
        itemType="Dynatrace queries"
        supportsWorkload={true}
      />

      {/* Delete Confirmation Dialog */}
      <DeleteConfirmationDialog
        open={dynatraceQueries.deleteDialogOpen}
        onClose={dynatraceQueries.closeDeleteDialog}
        onConfirm={dynatraceQueries.handleConfirmDelete}
        title="Delete Dynatrace Query"
        message="Are you sure you want to delete this Dynatrace query? This action cannot be undone."
        itemName={dynatraceQueries.deletingQuery?.panelTitle}
        loading={dynatraceQueries.deleteLoading}
        error={dynatraceQueries.actionError}
      />
    </Paper>
  );
}
