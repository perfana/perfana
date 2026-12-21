'use client';

import { useEffect, useState } from 'react';
import { authenticatedFetch } from '@/lib/api';

/** One bucket of a transaction's or request's response times over the run. Times are epoch ms. */
export interface ResponseTimePoint {
  time: number;
  avg: number | null;
  p90: number | null;
  max: number | null;
}

export interface ResponseTimeSeriesParams {
  testRunId: string;
  transactionName: string;
  /** The request under the transaction; null means the transaction as a whole. */
  samplerName: string | null;
}

export type ResponseTimeSeriesState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'done'; points: ResponseTimePoint[] }
  | { status: 'error' };

interface TimeSeriesPoint {
  time_bucket: string;
  avg_response_time: number | null;
  p90_response_time: number | null;
  max_response_time: number | null;
}

/**
 * The response-time series of one transaction, or of one request under it, over the whole run.
 * `params` null means there is nothing to load yet. The transaction endpoint wraps its buckets in
 * `transaction_data`; the request endpoint returns them bare.
 */
export function useResponseTimeSeries(params: ResponseTimeSeriesParams | null): ResponseTimeSeriesState {
  const [state, setState] = useState<ResponseTimeSeriesState>({ status: 'idle' });
  const key = params ? JSON.stringify(params) : null;

  useEffect(() => {
    if (!key) {
      setState({ status: 'idle' });
      return;
    }
    const { testRunId, transactionName, samplerName } = JSON.parse(key) as ResponseTimeSeriesParams;
    const base = `/test-runs/${testRunId}/transactions/${encodeURIComponent(transactionName)}`;
    const url = samplerName ? `${base}/samplers/${encodeURIComponent(samplerName)}/timeseries` : `${base}/timeseries`;
    const controller = new AbortController();
    setState({ status: 'loading' });

    authenticatedFetch(url, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Failed to load response times: ${response.status}`);
        const body: TimeSeriesPoint[] | { transaction_data: TimeSeriesPoint[] } = await response.json();
        const buckets = Array.isArray(body) ? body : body.transaction_data;
        const points = buckets
          .map((b) => ({
            time: Date.parse(b.time_bucket),
            avg: b.avg_response_time,
            p90: b.p90_response_time,
            max: b.max_response_time,
          }))
          .filter((p) => Number.isFinite(p.time));
        if (!controller.signal.aborted) setState({ status: 'done', points });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: 'error' });
      });

    return () => controller.abort();
  }, [key]);

  return state;
}
