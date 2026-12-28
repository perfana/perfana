import { env } from './env';

function getAuthHeaders(): Record<string, string> {
  if (typeof window === 'undefined') return {};

  // Try to get Keycloak token first if enabled
  if (env.USE_KEYCLOAK_AUTH) {
    try {
      // Lazy import to avoid SSR issues with keycloak-js browser globals
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const keycloakAuth = require('./keycloak-auth').default;
      const keycloakToken = keycloakAuth.getToken();
      if (keycloakToken) {
        return { 'Authorization': `Bearer ${keycloakToken}` };
      }
    } catch (error) {
      console.warn('Failed to get Keycloak token:', error);
    }
  }

  // Fallback to traditional token (sessionStorage only for security)
  const token = sessionStorage.getItem('perfana_access_token');

  return token ? { 'Authorization': `Bearer ${token}` } : {};
}

async function handleAuthError(response: Response): Promise<boolean> {
  if (response.status === 401) {
    // Handle Keycloak token refresh first if enabled
    if (env.USE_KEYCLOAK_AUTH && typeof window !== 'undefined') {
      try {
        const { default: keycloakAuth } = await import('./keycloak-auth');
        if (keycloakAuth.isAuthenticated()) {
          const refreshed = await keycloakAuth.updateToken(0); // Force refresh
          if (refreshed) {
            return true;
          } else {
            // Keycloak refresh failed, redirect to Keycloak login
            await keycloakAuth.login();
            return false;
          }
        }
      } catch (error) {
        console.warn('Keycloak token refresh failed:', error);
      }
    }

    // Traditional token refresh
    try {
      const refreshToken = typeof window !== 'undefined' ? sessionStorage.getItem('perfana_refresh_token') : null;
      if (refreshToken) {
        const refreshResponse = await fetch(`${env.API_URL}/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken }),
        });

        if (refreshResponse.ok) {
          const data = await refreshResponse.json();
          sessionStorage.setItem('perfana_access_token', data.session.access_token);
          sessionStorage.setItem('perfana_refresh_token', data.session.refresh_token);
          return true; // Token refreshed successfully
        }
      }
    } catch (error) {
      console.warn('Token refresh failed:', error);
    }

    // Refresh failed, clear tokens and redirect to signin
    sessionStorage.removeItem('perfana_access_token');
    sessionStorage.removeItem('perfana_refresh_token');

    if (typeof window !== 'undefined') {
      // Save the current path so we can return after login
      const returnTo = window.location.pathname + window.location.search;
      if (returnTo !== '/' && returnTo !== '/signin') {
        sessionStorage.setItem('perfana_return_to', returnTo);
      }
      window.location.href = '/signin';
    }
    return false;
  }
  return false;
}




// Export the utilities for use in other components
export { getAuthHeaders, handleAuthError };

// Utility function to make an authenticated fetch request with auto-retry on 401
export async function authenticatedFetch(url: string, options: RequestInit = {}): Promise<Response> {
  const fullUrl = url.startsWith('http') ? url : `${env.API_URL}/${url.replace(/^\//, '')}`;

  const requestOptions = {
    ...options,
    headers: {
      ...options.headers,
      ...getAuthHeaders(),
    },
  };

  let response = await fetch(fullUrl, requestOptions);

  // If 401, try to refresh token and retry once
  if (response.status === 401) {
    const refreshed = await handleAuthError(response);
    if (refreshed) {
      requestOptions.headers = {
        ...requestOptions.headers,
        ...getAuthHeaders(),
      };
      response = await fetch(fullUrl, requestOptions);
    }
  }

  return response;
}

// Dashboard API functions
export interface DashboardStatistics {
  totalTests: number;
  passedTests: number;
  failedTests: number;
  activeTests: number;
  sloComplianceRate: number;
  mostTestedSystem: { name: string; count: number } | null;
  timePeriod: string;
}

export interface SystemSummary {
  id: string;
  name: string;
  testRunCount: number;
  lastTestRun: string | null;
  passFailRatio: { passed: number; failed: number };
  description: string | null;
  /** The SUT cascade runs on a queue, so a system being deleted stays listed until it finishes. */
  deletionStatus: 'queued' | 'deleting' | 'failed' | null;
  environmentCount: number;
  runningCount: number;
  /** The latest run of every environment and workload; a finished run wins over a running one. */
  workloads: SystemWorkload[];
  /** Verdicts over all runs of a version, for the versions that `workloads[].runs` show. */
  versions: Record<string, { passed: number; failed: number }>;
  /** Failed runs of the last 30 days that this user has not opened. */
  unreviewedFailures: SystemAttention;
  unreadComments: SystemAttention;
}

export type SystemRunResult = 'passed' | 'failed' | 'invalid' | 'none' | 'running';

export interface SystemRunRef {
  testRunId: string;
  environment: string;
  workload: string;
}

export interface SystemRunSummary extends SystemRunRef {
  result: SystemRunResult;
  createdAt: string;
}

export interface SystemRunDetail extends SystemRunSummary {
  version: string | null;
  startTime: string | null;
  endTime: string | null;
  /** Seconds. */
  duration: number | null;
  plannedDuration: number | null;
  /** The SLO and anomaly detection verdicts; null when nothing judged the run. */
  slo: boolean | null;
  anomalyDetection: boolean | null;
  aborted: boolean;
  abortMessage: string | null;
  reasonsNotValid: string[];
  annotations: string[];
  tags: string[];
  ciBuildResultsUrl: string | null;
  /** Failed in the last 30 days and not opened by this user. */
  unreviewed: boolean;
  unreadComments: number;
}

export interface SystemWorkload extends SystemRunSummary {
  /** The last 8 runs, running ones included, newest first. */
  runs: SystemRunDetail[];
}

export interface SystemAttention {
  count: number;
  /** The newest run it concerns; null when the count is 0. */
  latest: SystemRunRef | null;
}

/**
 * Fetch dashboard statistics with optional time period filtering
 */
export async function fetchDashboardStatistics(
  timePeriod: '24h' | '7d' | '30d' | 'all' | 'custom' = '7d',
  from?: string,
  to?: string,
  organizationId?: string,
): Promise<DashboardStatistics> {
  let url = `test-runs/dashboard/statistics?timePeriod=${timePeriod}`;

  // Add custom date range parameters if provided
  if (timePeriod === 'custom' && from && to) {
    url += `&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
  }

  if (organizationId) {
    url += `&organizationId=${encodeURIComponent(organizationId)}`;
  }

  const response = await authenticatedFetch(url, { method: 'GET' });

  if (!response.ok) {
    throw new Error(`Failed to fetch dashboard statistics: ${response.statusText}`);
  }

  return response.json();
}

export interface AttentionRun extends SystemRunRef {
  id: string;
  systemName: string;
  createdAt: string;
  /** Verdicts; null when nothing judged the run. */
  slo: boolean | null;
  anomalyDetection: boolean | null;
}

export interface AttentionComment extends SystemRunRef {
  id: string;
  systemName: string;
  card: string;
  /** The first 300 characters. */
  body: string;
  authorName: string;
  authorKind: 'user' | 'agent';
  createdAt: string;
  mentionsMe: boolean;
}

/** What the user has not looked at. The counts cover everything, the lists the newest 50. */
export interface AttentionSummary {
  unreviewedFailures: { count: number; runs: AttentionRun[] };
  unreadComments: { count: number; mentions: number; comments: AttentionComment[] };
}

/**
 * Fetch the failed runs the user has not opened and the comments they have not read
 */
export async function fetchAttention(organizationId?: string): Promise<AttentionSummary> {
  const query = organizationId ? `?organizationId=${encodeURIComponent(organizationId)}` : '';
  const response = await authenticatedFetch(`test-runs/dashboard/attention${query}`, { method: 'GET' });

  if (!response.ok) {
    throw new Error(`Failed to fetch what needs attention: ${response.statusText}`);
  }

  return response.json();
}

/** Take failed runs and comments off the user's own list of what needs attention. */
export async function markReviewed(items: { testRunIds?: string[]; commentIds?: string[] }, organizationId?: string): Promise<void> {
  const query = organizationId ? `?organizationId=${encodeURIComponent(organizationId)}` : '';
  const response = await authenticatedFetch(`test-runs/dashboard/attention/reviewed${query}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(items),
  });
  if (!response.ok) {
    throw new Error(`Failed to mark as reviewed: ${response.statusText}`);
  }
}

/** Over a run's analysis window and all its transactions. */
export interface ReleaseFigures {
  /** Milliseconds. */
  p95: number;
  /** Transactions per second. */
  throughput: number | null;
  /** Percent. */
  errorRate: number;
}

/** The last run of a system's newest version in one environment and workload. */
export interface ReleaseWorkload extends SystemRunRef {
  startTime: string;
  result: SystemRunResult;
  slo: boolean | null;
  /** Metrics that regressed in this run; null when there was nothing to compare it with. */
  regressions: number | null;
  /** Regressions of earlier runs that this run still shows. */
  openRegressions: number | null;
  figures: ReleaseFigures | null;
  /** The last run before it of another version. */
  previous: { testRunId: string; version: string; figures: ReleaseFigures | null } | null;
}

export interface Release {
  systemId: string;
  systemName: string;
  version: string;
  workloads: ReleaseWorkload[];
  /** Workloads that ran recently, but not with this version. */
  untested: Array<{ environment: string; workload: string }>;
}

export interface SystemWeeks {
  id: string;
  name: string;
  /** `runs` also counts valid, finished runs without a verdict. */
  weeks: Array<{ passed: number; failed: number; runs: number }>;
}

export interface ReportingSummary {
  /** Mondays as `YYYY-MM-DD`, oldest first; `systems[].weeks` follows them. */
  weeks: string[];
  systems: SystemWeeks[];
  releases: Release[];
}

/**
 * Fetch pass rates per week and the newest version of every system
 */
export async function fetchReportingSummary(organizationId?: string): Promise<ReportingSummary> {
  const query = organizationId ? `?organizationId=${encodeURIComponent(organizationId)}` : '';
  const response = await authenticatedFetch(`test-runs/dashboard/reporting${query}`, { method: 'GET' });

  if (!response.ok) {
    throw new Error(`Failed to fetch the reporting summary: ${response.statusText}`);
  }

  return response.json();
}

/**
 * Fetch the systems under test with a summary of their runs
 */
export async function fetchDashboardSystemsSummary(organizationId?: string): Promise<SystemSummary[]> {
  let url = 'test-runs/dashboard/systems-summary';
  if (organizationId) {
    url += `?organizationId=${encodeURIComponent(organizationId)}`;
  }

  const response = await authenticatedFetch(url, { method: 'GET' });

  if (!response.ok) {
    throw new Error(`Failed to fetch systems summary: ${response.statusText}`);
  }

  return response.json();
}