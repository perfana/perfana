import { describeFetchError } from '@perfana/shared/services/splunk/client';
import type { ConfluenceDeployment } from '@perfana/shared/entities';
import { guardRefusal } from '../../common/security/guarded-fetch';

/**
 * The handful of Confluence REST calls publishing needs.
 *
 * Pages: Cloud uses REST v2 (`/wiki/api/v2/pages`), because Atlassian has been retiring the v1
 * content endpoints there; Data Center / Server only has v1 (`/rest/api/content`). Attachments are
 * v1 on both, since v2 has no upload. Cloud creates or replaces by filename with one
 * `PUT .../child/attachment`; Data Center has no such PUT (it answers 405), so there a new file is
 * POSTed and an existing one replaced through `.../child/attachment/{id}/data`. Either way a
 * republish is idempotent.
 */

export interface ConfluenceConnection {
  baseUrl: string;
  deployment: ConfluenceDeployment;
  username?: string | null;
  apiToken: string;
}

export interface ConfluenceRequestOptions {
  /** undici dispatcher from the org's proxy resolver, when the config has use_proxy. */
  dispatcher?: unknown;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export class ConfluenceError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'ConfluenceError';
  }
}

export interface PublishedPage {
  id: string;
  url: string;
}

export interface PageAttachment {
  filename: string;
  data: Buffer;
  contentType: string;
}

// Each upload is one multipart request; keep any one of them well under a proxy's body limit.
const ATTACHMENTS_PER_REQUEST = 10;

/** Cloud's REST root sits under /wiki; Data Center's base URL already includes any context path. */
const apiRoot = (c: ConfluenceConnection): string => (c.deployment === 'cloud' ? `${c.baseUrl}/wiki` : c.baseUrl);

function authorization(c: ConfluenceConnection): string {
  if (c.deployment === 'cloud') {
    if (!c.username) throw new ConfluenceError('Confluence Cloud needs the Atlassian account email with the API token');
    return `Basic ${Buffer.from(`${c.username}:${c.apiToken}`).toString('base64')}`;
  }
  return `Bearer ${c.apiToken}`;
}

/** Pulls the human-readable reason out of the three error shapes Confluence answers with. */
function extractMessage(body: string): string | undefined {
  try {
    const json = JSON.parse(body) as {
      message?: string;
      errors?: Array<{ title?: string; detail?: string }>;
      data?: { errors?: Array<{ message?: { translation?: string; key?: string } | string }> };
    };
    const v2 = json.errors?.[0];
    if (v2) return v2.detail || v2.title;
    const dcDetail = json.data?.errors?.[0]?.message;
    if (dcDetail) return typeof dcDetail === 'string' ? dcDetail : dcDetail.translation ?? dcDetail.key;
    return json.message;
  } catch {
    return undefined;
  }
}

async function call<T>(c: ConfluenceConnection, path: string, init: RequestInit, opts: ConfluenceRequestOptions): Promise<T> {
  const doFetch = opts.fetchImpl ?? fetch;
  const auth = authorization(c);
  let res: Response;
  try {
    res = await doFetch(`${apiRoot(c)}${path}`, {
      ...init,
      headers: { Authorization: auth, Accept: 'application/json', ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
      // Never follow a redirect: the token must only ever reach the configured host.
      redirect: 'error',
      ...(opts.dispatcher ? { dispatcher: opts.dispatcher } : {}),
    } as RequestInit);
  } catch (err) {
    throw new ConfluenceError(guardRefusal(err, c.baseUrl) ?? `Could not reach Confluence at ${new URL(c.baseUrl).host}: ${describeFetchError(err)}`);
  }
  const text = await res.text();
  if (!res.ok) {
    const reason = extractMessage(text);
    if (res.status === 401) throw new ConfluenceError('Confluence rejected the credentials (401)', 401);
    if (res.status === 403) throw new ConfluenceError(`The Confluence account lacks permission for this (403)${reason ? `: ${reason}` : ''}`, 403);
    // Name the call: a bare status says nothing about which of the publish steps was refused.
    throw new ConfluenceError(reason ?? `Confluence answered HTTP ${res.status} to ${init.method ?? 'GET'} ${path.split('?')[0]}`, res.status);
  }
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    // An SSO login page or a proxy's error page answers 200 with HTML.
    throw new ConfluenceError(`Confluence answered with something other than JSON — is ${c.baseUrl} the Confluence base URL?`);
  }
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

interface Links {
  _links?: { base?: string; webui?: string };
}

/**
 * The page's browser URL. It is stored and later rendered as a link, so it is built on the
 * configured host and never on `_links.base`, and anything that resolves to another scheme or host
 * (a `javascript:` webui, a `//evil` path) falls back to the id URL.
 */
function pageUrl(c: ConfluenceConnection, page: Links, fallbackId: string): string {
  const fallback = `${apiRoot(c)}/pages/viewpage.action?pageId=${encodeURIComponent(fallbackId)}`;
  const webui = page._links?.webui;
  if (!webui || !webui.startsWith('/') || webui.startsWith('//')) return fallback;
  try {
    const candidate = new URL(`${apiRoot(c)}${webui}`);
    const expected = new URL(c.baseUrl);
    return /^https?:$/.test(candidate.protocol) && candidate.host === expected.host ? candidate.toString() : fallback;
  } catch {
    return fallback;
  }
}

/** Resolves the space and returns its display name; doubles as the connection test. */
export async function confluenceSpace(c: ConfluenceConnection, spaceKey: string, opts: ConfluenceRequestOptions = {}): Promise<{ id: string; name: string; homepageId?: string }> {
  if (c.deployment === 'cloud') {
    const res = await call<{ results: Array<{ id: string; name: string; homepageId?: string | number | null }> }>(c, `/api/v2/spaces?keys=${encodeURIComponent(spaceKey)}`, { method: 'GET' }, opts);
    const space = res.results?.[0];
    if (!space) throw new ConfluenceError(`Space "${spaceKey}" was not found, or this account cannot see it`, 404);
    return { id: String(space.id), name: space.name, ...(space.homepageId ? { homepageId: String(space.homepageId) } : {}) };
  }
  const space = await call<{ id: number; name: string }>(c, `/rest/api/space/${encodeURIComponent(spaceKey)}`, { method: 'GET' }, opts);
  return { id: String(space.id), name: space.name };
}

/** Text the publish banner starts with; a page whose body lacks it was not published by Perfana. */
export const PERFANA_PAGE_MARKER = 'Published from Perfana';

/**
 * The current version of a page, or null when it no longer exists (deleted, or moved out of reach)
 * or sits outside the configured space. The space check matters because a page id is only unique
 * within one Confluence: after a connection is pointed at another host or space, the stored id can
 * name an unrelated page there, and updating it would overwrite someone else's page. With
 * `perfanaOnly`, a page whose body does not carry the publish banner is null too.
 */
async function currentVersion(c: ConfluenceConnection, pageId: string, spaceKey: string, opts: ConfluenceRequestOptions, perfanaOnly = false): Promise<number | null> {
  const id = encodeURIComponent(pageId);
  const path = c.deployment === 'cloud'
    ? `/api/v2/pages/${id}${perfanaOnly ? '?body-format=storage' : ''}`
    : `/rest/api/content/${id}?expand=version,space${perfanaOnly ? ',body.storage' : ''}`;
  try {
    const page = await call<{ version?: { number?: number }; spaceId?: string | number; space?: { key?: string }; body?: { storage?: { value?: string } } }>(c, path, { method: 'GET' }, opts);
    const inSpace = c.deployment === 'cloud'
      ? page.spaceId !== undefined && String(page.spaceId) === (await confluenceSpace(c, spaceKey, opts)).id
      : page.space?.key?.toUpperCase() === spaceKey.toUpperCase();
    if (perfanaOnly && !page.body?.storage?.value?.includes(PERFANA_PAGE_MARKER)) return null;
    return inSpace ? page.version?.number ?? null : null;
  } catch (err) {
    if (err instanceof ConfluenceError && err.status === 404) return null;
    throw err;
  }
}

export interface UpsertPageInput {
  spaceKey: string;
  parentPageId?: string | null;
  /**
   * Resolves the parent instead of `parentPageId`, called only when a page is created: a republish
   * that updates its page in place never walks (or creates) a page path it would not use.
   */
  resolveParentPageId?: () => Promise<string | null>;
  /** The page this report was published to before; updated in place when it still exists. */
  existingPageId?: string | null;
  title: string;
  storage: string;
}

export async function upsertPage(c: ConfluenceConnection, input: UpsertPageInput, opts: ConfluenceRequestOptions = {}): Promise<PublishedPage> {
  const version = input.existingPageId ? await currentVersion(c, input.existingPageId, input.spaceKey, opts) : null;

  if (input.existingPageId && version !== null) return updatePage(c, input.existingPageId, version, input.title, input.storage, opts);

  const parentPageId = input.resolveParentPageId ? await input.resolveParentPageId() : input.parentPageId;
  // Titles are unique per space on Data Center (and many Cloud spaces), so creating a page whose
  // title is taken fails. A page of this title under the same parent that Perfana published (its
  // body carries the banner) is this report's page, whose link was lost or which went out through
  // another connection: update it. Any other page, wherever it sits, is never overwritten.
  const sibling = (await pagesTitled(c, input.spaceKey, input.title, opts)).find((p) => p.under(parentPageId || null));
  const siblingVersion = sibling ? await currentVersion(c, sibling.id, input.spaceKey, opts, true) : null;
  if (sibling && siblingVersion !== null) return updatePage(c, sibling.id, siblingVersion, input.title, input.storage, opts);
  return createPage(c, input.spaceKey, parentPageId, input.title, input.storage, opts);
}

async function updatePage(c: ConfluenceConnection, id: string, version: number, title: string, storage: string, opts: ConfluenceRequestOptions): Promise<PublishedPage> {
  const next = { number: version + 1, message: 'Republished from Perfana' };
  const page =
    c.deployment === 'cloud'
      ? await call<Links>(c, `/api/v2/pages/${encodeURIComponent(id)}`, json('PUT', {
          id, status: 'current', title, version: next,
          body: { representation: 'storage', value: storage },
        }), opts)
      : await call<Links>(c, `/rest/api/content/${encodeURIComponent(id)}`, json('PUT', {
          id, type: 'page', title, version: next,
          body: { storage: { value: storage, representation: 'storage' } },
        }), opts);
  return { id, url: pageUrl(c, page, id) };
}

async function createPage(c: ConfluenceConnection, spaceKey: string, parentPageId: string | null | undefined, title: string, storage: string, opts: ConfluenceRequestOptions): Promise<PublishedPage> {
  if (c.deployment === 'cloud') {
    const space = await confluenceSpace(c, spaceKey, opts);
    const page = await call<Links & { id: string }>(c, '/api/v2/pages', json('POST', {
      spaceId: space.id, status: 'current', title,
      ...(parentPageId ? { parentId: parentPageId } : {}),
      body: { representation: 'storage', value: storage },
    }), opts);
    return { id: String(page.id), url: pageUrl(c, page, String(page.id)) };
  }
  const page = await call<Links & { id: string }>(c, '/rest/api/content', json('POST', {
    type: 'page', title, space: { key: spaceKey },
    ...(parentPageId ? { ancestors: [{ id: parentPageId }] } : {}),
    body: { storage: { value: storage, representation: 'storage' } },
  }), opts);
  return { id: String(page.id), url: pageUrl(c, page, String(page.id)) };
}

/** Splits "A / B / C" into its page titles; empty segments are dropped. */
export function parsePagePath(path: string | null | undefined): string[] {
  // ponytail: '/' is the separator, so a title that itself contains '/' cannot be a path level.
  return (path ?? '').split('/').map((t) => t.trim()).filter(Boolean);
}

interface TitledPage {
  id: string;
  /** Whether the page sits directly under `parentId` (the space root when null). */
  under: (parentId: string | null) => boolean;
  /** Whether the page sits anywhere below `rootId` (the whole space when null). */
  within: (rootId: string | null) => boolean;
}

/** Every current page with this title in the space. */
async function pagesTitled(c: ConfluenceConnection, spaceKey: string, title: string, opts: ConfluenceRequestOptions): Promise<TitledPage[]> {
  if (c.deployment === 'cloud') {
    const space = await confluenceSpace(c, spaceKey, opts);
    const res = await call<{ results?: Array<{ id: string | number; parentId?: string | number | null }> }>(
      c, `/api/v2/pages?space-id=${encodeURIComponent(space.id)}&title=${encodeURIComponent(title)}&status=current&limit=250`, { method: 'GET' }, opts);
    return (res?.results ?? []).map((p) => ({
      id: String(p.id),
      // Cloud files a top-level page under the space homepage, so at the root either counts.
      under: (parentId) => (parentId ? String(p.parentId ?? '') === parentId : !p.parentId || String(p.parentId) === space.homepageId),
      // ponytail: v2 search gives the parent only, so below a configured root only a direct child is known; walk ancestors if Cloud needs it.
      within: (rootId) => !rootId || String(p.parentId ?? '') === rootId,
    }));
  }
  const res = await call<{ results?: Array<{ id: string | number; ancestors?: Array<{ id: string | number }> }> }>(
    c, `/rest/api/content?type=page&spaceKey=${encodeURIComponent(spaceKey)}&title=${encodeURIComponent(title)}&expand=ancestors&limit=250`, { method: 'GET' }, opts);
  return (res?.results ?? []).map((p) => {
    const direct = p.ancestors?.at(-1);
    return {
      id: String(p.id),
      under: (parentId) => (parentId ? String(direct?.id ?? '') === parentId : !direct),
      within: (rootId) => !rootId || (p.ancestors ?? []).some((a) => String(a.id) === rootId),
    };
  });
}

// A container page lists what is published under it.
const CONTAINER_BODY = '<ac:structured-macro ac:name="children" ac:schema-version="2" />';

/**
 * Walks `titles` down from `rootParentId` (the connection's parent page, or the space root),
 * creating each level that does not exist yet, and returns the id of the last one. A page directly
 * under the previous level wins; failing that, the space's only page of that title is used when it
 * sits below `rootParentId` (anywhere, when the connection has no parent page). Titles are unique
 * per space on Data Center, so creating a second one would be refused, and a page made in the UI
 * usually sits under the space homepage rather than at the root. Nothing outside the connection's
 * parent page is ever adopted, so a report cannot land under an unrelated page.
 */
export async function ensurePagePath(c: ConfluenceConnection, spaceKey: string, rootParentId: string | null | undefined, titles: string[], opts: ConfluenceRequestOptions = {}): Promise<string | null> {
  const root = rootParentId || null;
  let parent = root;
  for (const title of titles) {
    const pages = await pagesTitled(c, spaceKey, title, opts);
    const hit = pages.find((p) => p.under(parent)) ?? (pages.length === 1 && pages[0]!.within(root) ? pages[0] : undefined);
    parent = hit?.id ?? (await createPage(c, spaceKey, parent, title, CONTAINER_BODY, opts)).id;
  }
  return parent;
}

/** Creates or replaces each file by name on the page. */
export async function uploadAttachments(c: ConfluenceConnection, pageId: string, files: PageAttachment[], opts: ConfluenceRequestOptions = {}): Promise<void> {
  const base = `/rest/api/content/${encodeURIComponent(pageId)}/child/attachment`;
  const send = async (path: string, method: string, batch: PageAttachment[]) => {
    const form = new FormData();
    // Data Center wants one minorEdit flag per file (or none); Cloud accepts either.
    for (const f of batch) {
      form.append('file', new Blob([new Uint8Array(f.data)], { type: f.contentType }), f.filename);
      form.append('minorEdit', 'true');
    }
    // Serialised here: the guarded fetch comes from the undici package and does not know Node's own FormData.
    const encoded = new Response(form);
    const contentType = encoded.headers.get('content-type')!;
    // Confluence's XSRF check refuses a multipart POST/PUT without the token header.
    return call(c, path, {
      method,
      headers: { 'X-Atlassian-Token': 'no-check', 'Content-Type': contentType },
      body: Buffer.from(await encoded.arrayBuffer()),
    }, { timeoutMs: 120_000, ...opts });
  };
  const batches = (list: PageAttachment[]) =>
    Array.from({ length: Math.ceil(list.length / ATTACHMENTS_PER_REQUEST) }, (_, i) => list.slice(i * ATTACHMENTS_PER_REQUEST, (i + 1) * ATTACHMENTS_PER_REQUEST));

  // Cloud's PUT on the collection creates or replaces by filename in one call.
  if (c.deployment === 'cloud') {
    for (const batch of batches(files)) await send(base, 'PUT', batch);
    return;
  }

  // Data Center / Server has no PUT on the collection (405): POST creates, and a file that is
  // already there must be replaced through its own .../{attachmentId}/data, or the POST is refused.
  // ponytail: one listing page of 1000; a page with more attachments than that re-POSTs the rest and fails loudly.
  const listed = await call<{ results?: Array<{ id: string; title: string }> }>(c, `${base}?limit=1000`, { method: 'GET' }, opts);
  const existing = new Map((listed?.results ?? []).map((a) => [a.title, String(a.id)]));
  for (const batch of batches(files.filter((f) => !existing.has(f.filename)))) await send(base, 'POST', batch);
  for (const f of files) {
    const id = existing.get(f.filename);
    if (id) await send(`${base}/${encodeURIComponent(id)}/data`, 'POST', [f]);
  }
}
