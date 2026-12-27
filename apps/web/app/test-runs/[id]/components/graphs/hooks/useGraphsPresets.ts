'use client';

import { useState, useEffect, useCallback } from 'react';
import { GraphPresetsAPI, GraphPreset, type GraphChartType } from '@/lib/graph-presets';
import { GraphPresetFormData } from '../SaveGraphPresetModal';
import { SeriesConfig } from '../types';
import { convertToSeriesConfigDto } from '../utils';

interface UseGraphsPresetsProps {
  testRunId: string;
  showToast: (message: string) => void;
  addedSeries: SeriesConfig[];
  /** Overlay / split, saved into the preset's `chartOptions`. */
  axisMode: 'overlay' | 'split';
  /** How the series are drawn, saved into `chartOptions` beside the axis mode. */
  chartType: GraphChartType;
  /** The title on screen, saved into `chartOptions` beside the axis mode. */
  chartName: string;
}

export function useGraphsPresets({
  testRunId,
  showToast,
  addedSeries,
  axisMode,
  chartType,
  chartName,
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
   * Handle saving a preset (with upsert logic). Answers the saved preset, or null when it failed.
   */
  const handleSavePreset = useCallback(async (formData: GraphPresetFormData): Promise<GraphPreset | null> => {
    try {
      setPresetSaving(true);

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

      const content = {
        name: formData.name,
        description: formData.description,
        isGlobal: formData.is_global,
        seriesConfig: addedSeries.map(convertToSeriesConfigDto),
        chartOptions: { axisMode, chartType, title: chartName },
      };
      // No testRunId on an update: UpdateGraphPresetDto omits it, so sending it is a silent
      // no-op that reads like a re-scope.
      const saved = existingPreset
        ? await GraphPresetsAPI.update(existingPreset.id, content)
        : await GraphPresetsAPI.create({ ...content, testRunId: formData.test_run_id ?? testRunId });

      showToast(`Graph preset ${existingPreset ? 'updated' : 'saved'} successfully`);
      setSavePresetModalOpen(false);

      // Reload presets
      await fetchPresets();
      return saved;
    } catch (error) {
      console.error('Error saving preset:', error);
      showToast('Failed to save graph preset');
      return null;
    } finally {
      setPresetSaving(false);
    }
  }, [addedSeries, axisMode, chartType, chartName, presets, currentUserId, testRunId, showToast, fetchPresets]);

  /** Write the chart on screen over a preset, keeping its name, description and scope. */
  const handleUpdatePreset = useCallback(async (presetId: string): Promise<boolean> => {
    try {
      setPresetSaving(true);
      await GraphPresetsAPI.update(presetId, {
        seriesConfig: addedSeries.map(convertToSeriesConfigDto),
        chartOptions: { axisMode, chartType, title: chartName },
      });
      showToast('Graph preset updated');
      await fetchPresets();
      return true;
    } catch (error) {
      console.error('Error updating preset:', error);
      showToast('Failed to save the changes');
      return false;
    } finally {
      setPresetSaving(false);
    }
  }, [addedSeries, axisMode, chartType, chartName, showToast, fetchPresets]);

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
    handleSavePreset,
    handleUpdatePreset,
    handleDeletePreset,
    handleDeleteAllPresets,
  };
}
