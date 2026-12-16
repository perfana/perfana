'use client';

import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/auth-context';
import { authenticatedFetch } from '@/lib/api';
import { TrendsPresetsAPI, PresetType, TrendsSeriesConfig, type StoredTimeRange } from '@/lib/trends-presets';
import { TrendsPreset } from '../TrendsPresetsTable';
import { PresetFormData } from '../SaveTrendsPresetModal';
import {
  ApplicationDashboard,
  Panel,
  TrendsSeries,
  DataSource,
} from '../types';
import { TestRun } from '@/types/test-runs';

interface UseTrendsPresetsProps {
  testRun: TestRun | null;
  testRunId: string;
  showToast: (message: string) => void;
  // Data hooks functions
  selectedSource: DataSource;
  addedSeries: TrendsSeries[];
  dashboards: ApplicationDashboard[];
  fetchApplicationDashboards: () => Promise<ApplicationDashboard[]>;
  setSelectedSource: (source: DataSource) => void;
  setSelectedDashboard: (dashboard: ApplicationDashboard | null) => void;
  setSelectedMetric: (metric: Panel | null) => void;
  setEvaluateType: (type: string) => void;
  setPresetName: (name: string | null) => void;
  setAddedSeries: (series: TrendsSeries[] | ((prev: TrendsSeries[]) => TrendsSeries[])) => void;
  /** Puts the card's time range back to a preset's. Optional: a caller without it keeps its range. */
  restoreTimeRange?: (stored: StoredTimeRange) => void;
}

export function useTrendsPresets({
  testRun,
  testRunId,
  showToast,
  selectedSource,
  addedSeries,
  dashboards,
  fetchApplicationDashboards,
  setSelectedSource,
  setSelectedDashboard,
  setSelectedMetric,
  setEvaluateType,
  setPresetName,
  setAddedSeries,
  restoreTimeRange,
}: UseTrendsPresetsProps) {
  const { user } = useAuth();
  const currentUserId = user?.id;
  const [presets, setPresets] = useState<TrendsPreset[]>([]);
  const [presetsLoading, setPresetsLoading] = useState(false);
  const [savePresetModalOpen, setSavePresetModalOpen] = useState(false);
  const [presetsSaving, setPresetsSaving] = useState(false);
  const [applyingPreset, setApplyingPreset] = useState(false);

  // Load presets and enrich with dashboard_label if missing
  const fetchPresets = useCallback(async () => {
    try {
      setPresetsLoading(true);
      const presetsData = await TrendsPresetsAPI.getAll(testRun?.test_run_id || testRunId);

      // Enrich presets with dashboard_label if missing (for backward compatibility)
      const enrichedPresets = await Promise.all(
        presetsData.map(async (preset) => {
          if (!preset.dashboard_label && preset.application_dashboard_id) {
            try {
              const response = await authenticatedFetch(
                `/grafana/application-dashboards/${preset.application_dashboard_id}`
              );
              if (response.ok) {
                const dashboardData = await response.json();
                return { ...preset, dashboard_label: dashboardData.dashboard_label };
              }
            } catch (error) {
              console.warn('Failed to enrich preset with dashboard_label:', error);
            }
          }
          return preset;
        })
      );

      setPresets(enrichedPresets);
    } catch (error) {
      console.error('Error fetching presets:', error);
      showToast('Failed to load presets');
    } finally {
      setPresetsLoading(false);
    }
  }, [testRun, testRunId, showToast]);

  // Apply preset to current filter state
  const applyPreset = useCallback(async (preset: TrendsPreset) => {
    try {
      setApplyingPreset(true);

      // Apply source if present in preset (defaults to grafana for backwards compatibility)
      const presetSource = (preset.source as DataSource) || 'grafana';
      setSelectedSource(presetSource);

      // Dashboard/panel are context for the next preset save only — the cascade holds
      // its own selection, and the series below are restored from series_config.
      if (preset.application_dashboard_id) {
        const currentDashboards = dashboards.length > 0 ? dashboards : await fetchApplicationDashboards();
        const dashboard = currentDashboards.find(d => d.id === preset.application_dashboard_id)
          ?? (preset.dashboard_label
            ? currentDashboards.find(d => d.dashboard_label === preset.dashboard_label)
            : undefined);
        if (!dashboard) {
          showToast(`Dashboard "${preset.dashboard_label || preset.application_dashboard_id}" not found — it may have been deleted; the series are restored as saved.`);
        }
        setSelectedDashboard(dashboard ?? {
          id: preset.application_dashboard_id,
          dashboard_label: preset.dashboard_label || '',
          dashboard_name: preset.dashboard_label || '',
          dashboard_uid: '',
        } as ApplicationDashboard);
        if (preset.panel_id != null && preset.panel_title) {
          setSelectedMetric({
            id: preset.panel_id,
            title: preset.panel_title,
            type: presetSource === 'dynatrace' ? 'dynatrace' : 'graph',
            applicationDashboardId: preset.application_dashboard_id,
          } as Panel);
        }
      }

      // Apply evaluateType if present in preset
      if (preset.evaluate_type) {
        setEvaluateType(preset.evaluate_type);
      }

      // Restore the time range it was saved with. A preset saved before ranges were stored
      // leaves the card's range alone.
      if (preset.time_range_unit && restoreTimeRange) {
        restoreTimeRange({
          time_range_unit: preset.time_range_unit,
          time_range_value: preset.time_range_value ?? null,
          time_range_from: preset.time_range_from ?? null,
          time_range_to: preset.time_range_to ?? null,
        });
      }

      // Restore series config if present
      if (preset.series_config && Array.isArray(preset.series_config) && preset.series_config.length > 0) {
        // Filter out invalid entries (e.g. empty arrays, entries missing required fields)
        const validConfigs = preset.series_config.filter((config) =>
          config && typeof config === 'object' && !Array.isArray(config) &&
          config.dashboardId && config.panelId != null && config.metricName
        );
        if (validConfigs.length > 0) {
          const restoredSeries: TrendsSeries[] = validConfigs.map((config) => ({
            id: `${config.dashboardId}-${config.panelId}-${config.metricName}-${Date.now()}-${Math.random()}`,
            dashboardId: config.dashboardId,
            dashboardLabel: config.dashboardLabel,
            panelId: config.panelId,
            panelTitle: config.panelTitle,
            metricName: config.metricName,
            source: config.source || 'grafana',
            yAxisFormat: config.yAxisFormat,
            metricsSourceId: config.metricsSourceId,
            isAggregated: config.isAggregated,
            colorSlot: config.colorSlot,
            hidden: config.hidden
          }));
          setAddedSeries(restoredSeries);
          // Only when its series went on the chart: otherwise the title would name a preset
          // while the chart still draws whatever it had before.
          setPresetName(preset.name);
        }
      }

      showToast(`Applied preset: ${preset.name}`);
    } catch (error) {
      showToast('Failed to apply preset - please try again');
    } finally {
      setApplyingPreset(false);
    }
  }, [
    dashboards,
    showToast,
    fetchApplicationDashboards,
    setSelectedSource,
    setSelectedDashboard,
    setSelectedMetric,
    setEvaluateType,
    restoreTimeRange,
    setPresetName,
    setAddedSeries,
  ]);

  // Save preset
  const savePreset = useCallback(async (presetData: PresetFormData) => {
    try {
      setPresetsSaving(true);

      // Convert addedSeries to series_config format, filtering out invalid entries
      let seriesConfig: TrendsSeriesConfig[] = addedSeries
        .filter(series =>
          series && typeof series === 'object' && !Array.isArray(series) &&
          series.dashboardId && series.panelId != null && series.metricName
        )
        .map(series => ({
          dashboardId: series.dashboardId,
          dashboardLabel: series.dashboardLabel,
          panelId: series.panelId,
          panelTitle: series.panelTitle,
          metricName: series.metricName,
          source: series.source,
          yAxisFormat: series.yAxisFormat,
          metricsSourceId: series.metricsSourceId,
          isAggregated: series.isAggregated,
          colorSlot: series.colorSlot,
          hidden: series.hidden
        }));

      // If no series were added but we have a selected panel, fetch all available metrics
      if (seriesConfig.length === 0 && presetData.application_dashboard_id && presetData.panel_id != null) {
        try {
          const params = new URLSearchParams({
            applicationDashboardId: presetData.application_dashboard_id,
            panelId: presetData.panel_id.toString(),
            // Same run scoping as the picker, or a preset saved with "all series" would
            // pick up names no current run produces. Human test_run_id only — the route
            // param can be the row UUID, which ds_metrics does not key on.
            ...(testRun?.test_run_id ? { testRunId: testRun.test_run_id } : {}),
          });
          const metricsResponse = await authenticatedFetch(
            `/metrics/ds-metrics/distinct-names?${params.toString()}`,
            { headers: { 'Content-Type': 'application/json' } }
          );
          if (metricsResponse.ok) {
            const metricNames: string[] = await metricsResponse.json();
            if (metricNames.length > 0) {
              seriesConfig = metricNames.map(metricName => ({
                dashboardId: presetData.application_dashboard_id!,
                dashboardLabel: presetData.dashboard_label || '',
                panelId: presetData.panel_id!,
                panelTitle: presetData.panel_title || '',
                metricName,
                source: selectedSource,
                yAxisFormat: '',
                metricsSourceId: ''
              }));
            }
          }
        } catch (err) {
          console.warn('Failed to auto-fetch metrics for preset:', err);
        }
      }

      const createRequest = {
        name: presetData.name,
        description: presetData.description,
        preset_type: presetData.preset_type as PresetType,
        application_dashboard_id: presetData.application_dashboard_id,
        panel_id: presetData.panel_id,
        panel_title: presetData.panel_title,
        evaluate_type: presetData.evaluate_type,
        source: selectedSource,
        series_config: seriesConfig.length > 0 ? seriesConfig : undefined,
        created_for_test_run_id: presetData.created_for_test_run_id,
        is_global: presetData.is_global,
        time_range_unit: presetData.time_range_unit,
        time_range_value: presetData.time_range_value,
        time_range_from: presetData.time_range_from,
        time_range_to: presetData.time_range_to,
      };

      const newPreset = await TrendsPresetsAPI.create(createRequest);
      setPresetName(newPreset.name);
      await fetchPresets();
      showToast(`Preset "${newPreset.name}" saved successfully`);
    } catch (error) {
      console.error('Error saving preset:', error);
      showToast('Failed to save preset');
      throw error;
    } finally {
      setPresetsSaving(false);
    }
  }, [addedSeries, selectedSource, fetchPresets, setPresetName, showToast, testRun?.test_run_id]);

  // Delete preset
  const deletePreset = useCallback(async (presetId: string) => {
    try {
      await TrendsPresetsAPI.delete(presetId);
      setPresets(prev => prev.filter(p => p.id !== presetId));
      showToast('Preset deleted successfully');
    } catch (error) {
      console.error('Error deleting preset:', error);
      showToast('Failed to delete preset');
    }
  }, [showToast]);

  // Load presets when component mounts
  useEffect(() => {
    if ((testRun?.test_run_id || testRunId) && presets.length === 0) {
      fetchPresets();
    }
  }, [testRun, testRunId, presets.length, fetchPresets]);

  return {
    presets,
    presetsLoading,
    savePresetModalOpen,
    setSavePresetModalOpen,
    presetsSaving,
    applyingPreset,
    currentUserId,
    fetchPresets,
    applyPreset,
    savePreset,
    deletePreset,
  };
}
