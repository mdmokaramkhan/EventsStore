"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState, ErrorAlert, ListSkeleton, shortDate } from "@/components/shared";
import { errorMessage } from "@/lib/events";
import { funnelApi, type DroppedPage, type FunnelGroup, type FunnelQuery, type FunnelResult } from "@/lib/funnels";

const count = (n: number) => n.toLocaleString("en-IN");
const percent = (part: number, whole: number) => (whole ? `${((100 * part) / whole).toFixed(1)}%` : "—");
const people = (n: number) => (n === 1 ? "person" : "people");

export function StepNumber({ n }: { n: number }) {
  return <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">{n}</span>;
}

export function ResultsSkeleton() {
  return (
    <>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4" aria-hidden>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="space-y-3 rounded-lg border bg-card p-4">
            <div className="h-3 w-3/5 animate-pulse rounded bg-muted" />
            <div className="h-6 w-2/5 animate-pulse rounded bg-muted" />
          </div>
        ))}
      </div>
      <div className="rounded-lg border bg-card">
        <ListSkeleton rows={5} />
      </div>
    </>
  );
}

/** `query` is what `result` answers, which may be older than the form. */
export function FunnelResults({ result, query, updating, onOpenPerson }: {
  result: FunnelResult;
  query: FunnelQuery;
  updating: boolean;
  onOpenPerson: (kind: "user" | "device", id: string) => void;
}) {
  const [dropped, setDropped] = useState<{ step: number; query: FunnelQuery } | null>(null);
  const steps = result.steps;
  const entered = steps[0].people;
  const finished = steps[steps.length - 1].people;
  let worst = 1; // the step most people did not reach
  for (let i = 2; i < steps.length; i++) if (steps[i - 1].people - steps[i].people > steps[worst - 1].people - steps[worst].people) worst = i;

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
        {!entered ? (
          <section className="rounded-lg border bg-card">
            <EmptyState
              icon
              title="Nobody entered this funnel"
              text={`No one did ${steps[0].name} between these dates. Try a longer range or a different first step.`}
            />
          </section>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <Stat label="Entered" value={count(entered)} note="people" />
              <Stat label="Finished" value={count(finished)} note="people" />
              <Stat label="Conversion" value={percent(finished, entered)} note="first to last step" />
              <Stat label="Biggest drop" value={count(steps[worst - 1].people - steps[worst].people)} note={`before ${steps[worst].name}`} />
            </div>
            {result.groups && query.split && (
              <SplitTable groups={result.groups} steps={steps} label={query.split.by === "property" ? query.split.key : query.split.by === "platform" ? "Platform" : "App version"} />
            )}
            <section className="rounded-lg border bg-card text-sm">
              <h2 className="border-b p-4 font-medium">Steps</h2>
              <ol>
                {steps.map((s, i) => {
                  const lost = i ? steps[i - 1].people - s.people : 0;
                  return (
                    <li key={i} className="flex flex-col gap-2 border-b px-4 py-3 last:border-b-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <StepNumber n={i + 1} />
                          <span className="min-w-0 truncate font-mono text-xs" title={s.name}>
                            {s.name}
                          </span>
                        </div>
                        <span>
                          <b>{count(s.people)}</b>{" "}
                          <span className="text-muted-foreground">
                            {people(s.people)} · {percent(s.people, entered)}
                          </span>
                        </span>
                      </div>
                      <div className="h-6 overflow-hidden rounded-md bg-muted" aria-hidden>
                        <div className="h-full bg-primary" style={{ width: `${(100 * s.people) / entered}%` }} />
                      </div>
                      {i > 0 && (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="text-muted-foreground">
                            {percent(s.people, steps[i - 1].people)} of step {i} went on · <span className="text-destructive">{count(lost)} dropped</span>
                          </span>
                          {lost > 0 && (
                            <Button variant="outline" size="sm" disabled={updating} aria-label={`See who dropped before ${s.name}`} onClick={() => setDropped({ step: i + 1, query })}>
                              See who dropped
                            </Button>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            </section>
          </>
        )}
        <p className="text-xs text-muted-foreground">People who entered in the last day may still finish.</p>
      </div>
      {dropped && (
        <WhoDropped
          {...dropped}
          onClose={() => setDropped(null)}
          onOpenPerson={(kind, id) => {
            setDropped(null);
            onOpenPerson(kind, id);
          }}
        />
      )}
    </>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="min-w-0 rounded-lg border bg-card p-4">
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className="mt-1 text-2xl font-semibold tracking-tight">{value}</div>
      <div className="truncate text-xs text-muted-foreground" title={note}>
        {note}
      </div>
    </div>
  );
}

function SplitTable({ groups, steps, label }: { groups: FunnelGroup[]; steps: FunnelResult["steps"]; label: string }) {
  const name = (g: FunnelGroup) => (g.kind === "other" ? "Other" : g.kind === "notSet" ? "Not set" : (g.value ?? ""));
  return (
    <section className="min-w-0 rounded-lg border bg-card text-sm">
      <div className="border-b p-4">
        <h2 className="font-medium break-words">Split by {label}</h2>
        <p className="text-xs text-muted-foreground">The 5 biggest values, then &quot;Other&quot;. Each person is in one group only.</p>
      </div>
      <Table>
        <TableHeader className="bg-muted">
          <TableRow className="hover:bg-transparent">
            <TableHead className="max-w-40 truncate pl-4">{label}</TableHead>
            {steps.map((s, i) => (
              <TableHead key={i} className="max-w-40 truncate" title={s.name}>
                {i + 1}. {s.name}
              </TableHead>
            ))}
            <TableHead className="pr-4">Conversion</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {groups.map((g) => (
            <TableRow key={`${g.kind} ${g.value}`}>
              <TableCell className="max-w-40 truncate pl-4 font-medium" title={name(g)}>
                {name(g)}
              </TableCell>
              {g.people.map((n, i) => (
                <TableCell key={i}>
                  {count(n)} <span className="text-xs text-muted-foreground">{i > 0 && percent(n, g.people[i - 1])}</span>
                </TableCell>
              ))}
              <TableCell className="pr-4 font-medium">{percent(g.people[g.people.length - 1], g.people[0])}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

const reached = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });

/** The people who reached the step before `step` and not `step`, a page at a time. */
function WhoDropped({ step, query, onClose, onOpenPerson }: {
  step: number;
  query: FunnelQuery;
  onClose: () => void;
  onOpenPerson: (kind: "user" | "device", id: string) => void;
}) {
  const [list, setList] = useState<DroppedPage | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [want, setWant] = useState<{ cursor: string | null; tick: number }>({ cursor: null, tick: 0 });
  const [done, setDone] = useState<typeof want | null>(null);
  const loading = done !== want;

  useEffect(() => {
    const controller = new AbortController();
    funnelApi.dropped(query, step, want.cursor, controller.signal).then(
      (next) => {
        if (controller.signal.aborted) return;
        setList((l) => (want.cursor && l ? { ...next, people: [...l.people, ...next.people] } : next));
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
  }, [query, step, want]);

  const before = query.steps[step - 2];
  const target = query.steps[step - 1];
  const { value, unit } = query.window;
  const within = `${value} ${value === 1 ? unit.slice(0, -1) : unit}`;
  const platform = (p: string | null) => p ?? "Not set";
  const kind = (k: "user" | "device") => <Badge variant="secondary">{k === "user" ? "User" : "Device only"}</Badge>;

  const link = (p: { kind: "user" | "device"; id: string }) => (
    <button
      type="button"
      className="max-w-full truncate rounded-sm font-mono text-xs underline underline-offset-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      title={p.id}
      onClick={() => onOpenPerson(p.kind, p.id)}
    >
      {p.id}
    </button>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton={false} className="max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="break-words">
            {list ? `${count(list.total)} ${people(list.total)} dropped before ${target}` : `Dropped before ${target}`}
          </DialogTitle>
          <DialogDescription className="break-words">
            Did {before}, then not {target} within {within}. Open a person to see what they did.
          </DialogDescription>
        </DialogHeader>

        {!list ? (
          error ? (
            <ErrorAlert onRetry={() => setWant((w) => ({ ...w, tick: w.tick + 1 }))}>{errorMessage(error)}</ErrorAlert>
          ) : (
            <ListSkeleton rows={4} />
          )
        ) : !list.total ? (
          <EmptyState title="Nobody dropped here now" text="The events changed since the results were calculated." />
        ) : (
          <>
            <div className="-mx-4 max-h-[50dvh] min-w-0 overflow-auto">
              <ul className="sm:hidden">
                {list.people.map((p) => (
                  <li key={`${p.kind} ${p.id}`} className="flex flex-col gap-1 border-b px-4 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0">{link(p)}</span>
                      {kind(p.kind)}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      Last step {reached(p.reachedAt)} · {platform(p.platform)}
                    </div>
                  </li>
                ))}
              </ul>
              <div className="hidden sm:block">
                <Table>
                  <TableHeader className="bg-muted">
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="pl-4">Person</TableHead>
                      <TableHead>Known as</TableHead>
                      <TableHead>Reached step {step - 1}</TableHead>
                      <TableHead className="pr-4">Platform</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {list.people.map((p) => (
                      <TableRow key={`${p.kind} ${p.id}`}>
                        <TableCell className="max-w-52 pl-4">
                          <span className="flex min-w-0">{link(p)}</span>
                        </TableCell>
                        <TableCell>{kind(p.kind)}</TableCell>
                        <TableCell>{reached(p.reachedAt)}</TableCell>
                        <TableCell className="max-w-32 truncate pr-4">{platform(p.platform)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
            {error && <ErrorAlert>{errorMessage(error)}</ErrorAlert>}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              Showing {count(list.people.length)} of {count(list.total)}
              {list.next && (
                <Button variant="outline" size="sm" disabled={loading} onClick={() => setWant((w) => ({ cursor: list.next, tick: w.tick + 1 }))}>
                  {loading ? "Loading…" : "Load more"}
                </Button>
              )}
            </div>
          </>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
