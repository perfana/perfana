import { isIP } from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';
import { BlockedWebhookTargetError, createGuardedLookup, isBlockedAddress } from '../../modules/notifications/webhook-target-guard';
import { isHostAllowlisted, isMetadataHostname, normalizeHostname, parseAllowedHosts } from './url-validator';

/**
 * Outbound requests to a host an organization admin typed in: refused when it is, or resolves to, a
 * private or internal address, unless the operator listed it in INTEGRATION_ALLOWED_HOSTS. The
 * address is checked while connecting, so a name that resolves elsewhere between save and use is
 * still refused. Used by Jira and Confluence; the older integrations only have validateExternalUrl's literal check.
 */
const INTEGRATION_ALLOW_SETTING = 'INTEGRATION_ALLOWED_HOSTS';

// The resolved address is left out on purpose: it would turn a connection test into a DNS oracle.
const refusal = (host: string): string =>
  `${host} is a private or internal address. An administrator can allow it by adding it to ${INTEGRATION_ALLOW_SETTING}.`;

/** Why this URL is refused before any request, or null. Names are only checked when connecting. */
export function refusedIntegrationUrl(raw: string, allowed = parseAllowedHosts(process.env[INTEGRATION_ALLOW_SETTING])): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'not a valid URL';
  }
  if (!/^https?:$/.test(url.protocol)) return 'only http and https are allowed';
  if (url.username || url.password || url.search || url.hash) return 'leave credentials, ? and # out of the address';
  const host = normalizeHostname(url.hostname);
  if (isMetadataHostname(host)) return 'that host is blocked';
  if (isIP(host) && !isHostAllowlisted(host, allowed) && isBlockedAddress(host)) return refusal(host);
  return null;
}

/** The guard's refusal anywhere in a failed fetch's cause chain, as text for the user; else null. */
export function guardRefusal(err: unknown, url: string): string | null {
  for (let e: unknown = err, i = 0; e && typeof e === 'object' && i < 5; e = (e as { cause?: unknown }).cause, i++) {
    if (e instanceof BlockedWebhookTargetError) return refusal(new URL(url).hostname);
  }
  return null;
}

/** `fetch` whose connections go through the guard. Redirects are the caller's to refuse. */
export function guardedFetch(): typeof fetch {
  const allowed = parseAllowedHosts(process.env[INTEGRATION_ALLOW_SETTING]);
  // ponytail: one Agent per call set, closed by its idle timeout; pool it if this traffic ever matters.
  const dispatcher = new Agent({ connect: { lookup: createGuardedLookup(allowed, undefined, INTEGRATION_ALLOW_SETTING) as never } });
  return ((url: string, init?: RequestInit) => undiciFetch(url, { ...(init as object), dispatcher } as never)) as unknown as typeof fetch;
}
