'use client';

import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/auth-context';
import { authenticatedFetch } from '@/lib/api';
import { TrendsPresetsAPI, PresetType, type TrendsPreset, type TrendsSeriesConfig } from '@/lib/trends-presets';
import { PresetFormData } from '../SaveTrendsPresetModal';
import type { DataSource } from '../types';
import { toSeriesConfig, type TrendView } from '../utils/preset-view';
import { TestRun } from '@/types/test-runs';

interface UseTrendsPresetsProps {
  testRun: TestRun | null;
  testRunId: string;
  showToast: (message: string) => void;
  /** What the editor draws, which is what gets saved. */
  view: TrendView;
}

export function useTrendsPresets({ testRun, testRunId, showToast, view }: UseTrendsPresetsProps) {
  const { user } = useAuth();
  const currentUserId = user?.id;
  // The id, not the run: a live run's object changes with every update.
  const runId = testRun?.test_run_id || testRunId;
  const [presets, setPresets] = useState<TrendsPreset[]>([]);
  const [presetsLoading, setPresetsLoading] = useState(false);
  const [savePresetModalOpen, setSavePresetModalOpen] = useState(false);
  const [presetsSaving, setPresetsSaving] = useState(false);

  // Load presets and enrich with dashboard_label if missing
  const fetchPresets = useCallback(async () => {
    try {
      setPresetsLoading(true);
      const presetsData = await TrendsPresetsAPI.getAll(runId);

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
  }, [runId, showToast]);

  // Save preset
  const savePreset = useCallback(async (presetData: PresetFormData) => {
    try {
      setPresetsSaving(true);

      let seriesConfig: TrendsSeriesConfig[] = toSeriesConfig(view.series);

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
                source: (presetData.source as DataSource) || 'grafana',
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
        source: presetData.source,
        series_config: seriesConfig.length > 0 ? seriesConfig : undefined,
        created_for_test_run_id: presetData.created_for_test_run_id,
        is_global: presetData.is_global,
        time_range_unit: presetData.time_range_unit,
        time_range_value: presetData.time_range_value,
        time_range_from: presetData.time_range_from,
        time_range_to: presetData.time_range_to,
      };

      const newPreset = await TrendsPresetsAPI.create(createRequest);
      await fetchPresets();
      showToast(`Preset "${newPreset.name}" saved successfully`);
      return newPreset;
    } catch (error) {
      console.error('Error saving preset:', error);
      showToast('Failed to save preset');
      throw error;
    } finally {
      setPresetsSaving(false);
    }
  }, [view, fetchPresets, showToast, testRun?.test_run_id]);

  // Save the editor's chart over a preset. Its time range and who sees it stay as they are.
  const updatePreset = useCallback(async (id: string): Promise<boolean> => {
    try {
      setPresetsSaving(true);
      const saved = await TrendsPresetsAPI.update(id, { series_config: toSeriesConfig(view.series), evaluate_type: view.evaluateType });
      setPresets((prev) => prev.map((p) => (p.id === id ? { ...p, ...saved, dashboard_label: p.dashboard_label } : p)));
      showToast(`Preset "${saved.name}" saved`);
      return true;
    } catch (error) {
      console.error('Error updating preset:', error);
      showToast('Failed to save the changes');
      return false;
    } finally {
      setPresetsSaving(false);
    }
  }, [view, showToast]);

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
    if (runId && presets.length === 0) {
      fetchPresets();
    }
  }, [runId, presets.length, fetchPresets]);

  return {
    presets,
    presetsLoading,
    savePresetModalOpen,
    setSavePresetModalOpen,
    presetsSaving,
    currentUserId,
    fetchPresets,
    savePreset,
    updatePreset,
    deletePreset,
  };
}
