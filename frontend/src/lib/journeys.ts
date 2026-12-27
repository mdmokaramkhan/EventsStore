import { read, request, type StoredEvent } from "@/lib/events";
import type { FunnelSettings } from "@/lib/funnels";

export type PersonKind = "user" | "device";

export interface PersonMatch {
  kind: PersonKind;
  id: string;
  lastEventAt: string | null;
  viaDevice: string | null;
  users: string[];
}

export interface Person {
  kind: PersonKind;
  id: string;
  firstEventAt: string | null;
  lastEventAt: string | null;
  events: number;
  sessions: number;
  devices: { id: string; platform: string | null; appVersion: string | null }[];
  deviceCount: number;
  users: string[];
  userCount: number;
}

export interface TimelineEvent {
  id: string;
  name: string;
  screen: string | null;
  occurredAt: string;
  userId: string | null;
  beforeLogin: boolean;
  signedInHere: boolean;
}

export interface Session {
  startedAt: string;
  endedAt: string;
  events: number;
  platform: string | null;
  appVersion: string | null;
  bySessionId: boolean;
  items: TimelineEvent[];
  more: string | null;
}

export interface PathsQuery {
  appId: string;
  start: string;
  range: FunnelSettings["range"];
  depth: number;
}

export interface Paths {
  from: string;
  to: string;
  clamped: boolean;
  started: number;
  stoppedAtOnce: number;
  lastEvent: { name: string; people: number } | null;
  paths: { events: string[]; stopped: boolean; people: number }[];
  other: number;
}

export interface PersonRef {
  appId: string;
  kind: PersonKind;
  id: string;
}

const person = ({ appId, kind, id }: PersonRef, cursor?: string) => new URLSearchParams({ appId, kind, id, ...(cursor && { cursor }) }).toString();

export const journeyApi = {
  find: (appId: string, id: string, signal?: AbortSignal) =>
    read<{ matches: PersonMatch[] }>(`/journey/find?${new URLSearchParams({ appId, id })}`, signal),
  person: (who: PersonRef, signal?: AbortSignal) => read<Person>(`/journey/person?${person(who)}`, signal),
  sessions: (who: PersonRef, cursor: string | undefined, signal?: AbortSignal) =>
    read<{ sessions: Session[]; next: string | null }>(`/journey/sessions?${person(who, cursor)}`, signal),
  sessionEvents: (who: PersonRef, cursor: string, signal?: AbortSignal) =>
    read<{ items: TimelineEvent[]; more: string | null }>(`/journey/session-events?${person(who, cursor)}`, signal),
  event: (id: string, signal?: AbortSignal) => read<StoredEvent>(`/event/${encodeURIComponent(id)}`, signal),
  paths: (query: PathsQuery, signal: AbortSignal) =>
    request<Paths>("/journey/paths", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(query), signal }),
};
