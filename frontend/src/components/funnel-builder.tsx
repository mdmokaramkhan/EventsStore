"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Combobox } from "@base-ui/react/combobox";
import { toast } from "sonner";
import { cn } from "cn";
import { ArrowDown, ArrowUp, ChevronDown, ChevronLeft, Plus, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ConfirmDialog, NameDialog } from "@/components/funnel-dialogs";
import { FunnelResults, ResultsSkeleton, StepNumber } from "@/components/funnel-results";
import { useJourney } from "@/components/journey-context";
import { Shell } from "@/components/shell";
import { EmptyState, ErrorAlert, Field, shortDate, useDebounced, useLoad } from "@/components/shared";
import { api, ApiError, errorMessage, isOffline } from "@/lib/events";
import { funnelApi, type Funnel, type FunnelQuery, type FunnelResult, type FunnelSettings } from "@/lib/funnels";

const MAX_STEPS = 8;
const MAX_NAMES = 1000; // the API lists no more than this
export const RANGES = [
  { value: "last7", label: "Last 7 days" },
  { value: "last30", label: "Last 30 days" },
  { value: "last90", label: "Last 90 days" },
  { value: "custom", label: "Custom dates" },
];
const UNITS = [
  { value: "minutes", label: "minutes", seconds: 60 },
  { value: "hours", label: "hours", seconds: 3600 },
  { value: "days", label: "days", seconds: 86_400 },
] as const;
const SPLITS = [
  { value: "none", label: "Nothing" },
  { value: "platform", label: "Platform" },
  { value: "appVersion", label: "App version" },
  { value: "property", label: "Event property" },
];

let stepSeq = 0;
const step = (name = "") => ({ id: ++stepSeq, name });

/** What the form holds, which may not be valid yet. */
interface Draft {
  appId: string;
  steps: { id: number; name: string }[];
  preset: FunnelSettings["range"]["preset"];
  from: string;
  to: string;
  value: string;
  unit: FunnelSettings["window"]["unit"];
  split: "none" | "platform" | "appVersion" | "property";
  key: string;
}

function toDraft(funnel: Funnel | null): Draft {
  const range = funnel?.range;
  const split = funnel?.split;
  return {
    appId: funnel?.appId ?? "",
    steps: funnel?.steps.map((name) => step(name)) ?? [],
    preset: range?.preset ?? "last30",
    from: range?.preset === "custom" ? range.from : "",
    to: range?.preset === "custom" ? range.to : "",
    value: String(funnel?.window.value ?? 1),
    unit: funnel?.window.unit ?? "days",
    split: split?.by ?? "none",
    key: split?.by === "property" ? split.key : "",
  };
}

const snapshot = (d: Draft) =>
  JSON.stringify([
    d.steps.map((s) => s.name),
    d.preset,
    d.preset === "custom" ? [d.from, d.to] : null,
    d.value,
    d.unit,
    d.split,
    d.split === "property" ? d.key : null,
  ]);

/** A day in India, `daysAgo` before today, as YYYY-MM-DD. */
export const indiaDay =(daysAgo: number) => new Date(Date.now() + 5.5 * 3_600_000 - daysAgo * 86_400_000).toISOString().slice(0, 10);

function check(d: Draft) {
  const value = Number(d.value);
  const seconds = UNITS.find((u) => u.value === d.unit)!.seconds;
  const windowError = Number.isInteger(value) && value >= 1 && value * seconds <= 90 * 86_400 ? undefined : "Use 1 minute to 90 days.";
  const dateError = d.preset !== "custom" || (d.from && d.to && d.from <= d.to) ? undefined : "Choose two dates, the earlier one first.";
  const steps = d.steps.map((s) => s.name).filter(Boolean);
  const settings: FunnelSettings | null =
    !d.appId || windowError || dateError || steps.length < 2
      ? null
      : {
          steps,
          range: d.preset === "custom" ? { preset: d.preset, from: d.from, to: d.to } : { preset: d.preset },
          window: { value, unit: d.unit },
          split: d.split === "none" || (d.split === "property" && !d.key) ? null : d.split === "property" ? { by: d.split, key: d.key } : { by: d.split },
        };
  return { windowError, dateError, settings };
}

/** The app is not mine any more, or the funnel is gone. */
const isGone = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.message === "Unknown appId");

type Run = { request: string; query: FunnelQuery; data?: FunnelResult; error?: Error };
type Dialog = { kind: "name" | "rename" | "delete" } | { kind: "leave"; go: () => void };

export function FunnelBuilder({ funnel, onBack, onGone }: { funnel: Funnel | null; onBack: () => void; onGone: () => void }) {
  const [saved, setSaved] = useState(funnel);
  const [draft, setDraft] = useState(() => toDraft(funnel));
  const [editing, setEditing] = useState(false); // narrow windows fold the settings of a saved funnel
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const [tick, setTick] = useState(0);
  const { openPerson } = useJourney();
  const close = () => setDialog(null);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  const { windowError, dateError, settings } = check(draft);
  const dirty = saved ? snapshot(draft) !== snapshot(toDraft(saved)) : !!draft.appId;
  // A chosen but unfinished split would be lost on save.
  const canSave = !!settings && !(draft.split === "property" && !draft.key);

  const { data: apps, error: appsError, reload: reloadApps } = useLoad(api.apps);
  const myApps = (apps ?? []).filter((a) => a.mine);
  const appName = saved?.appName ?? myApps.find((a) => a.id === draft.appId)?.name;
  const appItems = saved ? [{ value: saved.appId, label: saved.appName }] : myApps.map((a) => ({ value: a.id, label: a.name }));

  const loadNames = useCallback(
    async (signal: AbortSignal) => ({ appId: draft.appId, list: draft.appId ? await funnelApi.eventNames(draft.appId, signal) : [] }),
    [draft.appId],
  );
  const namesLoad = useLoad(loadNames);
  const names = namesLoad.data?.appId === draft.appId ? namesLoad.data.list : undefined;
  const first = draft.steps.find((s) => s.name)?.name ?? "";

  // The properties of the first step, asked for only when the split needs them.
  const splitEvent = draft.split === "property" ? first : "";
  const loadProperties = useCallback(
    async (signal: AbortSignal) => ({
      appId: draft.appId,
      event: splitEvent,
      names: splitEvent ? (await funnelApi.properties(draft.appId, splitEvent, signal)).keys.map((p) => p.key) : [],
    }),
    [draft.appId, splitEvent],
  );
  const propertiesLoad = useLoad(loadProperties);
  const properties =
    propertiesLoad.data?.appId === draft.appId && propertiesLoad.data.event === splitEvent ? propertiesLoad.data.names : undefined;

  // Results: 500 ms after the last change, and an older answer is dropped. Never on a timer.
  const wanted = settings ? JSON.stringify({ appId: draft.appId, ...settings }) : "";
  const sent = useDebounced(wanted, 500);
  const request = `${tick} ${sent}`;
  useEffect(() => {
    const body = request.slice(request.indexOf(" ") + 1);
    if (!body) return;
    const controller = new AbortController();
    const query = JSON.parse(body) as FunnelQuery;
    funnelApi.run(query, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setRun({ request, query, data });
      },
      (error: Error) => {
        if (!controller.signal.aborted) setRun({ request, query, error });
      },
    );
    return () => controller.abort();
  }, [request]);

  // Another app's results are never shown.
  const current = run && run.query.appId === draft.appId ? run : null;
  const fresh = current?.request === `${tick} ${wanted}`;
  const gone = !!current?.error && isGone(current.error);
  // A funnel that could not be calculated is said beside the results, not as a connection problem.
  const offline = !!current?.error && isOffline(current.error);
  // The API's own message is about calculating a funnel, so the pickers' lists get their own.
  const named = (e: Error | undefined, what: string) => e && (isOffline(e) ? e : new Error(`${what} could not be loaded.`));
  const listError = named(namesLoad.error, "Event names") ?? named(propertiesLoad.error, "Properties");
  const loadError = (offline ? current?.error : undefined) ?? appsError ?? listError;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function leave(go: () => void) {
    if (dirty) setDialog({ kind: "leave", go });
    else go();
  }

  function toPerson(kind: "user" | "device", id: string) {
    const name = saved?.name;
    // Leaving unsaved changes goes back to the list, so that is what the way back says.
    const label = dirty || !name ? "Funnels" : /funnel$/i.test(name) ? name : `${name} funnel`;
    leave(() => openPerson({ appId: draft.appId, kind, id, from: { label, href: "/funnels" } }));
  }

  function failed(e: Error) {
    if (isGone(e)) onGone();
    else toast.error(errorMessage(e));
  }

  /** Takes what the API stored as the saved funnel. */
  function stored(next: Funnel) {
    setSaved(next);
    // As stored: no empty rows, and "07" is 7.
    setDraft((d) => ({ ...d, value: String(Number(d.value)), steps: d.steps.filter((s) => s.name) }));
    close();
    toast.success("Funnel saved");
  }

  async function save() {
    if (!saved) return setDialog({ kind: "name" });
    if (!settings) return;
    setBusy(true);
    try {
      stored(await funnelApi.update(saved.id, saved.name, settings));
    } catch (e) {
      failed(e as Error);
    } finally {
      setBusy(false);
    }
  }

  async function create(name: string) {
    if (!settings) return;
    stored(await funnelApi.create(name, { appId: draft.appId, ...settings }));
  }

  async function rename(name: string) {
    if (!saved) return;
    try {
      // Read again, so a rename never puts back older settings than another tab saved.
      const latest = await funnelApi.get(saved.id);
      const next = await funnelApi.update(saved.id, name, latest);
      setSaved(next);
      // Without edits of its own the form follows; with them it keeps them.
      const changed = snapshot(toDraft(next)) !== snapshot(toDraft(saved));
      if (changed && !dirty) setDraft(toDraft(next));
      close();
      toast.success(changed ? "Funnel renamed. Its settings had changed elsewhere." : "Funnel renamed");
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) onGone();
      else throw e;
    }
  }

  async function remove() {
    if (!saved) return;
    setBusy(true);
    try {
      await funnelApi.remove(saved.id);
      toast.success(`Funnel ${saved.name} deleted`);
      onBack();
    } catch (e) {
      close();
      setBusy(false);
      failed(e as Error);
    }
  }

  function moveStep(from: number, to: number) {
    setDraft((d) => {
      const steps = [...d.steps];
      steps.splice(to, 0, ...steps.splice(from, 1));
      return { ...d, steps };
    });
  }

  const chooseApp = (appId: string) => set({ appId, steps: [step(), step()], key: "" });
  const noEvents = !!draft.appId && !!names && !names.length && !first;
  const stepsOff = !draft.appId || noEvents;
  const missing = names && names.length < MAX_NAMES ? [...new Set(draft.steps.map((s) => s.name).filter((n) => n && !names.some((e) => e.name === n)))] : [];
  const foldable = !!saved && !dirty && !editing;
  const rangeLabel = RANGES.find((r) => r.value === draft.preset)!.label;

  const editor = (
    <div className="flex min-w-0 flex-col gap-3.5 rounded-lg border bg-card p-4 text-sm">
      <Field id="funnel-app" label="App" help={saved ? "Fixed once the funnel is saved." : undefined}>
        <Select items={appItems} value={draft.appId || null} onValueChange={(v) => v && v !== draft.appId && chooseApp(v)}>
          <SelectTrigger id="funnel-app" className="w-full" disabled={!!saved || !myApps.length}>
            <SelectValue placeholder="Choose an app" />
          </SelectTrigger>
          <SelectContent>
            {appItems.map((a) => (
              <SelectItem key={a.value} value={a.value}>
                {a.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="font-medium">Steps, in order</span>
        {stepsOff ? (
          <span className="text-xs text-muted-foreground">{noEvents ? "This app has no event names yet." : "Choose an app first."}</span>
        ) : (
          draft.steps.map((s, i) => (
            <div key={s.id} className="flex items-center gap-1">
              <StepNumber n={i + 1} />
              <EventPicker
                label={`Event of step ${i + 1}`}
                appName={appName ?? "this app"}
                value={s.name}
                names={names}
                failed={!names && !!namesLoad.error}
                onChange={(name) => set({ steps: draft.steps.map((x) => (x.id === s.id ? { ...x, name } : x)) })}
              />
              <Button variant="ghost" size="icon-sm" aria-label={`Move step ${i + 1} up`} disabled={i === 0} onClick={() => moveStep(i, i - 1)}>
                <ArrowUp />
              </Button>
              <Button variant="ghost" size="icon-sm" aria-label={`Move step ${i + 1} down`} disabled={i === draft.steps.length - 1} onClick={() => moveStep(i, i + 1)}>
                <ArrowDown />
              </Button>
              <Button variant="ghost" size="icon-sm" aria-label={`Remove step ${i + 1}`} onClick={() => set({ steps: draft.steps.filter((x) => x.id !== s.id) })}>
                <X />
              </Button>
            </div>
          ))
        )}
        <Button variant="outline" className="w-full" disabled={stepsOff || draft.steps.length >= MAX_STEPS} onClick={() => set({ steps: [...draft.steps, step()] })}>
          <Plus /> Add step
        </Button>
        <span className="text-xs text-muted-foreground">
          {draft.steps.length >= MAX_STEPS ? "A funnel has at most 8 steps." : "Other events may happen between steps."}
        </span>
      </div>

      <Field id="funnel-range" label="Entered between" error={dateError} help={draft.preset === "custom" ? undefined : "Days are in India time. Events are kept 90 days."}>
        <Select
          items={RANGES}
          value={draft.preset}
          onValueChange={(v) => {
            const preset = (v ?? "last30") as Draft["preset"];
            set(preset === "custom" && !draft.from ? { preset, from: indiaDay(29), to: indiaDay(0) } : { preset });
          }}
        >
          <SelectTrigger id="funnel-range" className="w-full" disabled={stepsOff}>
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
      {draft.preset === "custom" && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <Input type="date" aria-label="From date" value={draft.from} aria-invalid={!!dateError} onChange={(e) => set({ from: e.target.value })} />
            <span className="text-muted-foreground">to</span>
            <Input type="date" aria-label="To date" value={draft.to} aria-invalid={!!dateError} onChange={(e) => set({ to: e.target.value })} />
          </div>
          <span className="text-xs text-muted-foreground">Days are in India time. Earliest: {shortDate(indiaDay(90))}.</span>
        </div>
      )}

      <Field id="funnel-window" label="Time to finish" error={windowError} help="Counted from a person's first step.">
        <div className="flex gap-2">
          <Input
            id="funnel-window"
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            value={draft.value}
            aria-invalid={!!windowError}
            aria-describedby="funnel-window-note"
            onChange={(e) => set({ value: e.target.value })}
          />
          <Select items={UNITS} value={draft.unit} onValueChange={(v) => v && set({ unit: v as Draft["unit"] })}>
            <SelectTrigger className="w-32" aria-label="Unit of the time to finish">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {UNITS.map((u) => (
                <SelectItem key={u.value} value={u.value}>
                  {u.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </Field>

      <Field id="funnel-split" label="Split by">
        <Select items={SPLITS} value={draft.split} onValueChange={(v) => v && set({ split: v as Draft["split"] })}>
          <SelectTrigger id="funnel-split" className="w-full" disabled={stepsOff}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SPLITS.map((s) => (
              <SelectItem key={s.value} value={s.value}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {draft.split === "property" && (
        <PropertyField
          event={first}
          names={properties}
          failed={!properties && !!propertiesLoad.error}
          value={draft.key}
          onChange={(key) => set({ key })}
        />
      )}
    </div>
  );

  const need = (title: string, text?: string, action?: React.ReactNode) => (
    <section className="rounded-lg border bg-card">
      <EmptyState icon title={title} text={text} action={action} />
    </section>
  );

  let results;
  if (apps && !saved && !myApps.length)
    results = need(
      "No apps yet",
      "Add an app and send events to build a funnel.",
      <Link href="/apps" className={buttonVariants()}>
        <Plus /> Add app
      </Link>,
    );
  else if (!draft.appId) results = need("Choose an app", "Then add the steps in the order people should take them.");
  else if (noEvents) results = need(`${appName ?? "This app"} has no events yet`, "Send events with this app's key, then come back.");
  else if (windowError) results = need("Fix the time to finish", "Results show again after that.");
  else if (dateError) results = need("Fix the dates", "Results show again after that.");
  else if (!settings) results = need("Add at least 2 steps", "Results appear as soon as two steps are chosen.");
  else if (current?.error && fresh)
    results = offline ? (
      need("Results could not be loaded.")
    ) : (
      <>
        <ErrorAlert onRetry={() => setTick((n) => n + 1)}>{errorMessage(current.error)}</ErrorAlert>
        {need("No results to show", "Your steps are kept.")}
      </>
    );
  else if (!current?.data) results = <ResultsSkeleton />;
  else results = <FunnelResults result={current.data} query={current.query} updating={!fresh} onOpenPerson={toPerson} />;

  // Found while drawing, so it is told to the parent from an effect.
  useEffect(() => {
    if (gone) onGone();
  }, [gone, onGone]);

  return (
    <Shell tab="Funnels" error={loadError} connected={!!apps} onLeave={dirty ? leave : undefined} onCurrentTab={onBack}>
      <main className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3">
        {loadError && (
          <ErrorAlert
            onRetry={() => {
              reloadApps();
              namesLoad.reload();
              propertiesLoad.reload();
              setTick((n) => n + 1);
            }}
          >
            {errorMessage(loadError)}
          </ErrorAlert>
        )}

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 basis-full items-center gap-2 sm:basis-0 sm:grow">
            <Button variant="ghost" size="sm" onClick={() => leave(onBack)}>
              <ChevronLeft /> Funnels
            </Button>
            <h1 className="min-w-0 truncate text-base font-semibold" title={saved?.name}>
              {saved?.name ?? "New funnel"}
            </h1>
            {dirty && <Badge variant="secondary">{saved ? "Unsaved changes" : "Not saved"}</Badge>}
          </div>
          <div className="flex gap-2">
            {saved && dirty && (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setDraft(toDraft(saved));
                  setEditing(false);
                }}
              >
                Discard changes
              </Button>
            )}
            {!saved || dirty ? (
              <Button disabled={busy || !dirty || !canSave} onClick={() => void save()}>
                {busy ? "Saving…" : "Save"}
              </Button>
            ) : (
              <>
                <Button variant="outline" onClick={() => setDialog({ kind: "rename" })}>
                  Rename
                </Button>
                <Button variant="destructive" onClick={() => setDialog({ kind: "delete" })}>
                  <Trash2 /> Delete
                </Button>
              </>
            )}
          </div>
        </div>

        <div className="grid shrink-0 items-start gap-3 lg:grid-cols-[340px_minmax(0,1fr)]">
          {foldable && (
            <div className="flex items-center justify-between gap-2 rounded-lg border bg-card p-4 text-sm lg:hidden">
              <div className="min-w-0">
                <div className="truncate font-medium">
                  {saved.appName} · {draft.steps.length} steps
                </div>
                <div className="text-xs text-muted-foreground">
                  {rangeLabel} · finish within {draft.value} {draft.unit}
                  {draft.split !== "none" && ` · split by ${draft.split === "property" ? draft.key : SPLITS.find((s) => s.value === draft.split)!.label.toLowerCase()}`}
                </div>
              </div>
              <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
                Edit
              </Button>
            </div>
          )}
          <div className={foldable ? "hidden min-w-0 lg:block" : "min-w-0"}>{editor}</div>
          <div className="flex min-w-0 flex-col gap-3">
            {missing.map((name) => (
              <p key={name} className="rounded-lg bg-muted px-3 py-2.5 text-xs break-words text-muted-foreground">
                No events called {name} are left in the last 90 days.
              </p>
            ))}
            {results}
          </div>
        </div>
      </main>

      {dialog?.kind === "name" && <NameDialog title="Save funnel" button="Save" onClose={close} onSubmit={create} />}
      {dialog?.kind === "rename" && <NameDialog title="Rename funnel" button="Rename" initial={saved?.name} onClose={close} onSubmit={rename} />}
      {dialog?.kind === "delete" && (
        <ConfirmDialog
          title={`Delete the funnel ${saved?.name}?`}
          text="The saved funnel is deleted for good. Events are not touched."
          button={busy ? "Deleting…" : "Delete funnel"}
          busy={busy}
          onClose={close}
          onConfirm={() => void remove()}
        />
      )}
      {dialog?.kind === "leave" && (
        <ConfirmDialog
          title="Leave without saving?"
          text={`Your changes to ${saved?.name ?? "the new funnel"} will be lost.`}
          cancel="Keep editing"
          button="Leave"
          onClose={close}
          onConfirm={() => {
            const { go } = dialog;
            onBack();
            go();
          }}
        />
      )}
    </Shell>
  );
}

const count = (n: number) => n.toLocaleString("en-IN");

/** A select with a search box over the app's event names. */
export function EventPicker({ label, appName, value, names, failed, onChange }: {
  label: string;
  appName: string;
  value: string;
  names?: { name: string; count: number }[];
  failed: boolean;
  onChange: (name: string) => void;
}) {
  return (
    <Combobox.Root items={names?.map((n) => n.name) ?? []} value={value || null} onValueChange={(v: string | null) => v && onChange(v)}>
      <Combobox.Trigger aria-label={label} title={value || undefined} className={cn(buttonVariants({ variant: "outline" }), "min-w-0 flex-1 shrink justify-between font-normal")}>
        <span className={value ? "truncate" : "truncate text-muted-foreground"}>{value || "Choose an event"}</span>
        <ChevronDown className="text-muted-foreground" />
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner align="start" sideOffset={4} className="isolate z-50">
          <Combobox.Popup className="w-72 max-w-[calc(100vw-2rem)] rounded-lg bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10">
            <Combobox.Input
              aria-label="Search events"
              placeholder="Search events"
              className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
            <p className="px-2 py-1.5 text-xs break-words text-muted-foreground">
              {names ? `Events of ${appName}, last 90 days` : failed ? "Event names could not be loaded." : "Loading…"}
            </p>
            <Combobox.Empty className="px-2 text-muted-foreground empty:hidden">{names && "No event matches."}</Combobox.Empty>
            <Combobox.List className="max-h-56 overflow-y-auto">
              {(name: string) => (
                <Combobox.Item
                  key={name}
                  value={name}
                  className="flex cursor-default items-center justify-between gap-2 rounded-md px-2 py-1.5 outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
                >
                  <span className="min-w-0 truncate font-mono text-xs" title={name}>
                    {name}
                  </span>
                  <span className="text-xs text-muted-foreground">{count(names?.find((n) => n.name === name)?.count ?? 0)}</span>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}

function PropertyField({ event, names, failed, value, onChange }: {
  event: string;
  names?: string[];
  failed: boolean;
  value: string;
  onChange: (name: string) => void;
}) {
  // A saved property stays choosable when the newest events no longer have it.
  const choices = [...(names ?? []), ...(value && !names?.includes(value) ? [value] : [])].map((n) => ({ value: n, label: n }));
  const placeholder = !event
    ? "Choose the first step"
    : failed
      ? "Properties could not be loaded"
      : !names
        ? "Loading…"
        : choices.length
          ? "Choose a property"
          : "No properties found";

  return (
    <Field id="funnel-property" label="Property" error={failed ? "Properties could not be loaded." : undefined} help="Read from each person's first step.">
      <Select items={choices} value={value || null} onValueChange={(v) => v && onChange(v)}>
        <SelectTrigger id="funnel-property" className="w-full" disabled={!choices.length}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {choices.map((c) => (
            <SelectItem key={c.value} value={c.value}>
              {c.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
