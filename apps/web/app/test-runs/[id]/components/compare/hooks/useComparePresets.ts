'use client';

import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/auth-context';
import { ComparePresetsAPI, PresetType, type ComparePreset } from '@/lib/compare-presets';
import { PresetFormData } from '../SavePresetModal';
import { TestRun } from '@/types/test-runs';
import { toSeriesConfig, type CompareView } from '../utils/preset-view';

interface UseComparePresetsProps {
  testRun: TestRun | null;
  testRunId: string;
  showToast: (message: string) => void;
  /** What the editor shows, which is what "Save changes" stores. */
  view: CompareView;
}

export function useComparePresets({ testRun, testRunId, showToast, view }: UseComparePresetsProps) {
  const { user } = useAuth();
  const currentUserId = user?.id;
  // The id, not the run: a live run's object changes with every update.
  const runId = testRun?.test_run_id || testRunId;
  const [presets, setPresets] = useState<ComparePreset[]>([]);
  const [presetsLoading, setPresetsLoading] = useState(false);
  const [savePresetModalOpen, setSavePresetModalOpen] = useState(false);
  const [presetsSaving, setPresetsSaving] = useState(false);

  // Load presets
  const fetchPresets = useCallback(async () => {
    try {
      setPresetsLoading(true);
      const presetsData = await ComparePresetsAPI.getAll(runId);
      setPresets(presetsData);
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

      const createRequest = {
        name: presetData.name,
        description: presetData.description,
        preset_type: presetData.preset_type as PresetType,
        series_search_text: presetData.series_search_text || undefined,
        show_percentiles: presetData.show_percentiles,
        application_dashboard_id: presetData.application_dashboard_id,
        panel_id: presetData.panel_id,
        panel_title: presetData.panel_title,
        baseline_test_run_id: presetData.baseline_test_run_id,
        series_config: presetData.series_config,
        display_config: presetData.display_config,
        created_for_test_run_id: presetData.created_for_test_run_id,
        is_global: presetData.is_global
      };

      const newPreset = await ComparePresetsAPI.create(createRequest);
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
  }, [fetchPresets, showToast]);

  // Save the editor's comparison over a preset. Who sees it, and whether its baseline is locked, stay as they are.
  const updatePreset = useCallback(async (id: string): Promise<boolean> => {
    try {
      setPresetsSaving(true);
      const saved = await ComparePresetsAPI.update(id, {
        series_config: toSeriesConfig(view.series),
        display_config: view.displayConfig,
        series_search_text: view.searchText,
        // With no baseline chosen the stored one stays: it can still exist for another run.
        ...(view.baselineId ? { baseline_test_run_id: view.baselineId } : {}),
      });
      setPresets((prev) => prev.map((p) => (p.id === id ? { ...p, ...saved } : p)));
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
      await ComparePresetsAPI.delete(presetId);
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
