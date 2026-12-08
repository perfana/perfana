import { authenticatedFetch } from './api';

export interface ApiKey {
  id: string;
  description: string;
  valid_until: string;
  created_at: string;
  last_used?: string;
}

/**
 * The list and single-key reads return the API's camelCase entity
 * (`validUntil`, `createdAt`, `lastUsed`); the create response and this
 * client use snake_case. Map once here so every consumer reads one shape.
 */
export function toApiKey(raw: Partial<ApiKey> & { validUntil?: string; createdAt?: string; lastUsed?: string }): ApiKey {
  return {
    ...raw,
    valid_until: raw.valid_until ?? raw.validUntil,
    created_at: raw.created_at ?? raw.createdAt,
    last_used: raw.last_used ?? raw.lastUsed,
  } as ApiKey;
}

export interface CreateApiKeyRequest {
  description: string;
  ttl: string;
  organizationId?: string; // Organization to create the API key for
  /** Role identifiers; `comments:write` is the opt-in scope for an AI agent (MCP) to write comments. */
  roles?: string[];
}

export interface CreateApiKeyResponse {
  apiKey: ApiKey;
  token: string;
}

export class ApiKeyRequestError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiKeyRequestError';
    this.status = status;
  }
}

export async function fetchApiKeys(organizationId?: string): Promise<ApiKey[]> {
  const url = organizationId
    ? `/api-keys?organizationId=${encodeURIComponent(organizationId)}`
    : `/api-keys`;
  const response = await authenticatedFetch(url, {
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error('Failed to fetch API keys');
  }

  const keys: Parameters<typeof toApiKey>[0][] = await response.json();
  return keys.map(toApiKey);
}

export async function createApiKey(data: CreateApiKeyRequest): Promise<CreateApiKeyResponse> {
  const response = await authenticatedFetch(`/api-keys`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(data),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new ApiKeyRequestError(
      error.message || 'Failed to create API key',
      response.status,
    );
  }

  const body: { apiKey: Parameters<typeof toApiKey>[0]; token: string } = await response.json();
  return { ...body, apiKey: toApiKey(body.apiKey) };
}

export async function deleteApiKey(id: string): Promise<void> {
  const response = await authenticatedFetch(`/api-keys/${id}`, {
    method: 'DELETE',
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Failed to delete API key');
  }
}

export async function validateApiKey(token: string): Promise<boolean> {
  const response = await authenticatedFetch(`/api-keys/validate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ token }),
  });

  if (!response.ok) {
    return false;
  }

  const result = await response.json();
  return result.valid;
}