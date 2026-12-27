import { authenticatedFetch } from './api';

export enum PresetType {
  GENERIC = 'generic',
  SPECIFIC = 'specific'
}

export interface TrendsSeriesConfig {
  dashboardId: string;
  dashboardLabel: string;
  panelId: number;
  panelTitle: string;
  metricName: string;
  source: 'grafana' | 'dynatrace' | 'performance-metrics' | 'splunk' | 'loki' | 'elasticsearch';
  yAxisFormat?: string;
  metricsSourceId?: string;
  /** True when the series is the run-wide "All aggregated" pseudo-metric. */
  isAggregated?: boolean;
  /** Colour slot the series held. Absent on presets saved before the chart standard. */
  colorSlot?: number;
  /** Whether the series was hidden from the chart when the preset was saved. */
  hidden?: boolean;
  /** `bars` when the trend is drawn as bars, on every series. */
  chartType?: 'bars';
}

/**
 * The Trends card's time range as a preset stores it (migration 1860). A relative range is a
 * unit and a count; a custom one is the two dates. The report reads the same fields.
 */
export interface StoredTimeRange {
  time_range_unit: 'days' | 'months' | 'custom';
  time_range_value: number | null;
  time_range_from: string | null;
  time_range_to: string | null;
}

export interface TrendsPreset {
  id: string;
  name: string;
  description?: string;
  preset_type: PresetType;
  application_dashboard_id?: string;
  panel_id?: number;
  panel_title?: string;
  evaluate_type?: string;
  source?: string;
  created_for_test_run_id: string;
  dashboard_label?: string;
  series_config?: TrendsSeriesConfig[];
  /** Null or absent on a preset saved before ranges were stored. */
  time_range_unit?: StoredTimeRange['time_range_unit'] | null;
  time_range_value?: number | null;
  time_range_from?: string | null;
  time_range_to?: string | null;
  created_by?: string;
  is_global: boolean;
  /** 'agent' when Ask Perfana saved it; the list marks it AI. */
  author_kind?: 'user' | 'agent';
  created_at: string;
  updated_at: string;
}

export interface CreateTrendsPresetRequest extends Partial<StoredTimeRange> {
  name: string;
  description?: string;
  preset_type: PresetType;
  application_dashboard_id?: string;
  panel_id?: number;
  panel_title?: string;
  evaluate_type?: string;
  source?: string;
  dashboard_label?: string;
  series_config?: TrendsSeriesConfig[];
  created_for_test_run_id: string;
  is_global: boolean;
}

export const TrendsPresetsAPI = {
  async getAll(testRunId: string): Promise<TrendsPreset[]> {
    const response = await authenticatedFetch(`/trends-presets?testRunId=${testRunId}`);
    if (!response.ok) {
      const errorText = await response.text();
      console.error('Failed to fetch trends presets:', response.status, errorText);
      throw new Error(`Failed to fetch trends presets: ${response.status} ${errorText}`);
    }
    return response.json();
  },

  async create(data: CreateTrendsPresetRequest): Promise<TrendsPreset> {
    const response = await authenticatedFetch('/trends-presets', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(data),
    });
    if (!response.ok) {
      throw new Error('Failed to create trends preset');
    }
    return response.json();
  },

  /** Changes what the preset draws. Only its owner or an admin may. */
  async update(id: string, data: Pick<CreateTrendsPresetRequest, 'series_config' | 'evaluate_type'>): Promise<TrendsPreset> {
    const response = await authenticatedFetch(`/trends-presets/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!response.ok) {
      throw new Error(`Failed to update trends preset: ${response.status}`);
    }
    return response.json();
  },

  async delete(id: string): Promise<void> {
    const response = await authenticatedFetch(`/trends-presets/${id}`, {
      method: 'DELETE',
    });
    if (!response.ok) {
      throw new Error('Failed to delete trends preset');
    }
  }
};