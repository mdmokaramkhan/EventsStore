"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronDown, ChevronLeft, ChevronRight, Copy } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useJourney, type OpenPerson } from "@/components/journey-context";
import { indiaTime, Need } from "@/components/journey-shared";
import { Shell } from "@/components/shell";
import { ErrorAlert, ListSkeleton, useLoad } from "@/components/shared";
import { api, ApiError, errorMessage, isOffline } from "@/lib/events";
import { journeyApi, type PersonRef, type Session, type TimelineEvent } from "@/lib/journeys";

const count = (n: number) => n.toLocaleString("en-IN");
const events = (n: number) => `${count(n)} event${n === 1 ? "" : "s"}`;

function duration(from: string, to: string) {
  const minutes = Math.round((Date.parse(to) - Date.parse(from)) / 60_000);
  if (minutes < 1) return "under 1 min";
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** The person or the app is not there for me any more. */
const isGone = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.message === "Unknown appId");

export function PersonView({ who, onPeople }: { who: OpenPerson; onPeople: () => void }) {
  const router = useRouter();
  const { setPerson } = useJourney();
  const { appId, kind, id, from, viaDevice } = who;

  const load = useCallback((signal: AbortSignal) => journeyApi.person({ appId, kind, id }, signal), [appId, kind, id]);
  const { data: person, error: personError, reload } = useLoad(load);
  const { data: apps, error: appsError, reload: reloadApps } = useLoad(api.apps);
  const appName = apps?.find((a) => a.id === appId)?.name;
  const timeline = useTimeline({ appId, kind, id });

  const gone = isGone(personError) || isGone(timeline.error);
  const loadError = [personError, appsError, timeline.error].find((e) => e && isOffline(e));

  function retry() {
    reload();
    reloadApps();
    timeline.retry();
  }

  function back() {
    if (!from) return onPeople();
    router.push(from.href);
    setPerson(null);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(id);
      toast.success("Copied");
    } catch {
      toast.error("Could not copy. Select the text and copy it.");
    }
  }

  const name = `${kind === "user" ? "user " : ""}${id}`;
  const userLink = (user: string) => (
    <button key={user} type="button" className="break-all underline underline-offset-4" onClick={() => setPerson({ appId, kind: "user", id: user, from })}>
      user {user}
    </button>
  );
  const facts = [
    ["First event", person?.firstEventAt && indiaTime.day(person.firstEventAt)],
    ["Last event", person?.lastEventAt && indiaTime.day(person.lastEventAt)],
    ["Events, last 90 days", person && count(person.events)],
    ["Sessions", person && count(person.sessions)],
  ];

  return (
    <Shell tab="Journeys" error={loadError} connected={!!apps} onCurrentTab={onPeople}>
      <main className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3 text-sm">
        {loadError && <ErrorAlert onRetry={retry}>{errorMessage(loadError)}</ErrorAlert>}

        {gone ? (
          <Need
            title="No one with this ID"
            text="The events were deleted, or the app now belongs to someone else."
            action={<Button onClick={onPeople}>Back to People</Button>}
          />
        ) : (
          <>
            <section className="flex shrink-0 flex-col gap-3 rounded-lg border bg-card p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="ghost" size="sm" className="max-w-full" onClick={back}>
                  <ChevronLeft /> <span className="truncate">{from?.label ?? "People"}</span>
                </Button>
                <h1 className="min-w-0 font-mono text-[15px] font-semibold break-all">{name}</h1>
                <Badge variant="secondary">{kind === "user" ? "User" : "Device only"}</Badge>
                <Button variant="outline" size="icon-sm" aria-label="Copy the ID" onClick={() => void copy()}>
                  <Copy />
                </Button>
                <span className="ml-auto min-w-0 break-words text-muted-foreground">{appName}</span>
              </div>
              <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {facts.map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="font-medium">{value || "—"}</dd>
                  </div>
                ))}
              </dl>
              {person && (
                <p className="text-xs break-words text-muted-foreground">
                  {kind === "user" ? (
                    person.deviceCount > 0 && (
                      <>
                        Devices:{" "}
                        {person.devices.map((d, i) => (
                          <span key={d.id}>
                            {i > 0 && ", "}
                            <span className="font-mono break-all">{d.id}</span> ({d.platform ?? "platform not set"}
                            {d.appVersion && `, ${d.appVersion}`})
                          </span>
                        ))}
                        {person.deviceCount > person.devices.length && ` and ${count(person.deviceCount - person.devices.length)} more`}
                      </>
                    )
                  ) : person.userCount ? (
                    <>
                      Used by{" "}
                      {person.users.map((user, i) => (
                        <span key={user}>
                          {i > 0 && ", "}
                          {userLink(user)}
                        </span>
                      ))}
                      {person.userCount > person.users.length && ` and ${count(person.userCount - person.users.length)} more`}.
                    </>
                  ) : (
                    "Never signed in on this device."
                  )}
                </p>
              )}
            </section>

            {personError && !isOffline(personError) && <ErrorAlert onRetry={reload}>{errorMessage(personError)}</ErrorAlert>}
            {viaDevice && <Note>Device {viaDevice} belongs to user {id}, so you see the whole person.</Note>}
            {!!person?.userCount && (
              <Note>More than one user signed in on this device, so its events without a login are not given to either of them.</Note>
            )}
            <Timeline who={{ appId, kind, id }} timeline={timeline} />
          </>
        )}
      </main>
    </Shell>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="shrink-0 rounded-lg bg-muted px-3 py-2.5 text-xs break-words text-muted-foreground">{children}</p>;
}

/** Pages of sessions, newest first. What is loaded stays when the page is left and shown again. */
function useTimeline(who: PersonRef) {
  const { appId, kind, id } = who;
  const [want, setWant] = useState<{ cursor?: string; tick: number }>({ tick: 0 });
  const [done, setDone] = useState<typeof want | null>(null);
  const [list, setList] = useState<{ sessions: Session[]; next: string | null } | null>(null);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    if (done === want) return;
    const controller = new AbortController();
    journeyApi.sessions({ appId, kind, id }, want.cursor, controller.signal).then(
      (page) => {
        if (controller.signal.aborted) return;
        setList((l) => ({ sessions: want.cursor && l ? [...l.sessions, ...page.sessions] : page.sessions, next: page.next }));
        setError(null);
        setDone(want);
      },
      (e: Error) => {
        if (controller.signal.aborted) return;
        setError(e);
        setDone(want);
      },
    );
    return () => controller.abort();
  }, [appId, kind, id, want, done]);

  return {
    list,
    error,
    loading: done !== want,
    older: () => setWant((w) => ({ cursor: list?.next ?? undefined, tick: w.tick + 1 })),
    // Only a failed request: asking again for a page that arrived would add it twice.
    retry: () => {
      if (error) setWant((w) => ({ ...w, tick: w.tick + 1 }));
    },
  };
}

function Timeline({ who, timeline }: { who: PersonRef; timeline: ReturnType<typeof useTimeline> }) {
  const { list, error, loading, older, retry } = timeline;
  const failed = error && !loading && <ErrorAlert onRetry={retry}>{errorMessage(error)}</ErrorAlert>;

  if (!list)
    return (
      failed || (
        <section className="shrink-0 rounded-lg border bg-card">
          <ListSkeleton rows={5} />
        </section>
      )
    );
  if (!list.sessions.length)
    return <Need title="No events in the last 90 days" text="This person was seen before, but their events are deleted." />;

  return (
    <>
      {list.sessions.map((s) => (
        <SessionCard key={`${s.startedAt} ${s.items[0]?.id}`} who={who} session={s} />
      ))}
      {failed}
      {list.next ? (
        !failed && (
          <Button variant="outline" className="self-center" disabled={loading} onClick={older}>
            {loading ? "Loading…" : "Load older sessions"}
          </Button>
        )
      ) : (
        <p className="text-xs text-muted-foreground">That is everything from the last 90 days. Newest session first; inside a session, oldest first.</p>
      )}
    </>
  );
}

function SessionCard({ who, session }: { who: PersonRef; session: Session }) {
  const [items, setItems] = useState(session.items);
  const [more, setMore] = useState(session.more);
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);

  async function showMore() {
    if (!more) return;
    setBusy(true);
    setError(null);
    try {
      const page = await journeyApi.sessionEvents(who, more);
      setItems((list) => [...list, ...page.items]);
      setMore(page.more);
    } catch (e) {
      setError(e as Error);
    }
    setBusy(false);
  }

  const app = session.platform ? [session.platform, session.appVersion].filter(Boolean).join(" ") : "platform not set";

  return (
    <section className="shrink-0 rounded-lg border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-t-lg border-b bg-muted px-4 py-2.5">
        <h2 className="font-medium">{indiaTime.day(session.startedAt)}</h2>
        <span className="text-xs break-words text-muted-foreground">
          {duration(session.startedAt, session.endedAt)} · {events(session.events)} · {app}
          {!session.bySessionId && " · no session id, grouped by 30 quiet minutes"}
        </span>
      </div>
      <ol>
        {items.map((item) => (
          <EventRow key={item.id} item={item} userId={item.userId ?? who.id} />
        ))}
      </ol>
      {(more || error) && (
        <div className="flex flex-col gap-2 p-4">
          {error && <ErrorAlert>{errorMessage(error)}</ErrorAlert>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              Showing {count(items.length)} of {count(session.events)} in this session
            </span>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void showMore()}>
              {busy ? "Loading…" : "Show more of this session"}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

function EventRow({ item, userId }: { item: TimelineEvent; userId: string }) {
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <li className="border-b last:border-b-0">
      {item.signedInHere && (
        <div className="flex items-center gap-2 border-b px-4 py-1 text-xs text-muted-foreground before:flex-1 before:border-t before:border-dashed before:border-ring after:flex-1 after:border-t after:border-dashed after:border-ring">
          <span className="min-w-0 break-all">Signed in as user {userId}</span>
        </div>
      )}
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`flex w-full items-center gap-2 px-4 py-2 text-left outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset ${open ? "bg-muted" : ""}`}
      >
        <span className="w-20 shrink-0 text-xs text-muted-foreground">{indiaTime.clock(item.occurredAt)}</span>
        <Chevron className="size-4 shrink-0 text-muted-foreground" />
        <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:gap-2">
          <span className="min-w-0 truncate font-mono text-xs" title={item.name}>
            {item.name}
          </span>
          <span className="min-w-0 truncate text-xs text-muted-foreground">{item.screen}</span>
        </span>
        {item.beforeLogin && <Badge variant="outline">Before login</Badge>}
      </button>
      {open && <EventDetail id={item.id} />}
    </li>
  );
}

function EventDetail({ id }: { id: string }) {
  const load = useCallback((signal: AbortSignal) => journeyApi.event(id, signal), [id]);
  const { data, error, reload } = useLoad(load);
  return (
    <div className="flex flex-col gap-1.5 border-t px-4 py-3">
      {error instanceof ApiError && error.status === 404 ? (
        <p className="text-xs text-muted-foreground">This event was deleted.</p>
      ) : error ? (
        <ErrorAlert onRetry={reload}>{errorMessage(error)}</ErrorAlert>
      ) : !data ? (
        <p className="text-xs text-muted-foreground">Loading…</p>
      ) : (
        <>
          <p className="font-mono text-xs break-all text-muted-foreground">
            event id: {data.id} · received {indiaTime.clock(data.createdAt)}
          </p>
          <pre className="max-h-96 overflow-auto rounded-lg border bg-background p-3 font-mono text-xs">{JSON.stringify(data.body, null, 2)}</pre>
        </>
      )}
    </div>
  );
}
