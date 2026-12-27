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

export interface App {
  id: string;
  name: string;
  createdAt: string;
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

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, init);
  if (!res.ok) {
    const error = await res.json().catch(() => null);
    const message = error?.message ?? `${res.status} ${res.statusText}`;
    const detail = error?.errors?.[0]?.message;
    throw new Error(detail ? `${message}: ${detail}` : message);
  }
  return res.json();
}

const read = <T>(path: string, signal: AbortSignal) => request<T>(path, { cache: "no-store", signal });

export const api = {
  search: (query: string, signal: AbortSignal) => read<SearchResult>(`/event/search?${query}`, signal),
  /** An empty appId means all apps. */
  fields: (appId: string, signal: AbortSignal) =>
    read<FieldList>(`/event/fields${appId && `?appId=${encodeURIComponent(appId)}`}`, signal),
  apps: (signal: AbortSignal) => read<App[]>("/app", signal),
  create: (body: unknown) =>
    request<StoredEvent>("/event", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  remove: (id: string) => request<StoredEvent>(`/event/${id}`, { method: "DELETE" }),
  removeMany: (ids: string[]) =>
    request<{ deleted: number }>(`/event?ids=${ids.map(encodeURIComponent).join(",")}`, { method: "DELETE" }),
  /** An empty appId clears every app. */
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
