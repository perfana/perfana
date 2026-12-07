/**
 * Basic auth for the server-side Pyroscope calls (migration 1846).
 *
 * Sent only when BOTH username and password are set, so an instance with a username and no
 * password (or the reverse) is called without credentials rather than with a half header.
 * The browser-side flame graph never goes through here: it is the user's own browser opening
 * Pyroscope, so the user has to be able to log in to it themselves.
 */
export interface PyroscopeCredentials {
  username?: string | null;
  password?: string | null;
}

export function pyroscopeAuthHeaders(creds: PyroscopeCredentials | null | undefined): Record<string, string> {
  if (!creds?.username || !creds?.password) return {};
  const token = Buffer.from(`${creds.username}:${creds.password}`, 'utf8').toString('base64');
  return { Authorization: `Basic ${token}` };
}

/** The URL Perfana calls from the server: the backend URL, else the Pyroscope URL. */
export function pyroscopeServerUrl(instance: { backendUrl?: string | null; pyroscopeUrl: string }): string {
  return (instance.backendUrl || instance.pyroscopeUrl).replace(/\/+$/, '');
}
