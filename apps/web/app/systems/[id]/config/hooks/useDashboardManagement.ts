'use client';

import { useState, useCallback } from 'react';
import { ApplicationDashboard } from '@/lib/types';
import { authenticatedFetch } from '@/lib/api';
import { GrafanaDashboard, VariableValue } from '../components/types';
import { isArtificialDashboard } from '@/lib/metrics-source-utils';
import { apiErrorMessage } from '../components/dashboard-list';

interface DeleteInfo {
  canDeleteFromGrafana: boolean;
  grafanaDashboardName: string;
  grafanaDashboardUid: string;
  otherSuts: string[];
}

interface UseDashboardManagementReturn {
  // State
  dashboards: ApplicationDashboard[];
  dashboardsLoading: boolean;
  availableGrafanaDashboards: GrafanaDashboard[];
  /**
   * Why the add-dashboard picker is empty, or null when it is not (or has dashboards):
   * no Grafana instance in the organization, the instance list or every dashboard list
   * failed, or the instances simply hold no dashboards yet. Shown in the dialog instead
   * of an unexplained empty dropdown.
   */
  availableDashboardsNotice: string | null;
  availableDashboardsLoading: boolean;

  // Filter state
  dashboardSearchText: string;
  selectedDashboardTags: string[];

  // Dialog state
  addDashboardOpen: boolean;
  editDashboardOpen: boolean;
  deleteConfirmOpen: boolean;
  editingDashboard: ApplicationDashboard | null;
  deletingDashboard: ApplicationDashboard | null;
  deleteInfo: DeleteInfo | null;
  deleteFromGrafana: boolean;

  // Loading states
  formLoading: boolean;
  editFormLoading: boolean;
  deleteLoading: boolean;
  deleteError: string | null;
  /**
   * Why the dashboard list could not be loaded, or null when it loaded. NOT the same as an
   * empty list: an empty list means the system genuinely has no dashboards configured, and
   * showing that for a failed request is what made a broken API read as deleted data.
   */
  dashboardsError: string | null;

  // Actions
  fetchApplicationDashboards: (systemId: string, environment: string) => Promise<void>;
  handleAddDashboard: (organizationId?: string | null) => Promise<void>;
  handleSubmitDashboard: (
    dashboardId: string,
    label: string,
    variables: VariableValue[],
    systemId: string,
    environment: string
  ) => Promise<void>;
  handleEditDashboard: (dashboard: ApplicationDashboard) => void;
  handleSubmitEditDashboard: (
    label: string,
    variables: VariableValue[],
    systemId: string,
    environment: string
  ) => Promise<void>;
  handleDeleteDashboard: (dashboard: ApplicationDashboard) => Promise<void>;
  handleConfirmDelete: (systemId: string, environment: string) => Promise<void>;
  handleBatchDeleteDashboards: (
    ids: string[],
    deleteFromGrafana: boolean,
    systemId: string,
    environment: string
  ) => Promise<void>;

  // Filter actions
  setDashboardSearchText: (text: string) => void;
  handleDashboardTagToggle: (tag: string) => void;
  clearDashboardTags: () => void;

  // Dialog actions
  setAddDashboardOpen: (open: boolean) => void;
  setEditDashboardOpen: (open: boolean) => void;
  setDeleteConfirmOpen: (open: boolean) => void;
  setDeleteFromGrafana: (value: boolean) => void;
  clearDeleteState: () => void;
  clearDashboards: () => void;
}

export function useDashboardManagement(): UseDashboardManagementReturn {
  // State
  const [dashboards, setDashboards] = useState<ApplicationDashboard[]>([]);
  const [dashboardsLoading, setDashboardsLoading] = useState(false);
  const [availableGrafanaDashboards, setAvailableGrafanaDashboards] = useState<GrafanaDashboard[]>([]);
  const [availableDashboardsNotice, setAvailableDashboardsNotice] = useState<string | null>(null);
  const [availableDashboardsLoading, setAvailableDashboardsLoading] = useState(false);

  // Filter state
  const [dashboardSearchText, setDashboardSearchText] = useState('');
  const [selectedDashboardTags, setSelectedDashboardTags] = useState<string[]>([]);

  // Dialog state
  const [addDashboardOpen, setAddDashboardOpen] = useState(false);
  const [editDashboardOpen, setEditDashboardOpen] = useState(false);
  const [editingDashboard, setEditingDashboard] = useState<ApplicationDashboard | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deletingDashboard, setDeletingDashboard] = useState<ApplicationDashboard | null>(null);
  const [deleteInfo, setDeleteInfo] = useState<DeleteInfo | null>(null);
  const [deleteFromGrafana, setDeleteFromGrafana] = useState(false);

  // Loading states
  const [formLoading, setFormLoading] = useState(false);
  const [editFormLoading, setEditFormLoading] = useState(false);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [dashboardsError, setDashboardsError] = useState<string | null>(null);

  // Fetch application dashboards
  const fetchApplicationDashboards = useCallback(async (systemId: string, environment: string) => {
    try {
      setDashboardsLoading(true);
      setDashboardsError(null);

      const response = await authenticatedFetch(
        `/grafana/application-dashboards?systemId=${encodeURIComponent(systemId)}&environment=${encodeURIComponent(environment)}`,
        {
          method: 'GET',
          headers: { 'Content-Type': 'application/json' },
        }
      );

      if (!response.ok) {
        // The status is the whole diagnosis. A 500 here meant a column the API asked for did
        // not exist in the database, and swallowing it cost a day of looking for deleted rows.
        throw new Error(`The server could not return the dashboards (HTTP ${response.status}).`);
      }

      const data = await response.json();
      setDashboards(data || []);
    } catch (err) {
      // Keep the list empty — stale rows would be worse — but say WHY it is empty. Rendering
      // a failed request as "no dashboards found" tells the user their data is gone.
      setDashboards([]);
      setDashboardsError(
        err && typeof err === 'object' && 'message' in err
          ? (err as Error).message
          : 'Could not load the dashboards.',
      );
    } finally {
      setDashboardsLoading(false);
    }
  }, []);

  // Fetch available Grafana dashboards, scoped to the system's organization
  const fetchAvailableGrafanaDashboards = useCallback(async (organizationId?: string | null) => {
    setAvailableDashboardsLoading(true);
    setAvailableDashboardsNotice(null);
    try {
      // First fetch grafana instances for this organization
      const instancesUrl = organizationId
        ? `/grafana-instances?organizationId=${encodeURIComponent(organizationId)}`
        : `/grafana-instances`;
      const instancesResponse = await authenticatedFetch(instancesUrl, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      });

      if (!instancesResponse.ok) {
        throw new Error(await apiErrorMessage(instancesResponse, 'Could not load the Grafana instances'));
      }

      const instances = await instancesResponse.json();

      if (!instances || instances.length === 0) {
        setAvailableGrafanaDashboards([]);
        setAvailableDashboardsNotice(
          'No Grafana instance is configured for this organization. Add one under Integrations, then come back to add its dashboards.',
        );
        return;
      }

      // Fetch dashboards for each instance and combine. A failing instance does not hide the
      // others, but it is named, so a partial list does not read as "that dashboard is gone".
      const allDashboards: GrafanaDashboard[] = [];
      const failed: string[] = [];
      for (const instance of instances) {
        try {
          const response = await authenticatedFetch(
            `/grafana/dashboards?grafanaInstanceId=${encodeURIComponent(instance.id)}`,
            {
              method: 'GET',
              headers: { 'Content-Type': 'application/json' },
            }
          );

          if (response.ok) {
            const data = await response.json();
            if (data) allDashboards.push(...data);
          } else {
            failed.push(`${instance.label ?? instance.id} (HTTP ${response.status})`);
          }
        } catch {
          failed.push(String(instance.label ?? instance.id));
        }
      }

      // Only dashboards that really exist in Grafana can be ADDED to a system. The Dynatrace
      // and performance-test entries in this table are synthetic — Perfana writes them so its
      // own metrics have somewhere to hang, and they are configured through the Dynatrace
      // section, not picked from this list. Offering them here invites choosing one and
      // getting a dashboard that resolves to nothing in Grafana.
      //
      // Belt and braces since v0.2.97.7: findAll now also drops any row with
      // `grafana_json` NULL when no uid is given, which is every artificial row. This
      // filter stays because the by-uid path is deliberately exempt — the SLO dialog reads
      // /grafana/application-dashboards and MUST keep offering the artificial ones (an SLO
      // on a Dynatrace host metric is the point), and useAddSLOForm's by-uid lookup hits
      // /grafana/dashboards for those same rows. A filter on the uid branch would break both.
      //
      // `dashboard_uid` because getSourceType reads that name; this endpoint returns `uid`.
      // The helper prefers a linked MetricsSource's source_type and only falls back to the
      // uid prefix for legacy rows that have no MetricsSource.
      const real = allDashboards.filter((d) => !isArtificialDashboard({ dashboard_uid: d.uid }));
      setAvailableGrafanaDashboards(real);

      if (failed.length > 0) {
        setAvailableDashboardsNotice(
          failed.length === instances.length
            ? `Could not load the dashboards of any Grafana instance: ${failed.join(', ')}.`
            : `Some Grafana instances did not answer, so their dashboards are missing from this list: ${failed.join(', ')}.`,
        );
      } else if (real.length === 0) {
        setAvailableDashboardsNotice(
          'The Grafana instances of this organization hold no dashboards Perfana has synchronised yet. Check the instance under Integrations.',
        );
      }
    } catch (err) {
      setAvailableGrafanaDashboards([]);
      console.error('Failed to fetch available Grafana dashboards:', err);
      setAvailableDashboardsNotice(
        err && typeof err === 'object' && 'message' in err
          ? (err as Error).message
          : 'Could not load the Grafana dashboards.',
      );
    } finally {
      setAvailableDashboardsLoading(false);
    }
  }, []);

  // Handle add dashboard
  const handleAddDashboard = useCallback(async (organizationId?: string | null) => {
    // Open first, so the dialog shows the picker loading (and then why it is empty)
    // instead of the click doing nothing visible until the fetch returns.
    setAddDashboardOpen(true);
    if (availableGrafanaDashboards.length === 0) {
      await fetchAvailableGrafanaDashboards(organizationId);
    }
  }, [availableGrafanaDashboards.length, fetchAvailableGrafanaDashboards]);

  // Submit new dashboard
  const handleSubmitDashboard = useCallback(async (
    dashboardId: string,
    label: string,
    variables: VariableValue[],
    systemId: string,
    environment: string
  ) => {
    try {
      setFormLoading(true);

      const selectedDashboard = availableGrafanaDashboards.find(d => d.id === dashboardId);
      if (!selectedDashboard) {
        throw new Error('Selected dashboard not found');
      }

      const payload = {
        systemUnderTestId: systemId,
        testEnvironment: environment,
        grafanaInstanceId: selectedDashboard.grafana_instance_id,
        grafanaDashboardId: selectedDashboard.id,
        dashboardName: selectedDashboard.name,
        dashboardUid: selectedDashboard.uid,
        dashboardLabel: label,
        variables: variables,
        tags: selectedDashboard.tags
          ? selectedDashboard.tags.filter(tag => !['system', 'environment', 'workload'].includes(tag))
          : []
      };

      const response = await authenticatedFetch(`/grafana/application-dashboards`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        // The API's own reason: a duplicate label is the common one (409).
        throw new Error(await apiErrorMessage(response, 'Failed to add dashboard configuration'));
      }

      await fetchApplicationDashboards(systemId, environment);
      setAddDashboardOpen(false);
    } finally {
      setFormLoading(false);
    }
  }, [availableGrafanaDashboards, fetchApplicationDashboards]);

  // Handle edit dashboard
  const handleEditDashboard = useCallback((dashboard: ApplicationDashboard) => {
    setEditingDashboard(dashboard);
    setEditDashboardOpen(true);
  }, []);

  // Submit edit dashboard
  const handleSubmitEditDashboard = useCallback(async (
    label: string,
    variables: VariableValue[],
    systemId: string,
    environment: string
  ) => {
    if (!editingDashboard) return;

    try {
      setEditFormLoading(true);

      const payload = {
        dashboardLabel: label,
        variables: variables
      };

      const response = await authenticatedFetch(
        `/grafana/application-dashboards/${editingDashboard.id}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );

      if (!response.ok) {
        throw new Error(await apiErrorMessage(response, 'Failed to update dashboard configuration'));
      }

      await fetchApplicationDashboards(systemId, environment);
      setEditDashboardOpen(false);
      setEditingDashboard(null);
    } finally {
      setEditFormLoading(false);
    }
  }, [editingDashboard, fetchApplicationDashboards]);

  // Handle delete dashboard
  const handleDeleteDashboard = useCallback(async (dashboard: ApplicationDashboard) => {
    try {
      const response = await authenticatedFetch(
        `/grafana/application-dashboards/${dashboard.id}/delete-info`,
        {
          method: 'GET',
          headers: { 'Content-Type': 'application/json' },
        }
      );

      if (response.ok) {
        const info = await response.json();
        setDeleteInfo(info);
      } else {
        setDeleteInfo(null);
      }
    } catch {
      setDeleteInfo(null);
    }

    setDeleteFromGrafana(false);
    setDeleteError(null);
    setDeletingDashboard(dashboard);
    setDeleteConfirmOpen(true);
  }, []);

  // Confirm delete
  const handleConfirmDelete = useCallback(async (systemId: string, environment: string) => {
    if (!deletingDashboard) return;

    try {
      setDeleteLoading(true);
      setDeleteError(null);

      const deleteUrl = deleteFromGrafana && deleteInfo?.canDeleteFromGrafana
        ? `/grafana/application-dashboards/${deletingDashboard.id}?deleteFromGrafana=true`
        : `/grafana/application-dashboards/${deletingDashboard.id}`;

      const response = await authenticatedFetch(deleteUrl, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
      });

      if (!response.ok) {
        const body = await response.json().catch(() => null);
        const message = body?.message
          ?? body?.error
          ?? `Failed to delete dashboard configuration (${response.status} ${response.statusText})`;
        throw new Error(message);
      }

      await fetchApplicationDashboards(systemId, environment);
      setDeleteConfirmOpen(false);
      setDeletingDashboard(null);
      setDeleteInfo(null);
      setDeleteFromGrafana(false);
    } catch (err) {
      setDeleteError(
        err && typeof err === 'object' && 'message' in err
          ? (err as Error).message
          : 'Failed to delete dashboard configuration'
      );
    } finally {
      setDeleteLoading(false);
    }
  }, [deletingDashboard, deleteFromGrafana, deleteInfo, fetchApplicationDashboards]);

  // Batch delete dashboards — queued server-side, since each delete cascades
  // into the metrics hypertables and a parallel batch froze the UI for minutes.
  const handleBatchDeleteDashboards = useCallback(async (
    ids: string[],
    deleteFromGrafanaFlag: boolean,
    _systemId: string,
    _environment: string
  ) => {
    const response = await authenticatedFetch('/grafana/application-dashboards/batch-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids, deleteFromGrafana: deleteFromGrafanaFlag }),
    });

    if (!response.ok) {
      throw new Error(await apiErrorMessage(response, 'Failed to queue dashboards for deletion'));
    }

    // The rows stay, marked. Dropping them locally told the user "queued for
    // deletion" and then nothing ever contradicted it: a permanently failed job
    // only surfaced as the dashboard reappearing after a reload, with the reason
    // buried in the API log. The badge is the contradiction.
    setDashboards(prev =>
      prev.map(d => (ids.includes(d.id) ? { ...d, deletion_status: 'queued' as const } : d)),
    );
  }, []);

  // Handle dashboard tag toggle
  const handleDashboardTagToggle = useCallback((tag: string) => {
    setSelectedDashboardTags(prev =>
      prev.includes(tag)
        ? prev.filter(t => t !== tag)
        : [...prev, tag]
    );
  }, []);

  // Clear dashboard tags
  const clearDashboardTags = useCallback(() => {
    setSelectedDashboardTags([]);
  }, []);

  // Clear delete state
  const clearDeleteState = useCallback(() => {
    setDeleteConfirmOpen(false);
    setDeleteInfo(null);
    setDeleteFromGrafana(false);
    setDeleteError(null);
  }, []);

  // Clear dashboards (when environment changes)
  const clearDashboards = useCallback(() => {
    setDashboards([]);
  }, []);

  return {
    // State
    dashboards,
    dashboardsLoading,
    availableGrafanaDashboards,
    availableDashboardsNotice,
    availableDashboardsLoading,

    // Filter state
    dashboardSearchText,
    selectedDashboardTags,

    // Dialog state
    addDashboardOpen,
    editDashboardOpen,
    deleteConfirmOpen,
    editingDashboard,
    deletingDashboard,
    deleteInfo,
    deleteFromGrafana,

    // Loading states
    formLoading,
    editFormLoading,
    deleteLoading,
    deleteError,
    dashboardsError,

    // Actions
    fetchApplicationDashboards,
    handleAddDashboard,
    handleSubmitDashboard,
    handleEditDashboard,
    handleSubmitEditDashboard,
    handleDeleteDashboard,
    handleConfirmDelete,
    handleBatchDeleteDashboards,

    // Filter actions
    setDashboardSearchText,
    handleDashboardTagToggle,
    clearDashboardTags,

    // Dialog actions
    setAddDashboardOpen,
    setEditDashboardOpen,
    setDeleteConfirmOpen,
    setDeleteFromGrafana,
    clearDeleteState,
    clearDashboards,
  };
}
