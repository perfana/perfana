import axios, { isAxiosError } from 'axios';
import {
  PanelDocument,
  PanelMetricsDocument,
  Logger,
  ConsoleLogger
} from './types';
import { batchPanelQueries, processBatchedResponses, type RequestBatch, type TimeRangeOverride } from './batching';
import { transformGrafanaResponseToMetrics } from './formatter';
import { requireGrafanaAuthHeader } from './auth';
import { validateUrl, sanitizeUrl, type UrlValidationOptions } from '../../security/url-validator';

/**
 * Grafana API Client
 *
 * Implements the complex Grafana API integration patterns from Python:
 * - /Users/daniel/workspace/perfana-ds/src/perfana_ds/pipelines/metrics/query_panels.py
 * - Specification: METRICS_PIPELINE.md (Lines 199-320)
 *
 * Key features:
 * 1. Request batching with configurable batch size (default: 20)
 * 2. Concurrent HTTP processing (default: 30 connections)
 * 3. Comprehensive error handling hierarchy
 * 4. Automatic retries with exponential backoff
 * 5. Response data transformation to time-series format
 *
 * Uses axios so internal hosts behind a corporate proxy are honored via the
 * environment's HTTP(S)_PROXY/NO_PROXY (matching the API's Dynatrace client).
 */
export interface GrafanaConfig {
  url: string;
  /**
   * Service-account token. Optional since v0.2.97.68: an instance may authenticate
   * with `username`/`password` instead. One of the two must be present — the
   * request builders go through requireGrafanaAuthHeader, which throws otherwise.
   */
  apiKey?: string;
  /** Basic-auth user, used only when `apiKey` is absent. */
  username?: string;
  /** Basic-auth password, used only when `apiKey` is absent. */
  password?: string;
  orgId?: string;
  timeout?: number;
  concurrency?: number;
  batchSize?: number;
  /**
   * SSRF validation options for the Grafana URL.
   * By default, SSRF protection is enabled and blocks localhost, private IPs,
   * cloud metadata endpoints, and Kubernetes internal addresses.
   */
  ssrfOptions?: UrlValidationOptions;
  /**
   * Skip SSRF validation entirely (NOT RECOMMENDED for production).
   * Only use this for trusted internal deployments where the Grafana URL
   * is known to be on a private network and SSRF is not a concern.
   */
  skipSsrfValidation?: boolean;
  /**
   * Explicit axios proxy config (host/port/protocol + optional basic auth).
   * When set, outbound requests tunnel through that proxy. When absent, axios
   * reads HTTP(S)_PROXY/NO_PROXY from the environment and honors NO_PROXY on its
   * own, so internal hosts bypass the corporate proxy. Mirrors the API's
   * DynatraceService proxy handling. See resolveGrafanaAxiosProxy in the worker.
   */
  proxy?: GrafanaProxyConfig;
}

/** axios `proxy` config shape (matches build-proxy-agent's axiosProxy). */
export interface GrafanaProxyConfig {
  host: string;
  port: number;
  protocol: string;
  auth?: { username: string; password: string };
}

/** axios request options spread into every call: `{ proxy }` or `{}` (env NO_PROXY path). */
type GrafanaProxyOpts = { proxy: GrafanaProxyConfig } | Record<string, never>;

/** Narrow error shape for logging (axios errors expose `code`; HTTP status lives on `response.status`). */
interface HttpClientError extends Error {
  code?: string;
}

export class GrafanaClient {
  private proxyOpts: GrafanaProxyOpts;
  private grafanaConfig: GrafanaConfig;
  private logger: Logger;
  /**
   * URL origin (scheme + host + port) derived from grafanaConfig.url.
   * Using the origin keeps requests targeting the host root and ignores any
   * path prefix in the supplied URL (endpoints are appended per request).
   */
  private originUrl: string;

  constructor(grafanaConfig: GrafanaConfig, logger?: Logger) {
    this.grafanaConfig = grafanaConfig;
    this.logger = logger || new ConsoleLogger('grafana-client');

    // Validate Grafana URL for SSRF protection
    this.validateGrafanaUrl();

    // Compute origin once; reused by all axios calls below.
    this.originUrl = new URL(grafanaConfig.url).origin;

    // Explicit `{ proxy }` when configured, else `{}` so axios reads env
    // HTTP(S)_PROXY and honors NO_PROXY on its own (internal hosts bypass).
    this.proxyOpts = grafanaConfig.proxy ? { proxy: grafanaConfig.proxy } : {};
  }

  /**
   * Authorization header for every request: `Bearer <token>` when an API key is
   * configured, else `Basic <base64>` from username/password. Built per request
   * rather than in the constructor so a credential-less config fails at the call
   * that needs it, with the instance url in the message, instead of at wiring time.
   *
   * The url goes through sanitizeUrl because it is the message's label and the message
   * is logged: an operator with no basic-auth support may well have put credentials in
   * the url's own userinfo component, which validateUrl neither rejects nor strips.
   * This throw fires only for a row with no credentials configured,
   * which is exactly that population.
   */
  private authHeader(): string {
    return requireGrafanaAuthHeader(this.grafanaConfig, sanitizeUrl(this.grafanaConfig.url) ?? '(invalid url)');
  }

  /** Per-request timeout (ms); axios connect+response bound. */
  private get requestTimeout(): number {
    return this.grafanaConfig.timeout || 30000;
  }

  /**
   * Validates the Grafana URL for SSRF safety.
   *
   * This prevents Server-Side Request Forgery attacks by blocking:
   * - Localhost and loopback addresses (127.x.x.x, ::1)
   * - Private IP ranges (10.x, 192.168.x, 172.16-31.x)
   * - Link-local addresses (169.254.x.x)
   * - Cloud metadata endpoints (169.254.169.254, metadata.google.internal)
   * - Kubernetes service discovery (.svc, .cluster.local)
   * - Non-HTTP protocols
   *
   * @throws Error if the URL is invalid or unsafe for SSRF
   */
  private validateGrafanaUrl(): void {
    // Allow skipping SSRF validation for trusted internal deployments
    if (this.grafanaConfig.skipSsrfValidation) {
      this.logger.warn(
        '⚠️ SSRF validation is disabled for Grafana URL. ' +
        'This should only be used in trusted internal deployments.'
      );
      return;
    }

    const url = this.grafanaConfig.url;

    // Validate the URL using the SSRF-safe validator
    const validationResult = validateUrl(url, this.grafanaConfig.ssrfOptions);

    if (!validationResult.isValid) {
      const errorMessage = `Invalid Grafana URL: ${validationResult.error}`;
      this.logger.error(`🚫 SSRF Protection: ${errorMessage}`);
      throw new Error(errorMessage);
    }

    this.logger.debug(`✅ Grafana URL validated: ${validationResult.url?.origin}`);
  }

  /**
   * Query panel data from Grafana with batched requests
   * Main entry point that replicates Python's _query_grafana_panel_data function
   *
   * @param panels - Panel documents to query
   * @param testRun - Optional test run metadata for response transformation
   * @param timeRangeOverride - Optional time range override for incremental collection
   */
  async queryPanelData(
    panels: PanelDocument[],
    testRun?: unknown,
    timeRangeOverride?: TimeRangeOverride
  ): Promise<PanelMetricsDocument[]> {
    const startTime = Date.now();

    if (panels.length === 0) {
      this.logger.info('📊 No panels to query');
      return [];
    }

    const timeRangeInfo = timeRangeOverride
      ? ` (time range: ${timeRangeOverride.from.toISOString()} to ${timeRangeOverride.to.toISOString()})`
      : '';
    this.logger.info(`🔍 Starting Grafana query for ${panels.length} panels${timeRangeInfo}`);

    try {
      // Create request batches using same algorithm as Python
      // Pass time range override for incremental collection
      const batchSize = this.grafanaConfig.batchSize || 20;
      const requestBatches = batchPanelQueries(panels, batchSize, timeRangeOverride);

      if (requestBatches.length === 0) {
        this.logger.info('📊 No valid requests to process');
        return [];
      }

      this.logger.info(`📦 Created ${requestBatches.length} request batches`);

      // Execute all batches concurrently with controlled concurrency
      const responses = await this.executeBatchedRequests(requestBatches);

      // Process responses and transform to metrics documents
      const processedResults = processBatchedResponses(requestBatches, responses);

      // Transform to final metrics format
      const metricsDocuments = await transformGrafanaResponseToMetrics(processedResults, testRun);

      const duration = Date.now() - startTime;
      const totalDataPoints = metricsDocuments.reduce((sum, doc) => sum + doc.data.length, 0);

      this.logger.info(`✅ Grafana query completed: ${metricsDocuments.length} documents, ${totalDataPoints} data points in ${duration}ms`);

      return metricsDocuments;

    } catch (error) {
      const duration = Date.now() - startTime;
      this.logger.error(`❌ Grafana query failed after ${duration}ms:`, error);

      // Return error documents for all panels
      return panels.map(panel => this.createErrorDocument(panel, error as Error));
    }
  }

  /**
   * Execute batched requests with controlled concurrency
   * Implements the concurrent execution pattern from Python
   */
  private async executeBatchedRequests(requestBatches: RequestBatch[]): Promise<unknown[]> {
    const concurrencyLimit = this.grafanaConfig.concurrency || 30;

    this.logger.info(`🚀 Executing ${requestBatches.length} batches with concurrency limit ${concurrencyLimit}`);

    // Execute requests in chunks to control concurrency
    const responses: unknown[] = [];

    for (let i = 0; i < requestBatches.length; i += concurrencyLimit) {
      const chunk = requestBatches.slice(i, i + concurrencyLimit);

      const chunkPromises = chunk.map((requestBatch, index) =>
        this.executeRequestWithRetry(requestBatch, i + index)
      );

      const chunkResponses = await Promise.allSettled(chunkPromises);

      // Process settled promises and extract results
      for (let j = 0; j < chunkResponses.length; j++) {
        const result = chunkResponses[j];
        const batchIndex = i + j;

        if (result.status === 'fulfilled') {
          responses.push(result.value);
        } else {
          const reason = result.reason instanceof Error ? result.reason.message : String(result.reason);
          this.logger.error(`❌ Batch ${batchIndex} request failed: ${reason}`);
          responses.push({
            error: result.reason,
            status: 0
          });
        }
      }

      // Log progress for large batches
      if (requestBatches.length > concurrencyLimit) {
        const processed = Math.min(i + concurrencyLimit, requestBatches.length);
        this.logger.debug(`📊 Progress: ${processed}/${requestBatches.length} batches`);
      }
    }

    this.logRejectedBatches(responses);
    return responses;
  }

  /**
   * One ERROR line per query run when Grafana refused batches outright, naming the
   * instance and the credential sent. The per-panel errors that follow say the same thing
   * per panel at WARN; this is the line to grep for when a run collected nothing.
   */
  private logRejectedBatches(responses: unknown[]): void {
    const counts = new Map<number, number>();
    for (const r of responses) {
      const status = (r as { status?: number } | null)?.status;
      if (typeof status === 'number' && status >= 400) counts.set(status, (counts.get(status) ?? 0) + 1);
    }
    if (counts.size === 0) return;
    const summary = Array.from(counts, ([status, n]) => `HTTP ${status} x${n}`).join(', ');
    const usesKey = !!this.grafanaConfig.apiKey?.trim();
    const hint = !counts.has(401)
      ? ''
      : usesKey
        ? ' — Grafana rejected the stored API key (sent as Bearer; a stored API key is used instead of username/password)'
        : ' — Grafana rejected the username/password (sent as Basic)';
    this.logger.error(
      `❌ Grafana ${sanitizeUrl(this.grafanaConfig.url) ?? '(invalid url)'} refused ${summary} of ${responses.length} batch(es)${hint}`,
    );
  }

  /**
   * Execute single request with retry logic
   * Implements the retry pattern from Python (3 attempts with exponential backoff)
   */
  private async executeRequestWithRetry(requestBatch: RequestBatch, batchIndex: number): Promise<{ batch: RequestBatch; response?: unknown; error?: Error | null; status: number }> {
    const maxRetries = 3;
    let lastError: Error | null = null;

    // Built once, before the loop: a config with no credentials is not something a
    // retry can fix, and inside the loop it would cost 1s+2s+4s of backoff per batch
    // before surfacing. executeBatchedRequests awaits these with Promise.allSettled,
    // so throwing here fails this batch alone.
    const authorization = this.authHeader();

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        this.logger.debug('🔍 Grafana request:', {
          method: 'POST',
          path: requestBatch.request.endpoint,
        });

        // validateStatus: () => true — surface 4xx/5xx as a status (like undici's
        // request did) so processBatchedResponses classifies them; only network
        // errors/timeouts throw and get retried below.
        const response = await axios.post(
          `${this.originUrl}${requestBatch.request.endpoint}`,
          requestBatch.request.request_body,
          {
            headers: {
              'Authorization': authorization,
              'Content-Type': 'application/json',
              'Accept': 'application/json',
            },
            timeout: this.requestTimeout,
            validateStatus: () => true,
            ...this.proxyOpts,
          }
        );

        return {
          batch: requestBatch,
          response: response.data,
          status: response.status
        };

      } catch (error) {
        lastError = error as Error;
        const httpError = error as HttpClientError;

        // Log detailed error information
        const errorDetails = {
          message: httpError.message,
          code: httpError.code,
          statusCode: isAxiosError(error) ? error.response?.status : undefined,
          requestPath: requestBatch.request.endpoint,
          requestMethod: 'POST',
          timeout: this.grafanaConfig.timeout,
          isTimeout: httpError.code === 'ECONNABORTED' || httpError.code === 'ETIMEDOUT',
          isNetworkError: httpError.code === 'ENOTFOUND' || httpError.code === 'ECONNREFUSED',
        };

        if (attempt < maxRetries) {
          // Exponential backoff: 1s, 2s, 4s
          const delay = Math.pow(2, attempt - 1) * 1000;
          this.logger.warn(`⚠️ Batch ${batchIndex} attempt ${attempt} failed, retrying in ${delay}ms:\n${JSON.stringify(errorDetails, null, 2)}`);

          await new Promise(resolve => setTimeout(resolve, delay));
        } else {
          this.logger.error(`❌ Batch ${batchIndex} failed after ${maxRetries} attempts:\n${JSON.stringify(errorDetails, null, 2)}`);
        }
      }
    }

    return {
      batch: requestBatch,
      error: lastError,
      status: 0
    };
  }

  /**
   * Fetch datasource by UID from Grafana API
   * Returns the datasource with numeric ID that matches Python expectation
   */
  async getDatasourceByUid(uid: string): Promise<{ id: number; uid: string; name: string; type: string } | null> {
    try {
      const response = await axios.get(`${this.originUrl}/api/datasources/uid/${encodeURIComponent(uid)}`, {
        headers: {
          'Authorization': this.authHeader(),
          'Accept': 'application/json',
        },
        timeout: this.requestTimeout,
        validateStatus: () => true,
        ...this.proxyOpts,
      });

      if (response.status === 200) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const data = response.data as any;
        return {
          id: data.id,
          uid: data.uid,
          name: data.name,
          type: data.type
        };
      }

      this.logger.warn(
        `Failed to fetch datasource ${uid}: status ${response.status}` +
          (response.status === 401 ? ' (Grafana rejected the credentials)' : ''),
      );
      return null;
    } catch (error) {
      // Narrow fields only, never the error object: util.inspect of an AxiosError prints
      // its own `config` (and `request._header`), which carries the Authorization header
      // verbatim -- a Basic credential is the password in base64. executeRequestWithRetry
      // already logs this shape; the worker's pino has no `redact` config to catch it.
      const httpError = error as HttpClientError;
      const status = isAxiosError(error) ? error.response?.status : undefined;
      // Interpolated, not passed as a second argument: the worker injects a pino logger,
      // whose (string, object) form drops the object entirely, so a second-argument
      // diagnostic is invisible exactly where it is needed. Narrow fields only, never the
      // error object -- util.inspect of an AxiosError prints its `config` and
      // `request._header`, which carry the Authorization header verbatim.
      this.logger.error(
        `Error fetching datasource ${uid}: ${httpError.message} (code=${httpError.code ?? 'none'} status=${status ?? 'none'})`,
      );
      return null;
    }
  }

  /**
   * Create error document for failed panels
   * Matches Python's error document structure
   */
  private createErrorDocument(panel: PanelDocument, error: Error): PanelMetricsDocument {
    return {
      test_run_id: panel.test_run_id,
      application_dashboard_id: panel.application_dashboard_id,
      metrics_source_id: panel.metrics_source_id,
      dashboard_uid: panel.dashboard_uid,
      panel_id: panel.panel_id,
      panel_title: panel.panel_title,
      dashboard_label: panel.dashboard_label,
      benchmark_ids: (panel.benchmark_ids as string[]) || null,
      errors: [{
        target_index: 0,
        message: `Internal client error when making request to Grafana: ${error.message}`,
        type: error.constructor.name,
        status_code: undefined
      }],
      data: [],
      updated_at: new Date()
    };
  }
}
