'use client';

import { useState, useEffect, useCallback } from 'react';
import { authenticatedFetch } from '@/lib/api';
import { GraphPresetsAPI, GraphPreset, type GraphChartType } from '@/lib/graph-presets';
import { fetchGrafanaDashboardByUid } from '@/lib/grafana-dashboards';
import { GraphPresetFormData } from '../SaveGraphPresetModal';
import { SeriesConfig, MetricDataPoint } from '../types';
import { convertToSeriesConfigDto, convertFromAPISeriesConfig, extractYAxisFormat, generateChartName } from '../utils';
import { chartTypeOf } from '@/lib/charts';
import { TestRun } from '@/types/test-runs';

interface UseGraphsPresetsProps {
  testRun: TestRun | null;
  testRunId: string;
  showToast: (message: string) => void;
  addedSeries: SeriesConfig[];
  /** Overlay / split, saved into the preset's `chartOptions`. */
  axisMode: 'overlay' | 'split';
  setAxisMode: (mode: 'overlay' | 'split') => void;
  /** How the series are drawn, saved into `chartOptions` beside the axis mode. */
  chartType: GraphChartType;
  setChartType: (type: GraphChartType) => void;
  /** The title on screen, saved into `chartOptions` beside the axis mode. */
  chartName: string;
  /** `null` hands the title back to the series. */
  setChartName: (name: string | null) => void;
  setAddedSeries: (series: SeriesConfig[] | ((prev: SeriesConfig[]) => SeriesConfig[])) => void;
  setSeriesData: (data: Map<string, MetricDataPoint[]> | ((prev: Map<string, MetricDataPoint[]>) => Map<string, MetricDataPoint[]>)) => void;
  setChartDataLoading: (loading: boolean) => void;
  fetchSeriesData: (series: SeriesConfig) => Promise<MetricDataPoint[]>;
}

export function useGraphsPresets({
  testRun: _testRun,
  testRunId,
  showToast,
  addedSeries,
  axisMode,
  setAxisMode,
  chartType,
  setChartType,
  chartName,
  setChartName,
  setAddedSeries,
  setSeriesData,
  setChartDataLoading,
  fetchSeriesData,
}: UseGraphsPresetsProps) {
  const [presets, setPresets] = useState<GraphPreset[]>([]);
  const [presetsLoading, setPresetsLoading] = useState(false);
  const [savePresetModalOpen, setSavePresetModalOpen] = useState(false);
  const [presetSaving, setPresetSaving] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string | undefined>(undefined);

  // Extract current user ID from JWT token (stored in sessionStorage by keycloak-auth)
  useEffect(() => {
    const token = sessionStorage.getItem('perfana_access_token');
    if (token) {
      try {
        const payload = JSON.parse(atob(token.split('.')[1]));
        setCurrentUserId(payload.sub || payload.id);
      } catch (error) {
        console.error('Failed to parse user ID from token:', error);
      }
    }
  }, []);

  /**
   * Fetch presets for this test run
   */
  const fetchPresets = useCallback(async () => {
    try {
      setPresetsLoading(true);
      const fetchedPresets = await GraphPresetsAPI.getAll(testRunId);
      setPresets(fetchedPresets);
    } catch (error) {
      console.error('Error fetching graph presets:', error);
      showToast('Failed to load graph presets');
    } finally {
      setPresetsLoading(false);
    }
  }, [testRunId, showToast]);

  /**
   * Enrich series with yAxisFormat by fetching from dashboard panels if missing
   */
  const enrichSeriesWithFormat = useCallback(async (series: SeriesConfig): Promise<SeriesConfig> => {
    // If yAxisFormat already exists, return as-is
    if (series.yAxisFormat) {
      return series;
    }

    try {
      // Fetch the dashboard to get panel information
      // No instance to scope by: SeriesConfig is a PERSISTED preset shape and carries no
      // grafanaInstanceId, so adding one means migrating stored presets. The helper reports
      // the ambiguity instead of resolving it silently. See TODOS.md.
      const dashboard = await fetchGrafanaDashboardByUid(series.dashboardId);

      if (!dashboard) {
        console.warn(
          `No Grafana dashboard found for uid ${series.dashboardId} — the preset may reference a deleted or renamed dashboard`,
        );
        return series;
      }

      // Find the matching panel
      const panel = (
        (dashboard?.panels ?? []) as (Parameters<typeof extractYAxisFormat>[0] & { id: number })[]
      ).find((p) => p.id === series.panelId);

      if (!panel) {
        console.warn(`Panel ${series.panelId} not found in dashboard ${series.dashboardId}`);
        return series;
      }

      const yAxisFormat = extractYAxisFormat(panel);

      return {
        ...series,
        yAxisFormat
      };
    } catch (error) {
      console.error('Error enriching series with format:', error);
      return series;
    }
  }, []);

  /**
   * Handle loading a preset
   */
  const handleLoadPreset = useCallback(async (preset: GraphPreset) => {
    try {
      // Convert API series config to internal format
      const loadedSeries = preset.seriesConfig.map(convertFromAPISeriesConfig);

      // Enrich series with yAxisFormat if missing (for backward compatibility with old presets)
      const enrichedSeries = await Promise.all(
        loadedSeries.map(series => enrichSeriesWithFormat(series))
      );

      // Set the series
      setAddedSeries(enrichedSeries);
      // Absent on presets saved before the standard: overlay is what they were drawn as.
      setAxisMode(preset.chartOptions?.axisMode === 'split' ? 'split' : 'overlay');
      // Absent on presets saved before chart types, and unknown values, read as a line.
      setChartType(chartTypeOf(preset.chartOptions?.chartType));
      // A preset saved before the title was stored has only its name, which the save dialog
      // defaults to the title on screen. `chartOptions` is unvalidated and global presets are
      // shared, hence the typeof. A title that is just the composed default keeps following
      // the series, so adding one to a loaded preset does not leave it describing the old set.
      const storedTitle = preset.chartOptions?.title;
      const title = typeof storedTitle === 'string' ? storedTitle : preset.name;
      setChartName(title === generateChartName(enrichedSeries) ? null : title);

      // Fetch data for all series
      setChartDataLoading(true);
      const newSeriesData = new Map<string, MetricDataPoint[]>();

      await Promise.all(
        enrichedSeries.map(async (series) => {
          const data = await fetchSeriesData(series);
          newSeriesData.set(series.id, data);
        })
      );

      setSeriesData(newSeriesData);
      showToast(`Loaded preset: ${preset.name}`);
    } catch (error) {
      console.error('Error loading preset:', error);
      showToast('Failed to load preset');
    } finally {
      setChartDataLoading(false);
    }
  }, [enrichSeriesWithFormat, setAddedSeries, setAxisMode, setChartType, setChartName, setChartDataLoading, fetchSeriesData, setSeriesData, showToast]);

  /**
   * Handle saving a preset (with upsert logic)
   */
  const handleSavePreset = useCallback(async (formData: GraphPresetFormData) => {
    try {
      setPresetSaving(true);

      // Convert series config to DTO format (camelCase for API validation)
      const seriesConfigDto = addedSeries.map(convertToSeriesConfigDto);

      // Check if a preset with the same name and scope already exists.
      //
      // `presets` is what findAll returned, which for a regular user is
      // `own OR isGlobal` — so it contains OTHER people's global presets. Matching on
      // name alone meant saving a global preset whose name collided with someone
      // else's PATCHed their row: a 403 for a regular user (reported only as the
      // generic failure toast), but a global admin's PATCH succeeded and silently
      // overwrote it. Only ever upsert over a preset the caller owns.
      const existingPreset = presets.find(p =>
        p.name === formData.name &&
        p.userId === currentUserId &&
        p.isGlobal === formData.is_global &&
        (formData.is_global || p.testRunId === formData.test_run_id)
      );

      let response: Response;
      let isUpdate = false;

      if (existingPreset) {
        // Update existing preset
        isUpdate = true;
        response = await authenticatedFetch(`/graph-presets/${existingPreset.id}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
          },
          // No testRunId: UpdateGraphPresetDto omits it, so sending it is a silent
          // no-op that reads like a re-scope.
          body: JSON.stringify({
            name: formData.name,
            description: formData.description,
            seriesConfig: seriesConfigDto,
            chartOptions: { axisMode, chartType, title: chartName },
            isGlobal: formData.is_global
          }),
        });
      } else {
        // Create new preset
        response = await authenticatedFetch('/graph-presets', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            name: formData.name,
            description: formData.description,
            seriesConfig: seriesConfigDto,
            chartOptions: { axisMode, chartType, title: chartName },
            testRunId: formData.test_run_id,
            isGlobal: formData.is_global
          }),
        });
      }

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to ${isUpdate ? 'update' : 'create'} graph preset: ${errorText}`);
      }

      showToast(`Graph preset ${isUpdate ? 'updated' : 'saved'} successfully`);
      setSavePresetModalOpen(false);

      // Reload presets
      await fetchPresets();
    } catch (error) {
      console.error('Error saving preset:', error);
      showToast('Failed to save graph preset');
    } finally {
      setPresetSaving(false);
    }
  }, [addedSeries, axisMode, chartType, chartName, presets, currentUserId, showToast, fetchPresets]);

  /**
   * Handle deleting a preset
   */
  const handleDeletePreset = useCallback(async (presetId: string) => {
    try {
      await GraphPresetsAPI.delete(presetId);
      showToast('Graph preset deleted');

      // Reload presets
      await fetchPresets();
    } catch (error) {
      console.error('Error deleting preset:', error);
      showToast('Failed to delete preset');
    }
  }, [showToast, fetchPresets]);

  /**
   * Handle deleting all presets owned by the current user
   */
  const handleDeleteAllPresets = useCallback(async () => {
    try {
      if (!currentUserId) {
        showToast('Unable to determine current user');
        return;
      }

      // Filter presets owned by current user
      const userPresets = presets.filter(p => p.userId === currentUserId);

      if (userPresets.length === 0) {
        showToast('No presets to delete');
        return;
      }

      // Delete all user presets
      await Promise.all(
        userPresets.map(preset => GraphPresetsAPI.delete(preset.id))
      );

      showToast(`Deleted ${userPresets.length} preset${userPresets.length === 1 ? '' : 's'}`);

      // Reload presets
      await fetchPresets();
    } catch (error) {
      console.error('Error deleting all presets:', error);
      showToast('Failed to delete all presets');
    }
  }, [currentUserId, presets, showToast, fetchPresets]);

  /**
   * Load presets when component mounts (even when collapsed for accurate count)
   */
  useEffect(() => {
    fetchPresets();
  }, [testRunId, fetchPresets]);

  return {
    presets,
    presetsLoading,
    savePresetModalOpen,
    setSavePresetModalOpen,
    presetSaving,
    currentUserId,
    fetchPresets,
    handleLoadPreset,
    handleSavePreset,
    handleDeletePreset,
    handleDeleteAllPresets,
  };
}
