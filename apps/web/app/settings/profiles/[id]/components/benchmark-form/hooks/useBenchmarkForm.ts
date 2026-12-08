'use client';

import { useState, useEffect, useCallback } from 'react';
import { fetchGrafanaDashboardByUid } from '@/lib/grafana-dashboards';
import { fetchSplunkPanelTitles } from '@/lib/splunk';
import { fetchLokiPanelTitles } from '@/lib/loki';
import { fetchEsPanelTitles } from '@/lib/elasticsearch';
import { getUnit } from '@/lib/units';
import {
  CreateProfileBenchmarkData,
  UpdateProfileBenchmarkData,
  ProfileBenchmark,
  PERF_TEST_PROFILE_DASHBOARD,
  DYNATRACE_HOSTS_PROFILE_DASHBOARD,
  SPLUNK_PROFILE_DASHBOARD,
  LOKI_PROFILE_DASHBOARD,
  ELASTICSEARCH_PROFILE_DASHBOARD,
  isPerfTestProfileDashboard,
  isDynatraceHostsProfileDashboard,
  isSplunkProfileDashboard,
  isLokiProfileDashboard,
  isEsProfileDashboard,
} from '@/lib/profile-benchmarks';
import {
  PERF_TEST_PROFILE_SOURCE,
  PERF_TEST_PROFILE_PANELS,
  DYNATRACE_HOSTS_PROFILE_SOURCE,
  DYNATRACE_BENCHMARK_SOURCE,
  DYNATRACE_HOST_PROFILE_PANELS,
  SPLUNK_PROFILE_SOURCE,
  SPLUNK_BENCHMARK_SOURCE,
  LOKI_PROFILE_SOURCE,
  LOKI_BENCHMARK_SOURCE,
  ELASTICSEARCH_PROFILE_SOURCE,
  ELASTICSEARCH_BENCHMARK_SOURCE,
} from '@perfana/shared/constants';
import { ProfileDashboard } from '@/lib/profiles';
import {
  BenchmarkFormData,
  GrafanaPanel,
  SUPPORTED_PANEL_TYPES,
} from '../types';
import {
  parseValueWithUnit,
  isValidNumericValue,
  processPercentUnitValue,
} from '../utils';

interface UseBenchmarkFormProps {
  mode: 'create' | 'edit';
  benchmark?: ProfileBenchmark;
  profileDashboards: ProfileDashboard[];
  open: boolean;
  onSubmit: (data: CreateProfileBenchmarkData | UpdateProfileBenchmarkData) => Promise<void>;
  onClose: () => void;
}

const INITIAL_FORM_DATA: BenchmarkFormData = {
  selectedDashboard: null,
  selectedPanel: null,
  workloadPattern: '.*',
  evaluateType: 'avg',
  requirementOperator: 'lt',
  requirementValue: '',
  tags: [],
  averageAll: false,
  matchPattern: '',
  validateWithDefaultIfNoData: false,
  validateWithDefaultIfNoDataValue: '',
};

export function useBenchmarkForm({
  mode,
  benchmark,
  profileDashboards,
  open,
  onSubmit,
  onClose,
}: UseBenchmarkFormProps) {
  // Form data state
  const [formData, setFormData] = useState<BenchmarkFormData>(INITIAL_FORM_DATA);

  // Loading states
  const [formLoading, setFormLoading] = useState(false);
  const [panelsLoading, setPanelsLoading] = useState(false);

  // Available options
  const [availablePanels, setAvailablePanels] = useState<GrafanaPanel[]>([]);

  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>('');

  // Fetch dashboard panels from Grafana. The perf-test pseudo-dashboard has no Grafana
  // uid to ask for (its uid field holds a regex); its panels are the fixed set every
  // scenario dashboard carries.
  const fetchDashboardPanels = useCallback(async (dashboard: ProfileDashboard) => {
    if (isPerfTestProfileDashboard(dashboard)) {
      setAvailablePanels(PERF_TEST_PROFILE_PANELS.map((p) => ({ ...p, type: PERF_TEST_PROFILE_SOURCE })));
      return;
    }
    // Dynatrace host dashboards likewise: the fixed metric set every mapped host carries. The
    // ids are synthetic (a host's real panel id differs per host); grafana-sync resolves them.
    if (isDynatraceHostsProfileDashboard(dashboard)) {
      setAvailablePanels(DYNATRACE_HOST_PROFILE_PANELS.map((p) => ({ ...p, type: DYNATRACE_BENCHMARK_SOURCE })));
      return;
    }
    // Splunk panels are user-authored per workload, so the list is every panel title in use (plus
    // the starter panels). The SLO is matched on the title; these ids only key the picker.
    // Loki and Elasticsearch panels are the same.
    if (isSplunkProfileDashboard(dashboard) || isLokiProfileDashboard(dashboard) || isEsProfileDashboard(dashboard)) {
      const loki = isLokiProfileDashboard(dashboard);
      const es = isEsProfileDashboard(dashboard);
      try {
        setPanelsLoading(true);
        const titles = es ? await fetchEsPanelTitles() : loki ? await fetchLokiPanelTitles() : await fetchSplunkPanelTitles();
        const type = es ? ELASTICSEARCH_BENCHMARK_SOURCE : loki ? LOKI_BENCHMARK_SOURCE : SPLUNK_BENCHMARK_SOURCE;
        setAvailablePanels(
          titles.map((t, i) => ({ id: i + 1, title: t.panelTitle, type, yAxesFormat: t.metricUnit })),
        );
      } catch {
        setAvailablePanels([]);
      } finally {
        setPanelsLoading(false);
      }
      return;
    }
    const dashboardUid = dashboard.dashboardUid;
    if (!dashboardUid) return;

    try {
      setPanelsLoading(true);
      // A ProfileDashboard carries a Grafana LABEL, not an instance id, and this endpoint
      // takes the id — so the uid goes out unscoped and the helper reports the ambiguity
      // rather than hiding it. The sibling useDashboardForm resolves label -> instance from
      // its availableInstances list; this hook does not have one. See TODOS.md.
      const grafanaDashboard = await fetchGrafanaDashboardByUid(dashboardUid);
      const filteredPanels = ((grafanaDashboard?.panels ?? []) as GrafanaPanel[]).filter((panel) =>
        SUPPORTED_PANEL_TYPES.includes(panel.type),
      );
      setAvailablePanels(filteredPanels);
    } catch {
      setAvailablePanels([]);
    } finally {
      setPanelsLoading(false);
    }
  }, []);

  // Validation function
  const validateForm = useCallback(() => {
    const errors: Record<string, string> = {};

    if (!formData.selectedDashboard) {
      errors.selectedDashboard = 'Dashboard is required';
    }

    if (!formData.selectedPanel) {
      errors.selectedPanel = 'Metric is required';
    }

    if (!formData.requirementValue || formData.requirementValue.trim() === '') {
      errors.requirementValue = 'Requirement value is required';
    } else if (!isValidNumericValue(formData.requirementValue)) {
      errors.requirementValue = 'Requirement value must be a valid number';
    }

    if (formData.validateWithDefaultIfNoData) {
      if (!formData.validateWithDefaultIfNoDataValue || formData.validateWithDefaultIfNoDataValue.trim() === '') {
        errors.validateWithDefaultIfNoDataValue = 'Default value is required when "Use Default If No Data" is enabled';
      } else if (!isValidNumericValue(formData.validateWithDefaultIfNoDataValue)) {
        errors.validateWithDefaultIfNoDataValue = 'Default value must be a valid number';
      }
    }

    setValidationErrors(errors);
    return Object.keys(errors).length === 0;
  }, [formData]);

  // Check if form is valid for submit button
  const isFormValid = useCallback(() => {
    return (
      formData.selectedDashboard &&
      formData.selectedPanel &&
      formData.requirementValue &&
      formData.requirementValue.trim() !== '' &&
      (!formData.validateWithDefaultIfNoData ||
        (formData.validateWithDefaultIfNoDataValue && formData.validateWithDefaultIfNoDataValue.trim() !== ''))
    );
  }, [formData]);

  // Initialize form data when editing
  useEffect(() => {
    if (mode === 'edit' && benchmark && open) {
      const dashboard = benchmark.source === PERF_TEST_PROFILE_SOURCE
        ? { ...PERF_TEST_PROFILE_DASHBOARD, dashboardUid: benchmark.dashboardUid || PERF_TEST_PROFILE_DASHBOARD.dashboardUid }
        : benchmark.source === DYNATRACE_HOSTS_PROFILE_SOURCE
          ? { ...DYNATRACE_HOSTS_PROFILE_DASHBOARD, dashboardUid: benchmark.dashboardUid || DYNATRACE_HOSTS_PROFILE_DASHBOARD.dashboardUid }
          : benchmark.source === SPLUNK_PROFILE_SOURCE
            ? { ...SPLUNK_PROFILE_DASHBOARD, dashboardUid: benchmark.dashboardUid || SPLUNK_PROFILE_DASHBOARD.dashboardUid }
            : benchmark.source === LOKI_PROFILE_SOURCE
              ? { ...LOKI_PROFILE_DASHBOARD, dashboardUid: benchmark.dashboardUid || LOKI_PROFILE_DASHBOARD.dashboardUid }
              : benchmark.source === ELASTICSEARCH_PROFILE_SOURCE
                ? { ...ELASTICSEARCH_PROFILE_DASHBOARD, dashboardUid: benchmark.dashboardUid || ELASTICSEARCH_PROFILE_DASHBOARD.dashboardUid }
                : profileDashboards.find(d => d.id === benchmark.profileDashboardId);
      const isLoki = benchmark.source === LOKI_PROFILE_SOURCE;
      const isEs = benchmark.source === ELASTICSEARCH_PROFILE_SOURCE;
      const isSplunk = benchmark.source === SPLUNK_PROFILE_SOURCE || isLoki || isEs;

      setFormData({
        selectedDashboard: dashboard || null,
        // A Splunk panel SLO stores no panel id: the picker matches it on the title.
        selectedPanel: isSplunk && benchmark.panelTitle ? {
          id: 0,
          title: benchmark.panelTitle,
          type: isEs ? ELASTICSEARCH_BENCHMARK_SOURCE : isLoki ? LOKI_BENCHMARK_SOURCE : SPLUNK_BENCHMARK_SOURCE,
          yAxesFormat: benchmark.metricUnit || null,
        } : benchmark.panelId ? {
          id: benchmark.panelId,
          title: benchmark.panelTitle || '',
          type: benchmark.panelType || '',
          yAxesFormat: benchmark.metricUnit || null,
        } : null,
        workloadPattern: benchmark.workloadPattern || '.*',
        evaluateType: benchmark.evaluateType || 'avg',
        requirementOperator: benchmark.requirementOperator || 'lt',
        requirementValue: benchmark.requirementValue?.toString() || '',
        tags: benchmark.tags || [],
        averageAll: benchmark.averageAll ?? false,
        matchPattern: benchmark.matchPattern || '',
        validateWithDefaultIfNoData: benchmark.validateWithDefaultIfNoData ?? false,
        validateWithDefaultIfNoDataValue: benchmark.validateWithDefaultIfNoDataValue?.toString() || '',
      });

      if (dashboard) {
        fetchDashboardPanels(dashboard);
      }
    } else if (mode === 'create' && open) {
      setFormData(INITIAL_FORM_DATA);
      setAvailablePanels([]);
    }
    setError('');
    setValidationErrors({});
  }, [mode, benchmark, open, profileDashboards, fetchDashboardPanels]);

  // Handle form field updates
  const updateFormField = useCallback(<K extends keyof BenchmarkFormData>(
    field: K,
    value: BenchmarkFormData[K]
  ) => {
    setFormData(prev => ({ ...prev, [field]: value }));
    // Clear validation error for this field
    if (validationErrors[field]) {
      setValidationErrors(prev => {
        const { [field]: _, ...rest } = prev;
        return rest;
      });
    }
  }, [validationErrors]);

  // Handle dashboard selection
  const handleDashboardSelect = useCallback((dashboard: ProfileDashboard | null) => {
    let autoPopulatedTags: string[] = [];
    if (mode === 'create' && dashboard?.tags) {
      autoPopulatedTags = dashboard.tags.filter(tag => {
        const lowerTag = tag.toLowerCase();
        return !lowerTag.includes('perfana') && !lowerTag.includes('ig');
      });
    }

    setFormData(prev => ({
      ...prev,
      selectedDashboard: dashboard,
      selectedPanel: null,
      tags: mode === 'create' ? autoPopulatedTags : prev.tags,
    }));

    if (dashboard) {
      fetchDashboardPanels(dashboard);
    } else {
      setAvailablePanels([]);
    }

    if (validationErrors.selectedDashboard) {
      setValidationErrors(prev => {
        const { selectedDashboard: _selectedDashboard, ...rest } = prev;
        return rest;
      });
    }
  }, [mode, fetchDashboardPanels, validationErrors.selectedDashboard]);

  // Handle panel selection
  const handlePanelSelect = useCallback((panel: GrafanaPanel | null) => {
    let requirementValue = formData.requirementValue;
    if (panel?.yAxesFormat && !parseValueWithUnit(requirementValue).unit) {
      const unit = getUnit(panel.yAxesFormat);
      if (unit.format && requirementValue && !requirementValue.includes(unit.format)) {
        requirementValue = requirementValue + unit.format;
      }
    }

    setFormData(prev => ({
      ...prev,
      selectedPanel: panel,
      requirementValue,
    }));

    if (validationErrors.selectedPanel) {
      setValidationErrors(prev => {
        const { selectedPanel: _selectedPanel, ...rest } = prev;
        return rest;
      });
    }
  }, [formData.requirementValue, validationErrors.selectedPanel]);

  // Handle form submission
  const handleSubmit = useCallback(async () => {
    if (!validateForm()) return;

    try {
      setFormLoading(true);
      setError('');

      const _parsedRequirementValue = parseValueWithUnit(formData.requirementValue);
      const isPercentUnit = formData.selectedPanel?.yAxesFormat === 'percentunit';
      const processedRequirementValue = processPercentUnitValue(formData.requirementValue, isPercentUnit);
      const processedDefaultValue = formData.validateWithDefaultIfNoData
        ? processPercentUnitValue(formData.validateWithDefaultIfNoDataValue, isPercentUnit)
        : '';

      const isPerfTest = isPerfTestProfileDashboard(formData.selectedDashboard);
      const isDynatraceHosts = isDynatraceHostsProfileDashboard(formData.selectedDashboard);
      const isLoki = isLokiProfileDashboard(formData.selectedDashboard);
      const isEs = isEsProfileDashboard(formData.selectedDashboard);
      // Splunk, Loki and Elasticsearch all key their SLO on the panel title.
      const isSplunk = isSplunkProfileDashboard(formData.selectedDashboard) || isLoki || isEs;
      const isPattern = isPerfTest || isDynatraceHosts || isSplunk;
      const payload: CreateProfileBenchmarkData | UpdateProfileBenchmarkData = {
        profileDashboardId: isPattern ? undefined : formData.selectedDashboard!.id,
        workloadPattern: formData.workloadPattern,
        source: isPerfTest
          ? PERF_TEST_PROFILE_SOURCE
          : isDynatraceHosts
            ? DYNATRACE_HOSTS_PROFILE_SOURCE
            : isLoki
              ? LOKI_PROFILE_SOURCE
              : isEs
                ? ELASTICSEARCH_PROFILE_SOURCE
                : isSplunk
                ? SPLUNK_PROFILE_SOURCE
                : 'grafana',
        grafanaInstance: isPattern ? undefined : formData.selectedDashboard!.grafanaLabel,
        // For perf-test / Dynatrace hosts / Splunk this is the uid regex grafana-sync fans out over, not a dashboard uid.
        dashboardUid: formData.selectedDashboard!.dashboardUid,
        // A Splunk panel SLO is keyed on panelTitle; the picker's id is not a panel id.
        panelId: isSplunk ? undefined : formData.selectedPanel?.id,
        panelTitle: formData.selectedPanel?.title || '',
        panelType: formData.selectedPanel?.type || '',
        panelDescription: formData.selectedPanel?.description || '',
        evaluateType: formData.evaluateType,
        metricUnit: formData.selectedPanel?.yAxesFormat || undefined,
        requirementOperator: formData.requirementOperator,
        requirementValue: parseFloat(parseValueWithUnit(processedRequirementValue).value || '0'),
        averageAll: formData.averageAll,
        matchPattern: formData.matchPattern || undefined,
        validateWithDefaultIfNoData: formData.validateWithDefaultIfNoData,
        validateWithDefaultIfNoDataValue: formData.validateWithDefaultIfNoData && processedDefaultValue
          ? parseFloat(parseValueWithUnit(processedDefaultValue).value || '0')
          : undefined,
        tags: formData.tags,
        metadata: {},
      };

      await onSubmit(payload);
      onClose();
    } catch (err) {
      setError(
        err && typeof err === 'object' && 'message' in err
          ? (err as Error).message
          : 'Failed to save benchmark'
      );
    } finally {
      setFormLoading(false);
    }
  }, [formData, validateForm, onSubmit, onClose]);

  // Handle cancel
  const handleCancel = useCallback(() => {
    setError('');
    setValidationErrors({});
    onClose();
  }, [onClose]);

  return {
    // State
    formData,
    formLoading,
    panelsLoading,
    availablePanels,
    validationErrors,
    error,

    // Validation
    isFormValid,

    // Handlers
    updateFormField,
    handleDashboardSelect,
    handlePanelSelect,
    handleSubmit,
    handleCancel,
  };
}
