import { read, request, send } from "@/lib/events";

export interface FunnelSettings {
  steps: string[];
  range: { preset: "last7" | "last30" | "last90" } | { preset: "custom"; from: string; to: string };
  window: { value: number; unit: "minutes" | "hours" | "days" };
  split: null | { by: "platform" } | { by: "appVersion" } | { by: "property"; key: string };
}

export interface Funnel extends FunnelSettings {
  id: string;
  name: string;
  appId: string;
  appName: string;
  updatedAt: string;
}

export interface FunnelGroup {
  kind: "value" | "other" | "notSet";
  value: string | null;
  people: number[];
}

export interface FunnelResult {
  from: string;
  to: string;
  clamped: boolean;
  steps: { name: string; people: number }[];
  groups: FunnelGroup[] | null;
}

export interface DroppedPage {
  total: number;
  people: { id: string; kind: "user" | "device"; reachedAt: string; platform: string | null }[];
  next: string | null;
}

export type FunnelQuery = FunnelSettings & { appId: string };

const funnel = (id: string) => `/funnel/${encodeURIComponent(id)}`;
const app = (id: string) => `/app/${encodeURIComponent(id)}`;

/** Only the settings: a saved funnel also carries fields that `PUT` refuses. */
export const settingsOf = ({ steps, range, window, split }: FunnelSettings): FunnelSettings => ({ steps, range, window, split });

export const funnelApi = {
  list: (signal?: AbortSignal) => read<Funnel[]>("/funnel", signal),
  get: (id: string, signal?: AbortSignal) => read<Funnel>(funnel(id), signal),
  create: (name: string, query: FunnelQuery) => send<Funnel>("POST", "/funnel", { name, ...query }),
  update: (id: string, name: string, settings: FunnelSettings) => send<Funnel>("PUT", funnel(id), { name, ...settingsOf(settings) }),
  remove: (id: string) => request<void>(funnel(id), { method: "DELETE" }),
  run: (query: FunnelQuery, signal: AbortSignal) =>
    request<FunnelResult>("/funnel/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(query), signal }),
  dropped: (query: FunnelQuery, step: number, cursor: string | null, signal: AbortSignal) =>
    request<DroppedPage>("/funnel/dropped", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...query, step, ...(cursor && { cursor }) }),
      signal,
    }),
  eventNames: (appId: string, signal?: AbortSignal) => read<{ name: string; count: number }[]>(`${app(appId)}/event-names`, signal),
  properties: (appId: string, event: string, signal?: AbortSignal) =>
    read<{ sampled: number; keys: { key: string; count: number }[] }>(`${app(appId)}/properties?event=${encodeURIComponent(event)}`, signal),
};
