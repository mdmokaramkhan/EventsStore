export interface StoredEvent {
  id: string; // server UUID
  createdAt: string; // server receive time
  body: unknown; // as sent; batch fields merged in
  appId: string;
  eventId: string;
  name: string;
  occurredAt: string;
  deviceId: string | null;
  userId: string | null;
  sessionId: string | null;
  platform: string | null;
  appVersion: string | null;
  screen: string | null;
  properties: Record<string, unknown>;
}

export interface Me {
  id: string;
  email: string;
  isAdmin: boolean;
}

export interface User {
  id: string;
  email: string;
  isAdmin: boolean;
  disabled: boolean;
  appCount: number;
  createdAt: string;
}

export interface App {
  id: string;
  name: string;
  createdAt: string;
  key: "active" | "revoked" | "none"; // "none" = Default only
  ownerId: string;
  ownerEmail: string;
  mine: boolean; // true = I see its events
}

export interface AppKey {
  app: App;
  key: string;
}

export interface SearchResult {
  items: StoredEvent[];
  total: number;
  page: number;
  pageSize: number;
  stats: { total: number; last24h: number; latestAt: string | null };
}

export interface FieldList {
  sampled: number;
  fields: { key: string; count: number }[];
}

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Nothing answered (fetch throws a TypeError), or the database is down. */
export const isOffline = (e: unknown) => e instanceof TypeError || (e instanceof ApiError && e.status === 503);

export const errorMessage = (e: Error) =>
  e instanceof TypeError ? `Could not reach the backend (${e.message}). Is it running on port 4000?${hostHint()}` : e.message;

/** The cookie is only sent when the dashboard and the API have the same hostname. */
function hostHint() {
  if (typeof window === "undefined") return "";
  const { protocol, hostname, port } = window.location;
  const expected = new URL(API).hostname;
  if (hostname === expected) return "";
  return ` Also open the dashboard at ${protocol}//${expected}${port && `:${port}`}: sign-in does not work from ${hostname}.`;
}

/** The user this tab is showing. */
let account: string | null = null;
export const currentAccount = () => account;
export const setAccount = (id: string | null) => {
  account = id;
};

let accountChanged = () => {};
/** Called when the cookie turns out to belong to someone else than this tab shows. */
export function onAccountChanged(listener: () => void) {
  accountChanged = listener;
  return () => {
    accountChanged = () => {};
  };
}

let signedOut = () => {};
/** Called when a request finds that the session is gone. */
export function onSignedOut(listener: () => void) {
  signedOut = listener;
  return () => {
    signedOut = () => {};
  };
}

/**
 * Another tab can change the cookie, so every change first asks whose it is.
 * shortcut: it can still change between this answer and the request; closing that needs the API to check.
 */
async function confirmAccount() {
  const expected = account;
  let me: Me;
  try {
    me = await read<Me>("/auth/me");
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) signedOut();
    throw e;
  }
  if (expected && me.id === expected && account === expected) return;
  if (me.id !== account) accountChanged();
  throw new ApiError("The signed-in account changed. Nothing was sent.", 0);
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  if (init?.method && !path.startsWith("/auth/")) await confirmAccount();
  const res = await fetch(`${API}${path}`, { ...init, credentials: "include" });
  if (!res.ok) {
    const error = await res.json().catch(() => null);
    const message = error?.message ?? `${res.status} ${res.statusText}`;
    const detail = error?.errors?.[0]?.message;
    // The sign-in routes handle their own 401.
    if (res.status === 401 && !path.startsWith("/auth/")) signedOut();
    throw new ApiError(detail ? `${message}: ${detail}` : message, res.status);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

export const read = <T>(path: string, signal?: AbortSignal) => request<T>(path, { cache: "no-store", signal });

export const send = <T>(method: "POST" | "PUT", path: string, body?: unknown) =>
  request<T>(path, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const one = (base: string, id: string) => `${base}/${encodeURIComponent(id)}`;

export const api = {
  me: (signal?: AbortSignal) => read<Me>("/auth/me", signal),
  login: (email: string, password: string) => send<Me>("POST", "/auth/login", { email, password }),
  logout: () => send<void>("POST", "/auth/logout"),

  users: (signal?: AbortSignal) => read<User[]>("/user", signal),
  addUser: (email: string, password: string) => send<User>("POST", "/user", { email, password }),
  setPassword: (id: string, password: string) => send<void>("PUT", `${one("/user", id)}/password`, { password }),
  removeAccess: (id: string) => send<User>("POST", `${one("/user", id)}/remove-access`),
  restoreAccess: (id: string) => send<User>("POST", `${one("/user", id)}/restore-access`),

  apps: (signal?: AbortSignal) => read<App[]>("/app", signal),
  addApp: (name: string) => send<AppKey>("POST", "/app", { name }),
  newKey: (id: string) => send<AppKey>("POST", `${one("/app", id)}/key`),
  revokeKey: (id: string) => send<App>("POST", `${one("/app", id)}/revoke`),
  assignApp: (id: string, ownerId: string) => send<App>("PUT", `${one("/app", id)}/owner`, { ownerId }),
  createEvent: (appId: string, body: unknown) => send<unknown>("POST", `${one("/app", appId)}/event`, body),

  search: (query: string, signal: AbortSignal) => read<SearchResult>(`/event/search?${query}`, signal),
  /** An empty appId means all apps. */
  fields: (appId: string, signal: AbortSignal) =>
    read<FieldList>(`/event/fields${appId && `?appId=${encodeURIComponent(appId)}`}`, signal),
  remove: (id: string) => request<StoredEvent>(one("/event", id), { method: "DELETE" }),
  removeMany: (ids: string[]) => send<{ deleted: number }>("POST", "/event/delete", { ids }),
  /** An empty appId clears every app of mine. */
  clear: (appId: string) =>
    request<{ deleted: number }>(`/event${appId && `?appId=${encodeURIComponent(appId)}`}`, { method: "DELETE" }),
};

/** Flatten nested JSON into dot-path -> primitive/JSON-string pairs. */
export function flatten(value: unknown, prefix = "", out: Record<string, string> = {}) {
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as object);
    if (entries.length === 0 && prefix) out[prefix] = Array.isArray(value) ? "[]" : "{}";
    for (const [k, v] of entries) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  } else {
    out[prefix || "(value)"] = String(value);
  }
  return out;
}

export type Operator = "contains" | "equals" | "not_equals" | "gt" | "lt" | "exists";

export interface FieldFilter {
  id: number;
  key: string;
  op: Operator;
  value: string;
}

export const OPERATORS: { value: Operator; label: string }[] = [
  { value: "contains", label: "contains" },
  { value: "equals", label: "equals" },
  { value: "not_equals", label: "not equals" },
  { value: "gt", label: ">" },
  { value: "lt", label: "<" },
  { value: "exists", label: "exists" },
];

/** Always-visible columns. Keys are matched ignoring case, `-`, `_`, `.` and spaces. */
export const FIXED_COLUMNS = [
  { id: "session", label: "Session", aliases: ["session", "sessionid"] },
  { id: "deviceId", label: "Device ID", aliases: ["deviceid"] },
  { id: "appVersion", label: "App Version", aliases: ["appversion"] },
  { id: "priority", label: "Priority", aliases: ["priority"] },
] as const;

const norm = (k: string) => k.toLowerCase().replace(/[-_.\s]/g, "");

/** The flattened key an event uses for a fixed column, if any. */
export function fixedKey(flat: Record<string, string>, col: (typeof FIXED_COLUMNS)[number]) {
  return Object.keys(flat).find((k) => (col.aliases as readonly string[]).includes(norm(k)));
}

export function isFixedKey(key: string) {
  return FIXED_COLUMNS.some((c) => (c.aliases as readonly string[]).includes(norm(key)));
}
