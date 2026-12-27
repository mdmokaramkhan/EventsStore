"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EventPicker, indiaDay, RANGES } from "@/components/funnel-builder";
import { addAppLink, Need, useMyApps } from "@/components/journey-shared";
import { Shell } from "@/components/shell";
import { ErrorAlert, Field, ListSkeleton, shortDate, useDebounced, useLoad } from "@/components/shared";
import { ApiError, errorMessage, isOffline } from "@/lib/events";
import { funnelApi, type FunnelSettings } from "@/lib/funnels";
import { journeyApi, type Paths, type PathsQuery } from "@/lib/journeys";

const MAX_NAMES = 1000; // the API lists no more than this
const DEPTHS = [2, 3, 4, 5, 6].map((n) => ({ value: String(n), label: String(n) }));

const count = (n: number) => n.toLocaleString("en-IN");
const percent = (part: number, whole: number) => (whole ? `${Number(((100 * part) / whole).toFixed(1))}%` : "—");

type Run = { request: string; query: PathsQuery; data?: Paths; error?: Error };

export function PathsView({ toggle, shown }: { toggle: ReactNode; shown: boolean }) {
  const [chosen, setChosen] = useState("");
  const [start, setStart] = useState("");
  const [preset, setPreset] = useState<FunnelSettings["range"]["preset"]>("last30");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [depth, setDepth] = useState(4);
  const [editing, setEditing] = useState(false); // narrow windows fold the settings once there are results
  const [run, setRun] = useState<Run | null>(null);
  const [tick, setTick] = useState(0);
  const { apps, mine, app, appId, items, error: appsError, reload } = useMyApps(chosen);

  const loadNames = useCallback(async (signal: AbortSignal) => (appId ? { appId, list: await funnelApi.eventNames(appId, signal) } : null), [appId]);
  const namesLoad = useLoad(loadNames);
  const names = appId && namesLoad.data?.appId === appId ? namesLoad.data.list : undefined;

  const dateError = preset !== "custom" || (from && to && from <= to) ? undefined : "Choose two dates, the earlier one first.";
  const range: PathsQuery["range"] = preset === "custom" ? { preset, from, to } : { preset };
  // Worked out only while Paths is on screen, 500 ms after the last change. Never on a timer.
  const wanted = shown && appId && start && !dateError ? JSON.stringify({ appId, start, range, depth }) : "";
  const sent = useDebounced(wanted, 500);
  const request = `${tick} ${sent}`;
  const answered = run?.request === request;

  useEffect(() => {
    const body = request.slice(request.indexOf(" ") + 1);
    if (!body || answered) return;
    const controller = new AbortController();
    const query = JSON.parse(body) as PathsQuery;
    journeyApi.paths(query, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setRun({ request, query, data });
      },
      (error: Error) => {
        if (controller.signal.aborted) return;
        setRun({ request, query, error });
        if (error instanceof ApiError && error.message === "Unknown appId") reload();
      },
    );
    return () => controller.abort();
    // `reload` only raises a counter, so an older copy does the same.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request, answered]);

  // Another app's results are never shown.
  const current = run && run.query.appId === appId ? run : null;
  const fresh = current?.request === `${tick} ${wanted}`;
  const namesError = namesLoad.error && (isOffline(namesLoad.error) ? namesLoad.error : new Error("Event names could not be loaded."));
  const offline = !!current?.error && isOffline(current.error);
  const loadError = (offline ? current?.error : undefined) ?? appsError ?? namesError;
  const startGone = !!start && !!names && names.length < MAX_NAMES && !names.some((n) => n.name === start);
  const off = !appId || (!!names && !names.length);
  const rangeLabel = RANGES.find((r) => r.value === preset)!.label;
  const foldable = !editing && !!current?.data && !dateError;

  let results;
  if (apps && !mine.length) results = <Need title="No apps yet" text="Add an app and send events first." action={addAppLink} />;
  else if (!appId) results = <Need title="Choose an app first" text="Then pick the event the paths start from." />;
  else if (names && !names.length) results = <Need title={`${app!.name} has no events yet`} text="Send events with this app's key, then come back." />;
  else if (!start) results = <Need title="Choose a starting event" text="The paths show what people did next." />;
  else if (dateError) results = <Need title="Fix the dates" text="Results show again after that." />;
  else if (startGone) results = <Need title="No path data" text="Choose another starting event." />;
  else if (current?.error && fresh)
    results = offline ? (
      <Need title="Paths could not be loaded." />
    ) : (
      <>
        <ErrorAlert onRetry={() => setTick((n) => n + 1)}>{errorMessage(current.error)}</ErrorAlert>
        <Need title="No results to show" text="Your settings are kept." />
      </>
    );
  else if (!current?.data) results = <Skeleton />;
  else results = <Results result={current.data} start={current.query.start} updating={!fresh} />;

  const editor = (
    <div className="flex min-w-0 flex-col gap-3.5 rounded-lg border bg-card p-4">
      {toggle}
      <Field id="paths-app" label="App">
        <Select
          items={items}
          value={appId || null}
          onValueChange={(v) => {
            if (!v || v === appId) return;
            setChosen(v);
            setStart("");
          }}
        >
          <SelectTrigger id="paths-app" className="w-full" disabled={!mine.length}>
            <SelectValue placeholder="Choose an app" />
          </SelectTrigger>
          <SelectContent>
            {items.map((a) => (
              <SelectItem key={a.value} value={a.value}>
                {a.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="font-medium">Starts with</span>
        <div className="flex">
          {off ? (
            <Button variant="outline" className="flex-1 justify-start font-normal" disabled>
              Choose an event
            </Button>
          ) : (
            <EventPicker label="Starting event" appName={app?.name ?? "this app"} value={start} names={names} failed={!names && !!namesLoad.error} onChange={setStart} />
          )}
        </div>
        {startGone && <span className="text-xs break-words text-destructive">No events called {start} are left.</span>}
      </div>

      <Field id="paths-range" label="Between" error={dateError} help={preset === "custom" ? undefined : "Days are in India time. Events are kept 90 days."}>
        <Select
          items={RANGES}
          value={preset}
          onValueChange={(v) => {
            const next = (v ?? "last30") as typeof preset;
            setPreset(next);
            if (next === "custom" && !from) {
              setFrom(indiaDay(29));
              setTo(indiaDay(0));
            }
          }}
        >
          <SelectTrigger id="paths-range" className="w-full" disabled={off}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {RANGES.map((r) => (
              <SelectItem key={r.value} value={r.value}>
                {r.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {preset === "custom" && (
        <div className="flex items-center gap-2">
          <Input type="date" aria-label="From date" value={from} aria-invalid={!!dateError} onChange={(e) => setFrom(e.target.value)} />
          <span className="text-muted-foreground">to</span>
          <Input type="date" aria-label="To date" value={to} aria-invalid={!!dateError} onChange={(e) => setTo(e.target.value)} />
        </div>
      )}

      <Field id="paths-depth" label="Steps after the start">
        <Select items={DEPTHS} value={String(depth)} onValueChange={(v) => v && setDepth(Number(v))}>
          <SelectTrigger id="paths-depth" className="w-32" disabled={off}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DEPTHS.map((d) => (
              <SelectItem key={d.value} value={d.value}>
                {d.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <p className="text-xs text-muted-foreground">
        Each person counts once: their first start in these dates, followed to the end of that session. The same event twice in a row counts as one.
      </p>
    </div>
  );

  return (
    <Shell tab="Journeys" error={loadError} connected={!!apps}>
      <main className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3 text-sm">
        {loadError && (
          <ErrorAlert
            onRetry={() => {
              reload();
              namesLoad.reload();
              setTick((n) => n + 1);
            }}
          >
            {errorMessage(loadError)}
          </ErrorAlert>
        )}
        <div className="grid shrink-0 items-start gap-3 lg:grid-cols-[320px_minmax(0,1fr)]">
          {foldable && (
            <div className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-4 lg:hidden">
              {toggle}
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-medium">
                    {app?.name} · from {start}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {rangeLabel} · {depth} steps after
                  </div>
                </div>
                <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
                  Edit
                </Button>
              </div>
            </div>
          )}
          <div className={foldable ? "hidden min-w-0 lg:block" : "min-w-0"}>{editor}</div>
          <div className="flex min-w-0 flex-col gap-3">{results}</div>
        </div>
      </main>
    </Shell>
  );
}

function Skeleton() {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3" aria-hidden>
        {[0, 1, 2].map((i) => (
          <div key={i} className="space-y-3 rounded-lg border bg-card p-4">
            <div className="h-3 w-3/5 animate-pulse rounded bg-muted" />
            <div className="h-6 w-2/5 animate-pulse rounded bg-muted" />
          </div>
        ))}
      </div>
      <div className="rounded-lg border bg-card">
        <ListSkeleton rows={6} />
      </div>
    </>
  );
}

function Results({ result, start, updating }: { result: Paths; start: string; updating: boolean }) {
  const { started, stoppedAtOnce, lastEvent, paths, other } = result;
  const cards = [
    ["People who started", count(started), `did ${start}`],
    ["Stopped at once", percent(stoppedAtOnce, started), `${count(stoppedAtOnce)} did nothing after it`],
    ["Most common last event", lastEvent?.name ?? "—", "before people stopped"],
  ];
  return (
    <>
      {updating && (
        <p role="status" className="rounded-lg bg-muted px-3 py-2.5 text-xs text-muted-foreground">
          Updating…
        </p>
      )}
      <div className={`flex min-w-0 flex-col gap-3 ${updating ? "opacity-60" : ""}`}>
        {result.clamped && (
          <p className="rounded-lg bg-muted px-3 py-2.5 text-xs text-muted-foreground">
            Events before {shortDate(result.from)} are deleted. These results start on that day.
          </p>
        )}
        {!started ? (
          <Need title="No path data" text={`No one did ${start} between these dates. Try a longer range or another event.`} />
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              {cards.map(([label, value, note]) => (
                <div key={label} className="min-w-0 rounded-lg border bg-card p-4">
                  <div className="text-muted-foreground">{label}</div>
                  <div className="truncate text-2xl font-semibold tracking-tight" title={value}>
                    {value}
                  </div>
                  <div className="truncate text-xs text-muted-foreground" title={note}>
                    {note}
                  </div>
                </div>
              ))}
            </div>
            <section className="rounded-lg border bg-card">
              <div className="border-b p-4">
                <h2 className="font-medium">Most common paths</h2>
                <p className="text-xs text-muted-foreground">The 10 biggest. &quot;Stopped&quot; means the session ended there.</p>
              </div>
              <ol>
                {paths.map((path) => (
                  <li key={JSON.stringify([path.events, path.stopped])} className="flex flex-col gap-2 border-b px-4 py-3 last:border-b-0">
                    <div className="flex flex-wrap items-center gap-1">
                      {path.events.map((name, i) => (
                        <span key={i} className="flex max-w-full items-center gap-1">
                          {i > 0 && <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-label="then" />}
                          <span className="inline-flex h-7 max-w-56 items-center rounded-lg border bg-background px-2 font-mono text-xs" title={name}>
                            <span className="truncate">{name}</span>
                          </span>
                        </span>
                      ))}
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      {path.stopped ? (
                        <span className="inline-flex h-7 items-center rounded-lg bg-destructive/10 px-2 text-xs font-medium text-destructive">Stopped</span>
                      ) : (
                        <span className="inline-flex h-7 items-center rounded-lg border border-dashed px-2 text-xs text-muted-foreground">went on</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden>
                        <div className="h-full bg-primary" style={{ width: `${(100 * path.people) / started}%` }} />
                      </div>
                      <span className="shrink-0 text-right text-xs">
                        <b>{count(path.people)}</b> <span className="text-muted-foreground">· {percent(path.people, started)}</span>
                      </span>
                    </div>
                  </li>
                ))}
                {other > 0 && (
                  <li className="flex justify-between gap-2 px-4 py-3 text-muted-foreground">
                    <span>All other paths</span>
                    <span>
                      {count(other)} · {percent(other, started)}
                    </span>
                  </li>
                )}
              </ol>
            </section>
          </>
        )}
      </div>
    </>
  );
}
