"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Columns3,
  Database,
  Filter,
  Inbox,
  Plus,
  RefreshCw,
  Search as SearchIcon,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/components/auth";
import { ViewJourney } from "@/components/journey-shared";
import { Shell } from "@/components/shell";
import { EmptyState, ErrorAlert, useDebounced } from "@/components/shared";
import {
  api,
  ApiError,
  errorMessage,
  FIXED_COLUMNS,
  fixedKey,
  flatten,
  isFixedKey,
  OPERATORS,
  type App,
  type FieldFilter,
  type FieldList,
  type Operator,
  type SearchResult,
  type StoredEvent,
} from "@/lib/events";

const PAGE_SIZES = [10, 25, 50, 100];
const ALL_APPS = "all";
const MAX_FILTERS = 20;
let filterSeq = 0;

type Row = StoredEvent & { flat: Record<string, string> };
type Sort = { by: "createdAt" | "occurredAt"; order: "asc" | "desc" };
/** The last answer of `/event/search`, with the request it belongs to. */
type Result = { request: string; query: string; appId: string; data?: SearchResult; error?: Error };

type Confirm = { kind: "one"; event: StoredEvent } | { kind: "selected" } | { kind: "all" };

/** The filtered app is no longer mine: it was assigned away. */
const appGone = (e: Error) => e instanceof ApiError && e.message === "Unknown appId";

export function EventsDashboard() {
  const { me } = useAuth();
  const [appId, setAppId] = useState(""); // "" = all apps
  const [apps, setApps] = useState<App[] | null>(null);
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [filters, setFilters] = useState<FieldFilter[]>([]);
  const [sort, setSort] = useState<Sort>({ by: "createdAt", order: "desc" });
  const [pickedColumns, setPickedColumns] = useState<string[] | null>(null);
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [newApp, setNewApp] = useState("");
  const [newBody, setNewBody] = useState('{\n  "type": "example"\n}');
  const [busy, setBusy] = useState(false);

  const [result, setResult] = useState<Result | null>(null);
  const [fieldList, setFieldList] = useState<(FieldList & { appId: string }) | null>(null);
  const [metaError, setMetaError] = useState<Error | null>(null);
  const [tick, setTick] = useState(0); // reloads the events
  const [metaTick, setMetaTick] = useState(0); // reloads the apps and the field list

  // A failed apps or field-list load gets one retry after a search succeeds; a failed search re-arms it.
  const metaRetry = useRef<"none" | "due" | "used">("none");

  // Only state setters, so the effects below may hold on to an older copy.
  function leaveApp() {
    setConfirm(null); // an open "Clear all" or "Delete selected" would now mean something else
    setAppId("");
    setSelected(new Set());
    setPage(1);
    setMetaTick((n) => n + 1);
  }

  // What is typed waits 300 ms before it is sent.
  const typed = new URLSearchParams();
  if (search.trim()) typed.set("search", search.trim());
  if (from) typed.set("from", new Date(from).toISOString());
  if (to) typed.set("to", new Date(to).toISOString());
  if (filters.length) typed.set("filters", JSON.stringify(filters.map(({ key, op, value }) => ({ key, op, value }))));
  const typedQuery = useDebounced(typed.toString(), 300);

  const params = new URLSearchParams(typedQuery);
  if (appId) params.set("appId", appId);
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  params.set("sort", sort.by);
  params.set("order", sort.order);
  const query = params.toString();
  const request = `${tick} ${query}`;
  const fetching = result?.request !== request;

  useEffect(() => {
    const controller = new AbortController();
    api.search(query, controller.signal).then(
      (data) => {
        if (controller.signal.aborted) return;
        if (metaRetry.current === "due") {
          metaRetry.current = "used";
          setMetaTick((n) => n + 1);
        }
        // The page is past the end, for example after deleting its last rows.
        if (!data.items.length && data.total && data.page > 1) setPage(Math.ceil(data.total / data.pageSize));
        else setResult({ request, query, appId, data });
      },
      (error: Error) => {
        if (controller.signal.aborted) return;
        if (appId && appGone(error)) return leaveApp();
        if (metaRetry.current === "used") metaRetry.current = "due";
        // A failed reload keeps the rows; a failed new query must not show the old ones.
        setResult((r) => ({ request, query, appId, error, data: r?.query === query ? r.data : undefined }));
      },
    );
    return () => controller.abort();
  }, [request, query, appId]);

  // Live: the next reload starts 3 s after the last one finished.
  useEffect(() => {
    if (!autoRefresh || fetching) return;
    const t = setTimeout(() => setTick((n) => n + 1), 3000);
    return () => clearTimeout(t);
  }, [autoRefresh, fetching]);

  // Another app's rows and counts are never shown.
  const current = result?.appId === appId ? result : null;
  const data = current?.data;
  const hasEvents = !!data?.stats.total;

  // Not on every Live reload: it reads up to 5,000 events. `isEmpty` picks up the first ones.
  const isEmpty = data?.stats.total === 0;
  useEffect(() => {
    const controller = new AbortController();
    Promise.all([api.apps(controller.signal), api.fields(appId, controller.signal)]).then(
      ([appList, fields]) => {
        if (controller.signal.aborted) return;
        setApps(appList);
        setFieldList({ ...fields, appId });
        setMetaError(null);
        metaRetry.current = "none";
      },
      (error: Error) => {
        if (controller.signal.aborted) return;
        if (appId && appGone(error)) return leaveApp();
        setMetaError(error);
        if (metaRetry.current === "none") metaRetry.current = "due";
      },
    );
    return () => controller.abort();
  }, [appId, metaTick, isEmpty]);

  const loadError = current?.error ?? metaError;

  const rows: Row[] = useMemo(() => (data?.items ?? []).map((e) => ({ ...e, flat: flatten(e.body) })), [data]);

  const fields = fieldList?.appId === appId ? fieldList : null;
  const allKeys = fields?.fields.map((f) => f.key) ?? [];
  // Default columns: the most common keys, until the user picks their own.
  const columns = pickedColumns ?? allKeys.filter((k) => !isFixedKey(k)).slice(0, 3);
  // A picked column stays in the picker even when the newest events no longer have it.
  const columnChoices = [
    ...(fields?.fields ?? []),
    ...columns.filter((k) => !allKeys.includes(k)).map((key) => ({ key, count: 0 })),
  ].filter((f) => !isFixedKey(f.key));

  const myApps = (apps ?? []).filter((a) => a.mine);
  const noApps = !!apps && myApps.length === 0;
  const myItems = myApps.map((a) => ({ value: a.id, label: a.name }));
  const appItems = [{ value: ALL_APPS, label: "All apps" }, ...myItems];
  const appName = myApps.find((a) => a.id === appId)?.name;
  // The app picked in the dialog, else the filtered one, else the first.
  const target = myApps.find((a) => a.id === newApp) ?? myApps.find((a) => a.id === appId) ?? myApps[0];
  const total = data?.total ?? 0;
  const storedTotal = data?.stats.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const allOnPageSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const hasActiveFilters = !!(search || from || to || filters.length);
  const colSpan = columns.length + FIXED_COLUMNS.length + 6;

  function refresh() {
    setTick((n) => n + 1);
    setMetaTick((n) => n + 1);
  }

  function changeApp(value: string) {
    setAppId(value === ALL_APPS ? "" : value);
    setSelected(new Set());
    setPage(1);
  }

  function toggleSort(by: Sort["by"]) {
    setSort((s) => ({ by, order: s.by === by && s.order === "desc" ? "asc" : "desc" }));
    setPage(1);
  }

  function resetFilters() {
    setSearch("");
    setFrom("");
    setTo("");
    setFilters([]);
    setPage(1);
  }

  function updateFilter(id: number, patch: Partial<FieldFilter>) {
    setFilters((fs) => fs.map((f) => (f.id === id ? { ...f, ...patch } : f)));
    setPage(1);
  }

  function removeFilter(id: number) {
    setFilters((fs) => fs.filter((f) => f.id !== id));
    setPage(1);
  }

  function toggleColumn(key: string) {
    setPickedColumns(columns.includes(key) ? columns.filter((k) => k !== key) : [...columns, key]);
  }

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    try {
      await action();
      toast.success(success);
      refresh();
      return true;
    } catch (e) {
      toast.error(errorMessage(e as Error));
      // Something was deleted or moved meanwhile.
      if (e instanceof ApiError && e.status === 404) refresh();
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function runDelete() {
    if (!confirm) return;
    const action = confirm;
    setBusy(true);
    try {
      let message: string;
      if (action.kind === "one") {
        await api.remove(action.event.id);
        setSelected((s) => {
          const n = new Set(s);
          n.delete(action.event.id);
          return n;
        });
        message = "Event deleted";
      } else if (action.kind === "selected") {
        const { deleted } = await api.removeMany([...selected]);
        setSelected(new Set());
        message = `Deleted ${deleted} event(s)`;
      } else {
        await api.clear(appId);
        setSelected(new Set());
        message = appId ? `All events of ${appName} cleared` : "All events cleared";
      }
      toast.success(message);
      refresh();
    } catch (e) {
      toast.error(errorMessage(e as Error));
      refresh();
    } finally {
      setConfirm(null);
      setBusy(false);
    }
  }

  async function addEvent() {
    if (!target) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(newBody);
    } catch {
      toast.error("Body is not valid JSON");
      return;
    }
    if (await run(() => api.createEvent(target.id, parsed), `Event created in ${target.name}`)) setAddOpen(false);
  }

  const words = confirm && deleteWords(confirm, { selected: selected.size, stored: storedTotal, app: appId ? appName : undefined, isAdmin: me.isAdmin });

  const latest = data?.stats.latestAt;
  const stats = [
    { label: "Total events", value: data ? storedTotal : "—", icon: Database },
    { label: "Matching filters", value: data ? total : "—", icon: Filter },
    { label: "Last 24 hours", value: data ? data.stats.last24h : "—", icon: Clock },
    { label: "Latest event", value: latest ? timeAgo(latest) : "—", icon: Activity },
  ];

  return (
    <Shell
      tab="Events"
      error={loadError}
      connected={!!result}
      actions={
        <>
          <label className="hidden items-center gap-2 text-sm text-muted-foreground sm:flex">
            <Checkbox checked={autoRefresh} onCheckedChange={(c) => setAutoRefresh(!!c)} />
            Live
          </label>
          <Button variant="outline" size="sm" aria-label="Refresh" onClick={refresh}>
            <RefreshCw /> <span className="hidden sm:inline">Refresh</span>
          </Button>
          <Button
            size="sm"
            aria-label="New event"
            disabled={!myApps.length}
            onClick={() => {
              setNewApp("");
              setAddOpen(true);
            }}
          >
            <Plus /> <span className="hidden sm:inline">New event</span>
          </Button>
        </>
      }
    >
      {/* Narrow windows scroll the page; wide ones only the table. */}
      <main className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3 lg:overflow-hidden">
        {loadError && <ErrorAlert onRetry={refresh}>{errorMessage(loadError)}</ErrorAlert>}

        <section className="grid shrink-0 grid-cols-2 gap-3 lg:grid-cols-4">
          {stats.map((s) => (
            <div key={s.label} className="rounded-lg border bg-card p-4">
              <div className="flex items-center justify-between text-sm text-muted-foreground">
                {s.label}
                <s.icon className="size-4" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight">{s.value}</div>
            </div>
          ))}
        </section>

        <section className="flex min-h-[40rem] shrink-0 flex-col overflow-hidden rounded-lg border bg-card lg:min-h-0 lg:flex-1 lg:shrink">
          {/* Toolbar */}
          <div className="space-y-3 border-b p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Select items={appItems} value={appId || ALL_APPS} onValueChange={(v) => changeApp(v ?? ALL_APPS)}>
                <SelectTrigger className="w-44" aria-label="App">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {appItems.map((a) => (
                    <SelectItem key={a.value} value={a.value}>
                      {a.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="relative min-w-60 flex-1">
                <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="pl-8"
                  value={search}
                  maxLength={200}
                  aria-label="Search events"
                  placeholder="Search id or anything in the body…"
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                />
              </div>
              <Input
                type="datetime-local"
                className="w-auto"
                aria-label="Created from"
                value={from}
                onChange={(e) => {
                  setFrom(e.target.value);
                  setPage(1);
                }}
              />
              <span className="text-sm text-muted-foreground">to</span>
              <Input
                type="datetime-local"
                className="w-auto"
                aria-label="Created to"
                value={to}
                onChange={(e) => {
                  setTo(e.target.value);
                  setPage(1);
                }}
              />
              <Button
                variant="outline"
                disabled={!allKeys.length || filters.length >= MAX_FILTERS}
                onClick={() => {
                  setFilters((f) => [...f, { id: ++filterSeq, key: allKeys[0] ?? "", op: "contains", value: "" }]);
                  setPage(1);
                }}
              >
                <Plus /> Filter
              </Button>
              <Button
                variant="outline"
                disabled={!columnChoices.length}
                aria-expanded={columnsOpen}
                onClick={() => setColumnsOpen((o) => !o)}
              >
                <Columns3 /> Columns
              </Button>
              {hasActiveFilters && (
                <Button variant="ghost" onClick={resetFilters}>
                  <X /> Reset
                </Button>
              )}
            </div>

            {filters.map((f) => (
              <div key={f.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/50 p-2">
                <Select value={f.key} onValueChange={(v) => updateFilter(f.id, { key: v ?? "" })}>
                  <SelectTrigger className="w-56 bg-background" aria-label="Filter field">
                    <SelectValue placeholder="Field" />
                  </SelectTrigger>
                  <SelectContent>
                    {allKeys.map((k) => (
                      <SelectItem key={k} value={k}>
                        {k}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={f.op} onValueChange={(v) => updateFilter(f.id, { op: (v ?? "contains") as Operator })}>
                  <SelectTrigger className="w-36 bg-background" aria-label="Filter operator">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {OPERATORS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {f.op !== "exists" && (
                  <Input
                    className="w-56 bg-background"
                    value={f.value}
                    placeholder="Value"
                    aria-label="Filter value"
                    onChange={(e) => updateFilter(f.id, { value: e.target.value })}
                  />
                )}
                <Button variant="ghost" size="icon" aria-label="Remove filter" onClick={() => removeFilter(f.id)}>
                  <X />
                </Button>
              </div>
            ))}

            {columnsOpen && (
              <div className="space-y-2 rounded-lg bg-muted/50 p-2">
                {fields && (
                  <p className="text-xs text-muted-foreground">
                    Fields and counts come from the newest {fields.sampled} events (at most 5,000).
                  </p>
                )}
                <div className="flex max-h-40 flex-wrap items-center gap-1.5 overflow-auto p-0.5">
                  {columnChoices.map(({ key, count }) => (
                    <Badge
                      key={key}
                      render={<button type="button" />}
                      aria-pressed={columns.includes(key)}
                      variant={columns.includes(key) ? "default" : "outline"}
                      className="cursor-pointer bg-background aria-pressed:bg-primary"
                      onClick={() => toggleColumn(key)}
                    >
                      {key} <span className="opacity-60">{count}</span>
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Bulk actions */}
          {(selected.size > 0 || hasEvents) && (
            <div className="flex items-center justify-between gap-2 border-b bg-muted/30 px-4 py-2 text-sm">
              {selected.size > 0 ? (
                <div className="flex items-center gap-2">
                  <span className="font-medium">{selected.size} selected</span>
                  <Button variant="destructive" size="sm" disabled={busy} onClick={() => setConfirm({ kind: "selected" })}>
                    <Trash2 /> Delete selected
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
                    Clear selection
                  </Button>
                </div>
              ) : (
                <span className="text-muted-foreground">
                  Showing {total} of {storedTotal} events
                </span>
              )}
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive hover:text-destructive"
                disabled={busy || !hasEvents}
                onClick={() => setConfirm({ kind: "all" })}
              >
                <Trash2 /> Clear all
              </Button>
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-auto [&_[data-slot=table-container]]:overflow-visible">
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-muted">
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-10 pl-4">
                  <Checkbox
                    aria-label="Select all on this page"
                    checked={allOnPageSelected}
                    onCheckedChange={(c) =>
                      setSelected((s) => {
                        const n = new Set(s);
                        rows.forEach((r) => (c ? n.add(r.id) : n.delete(r.id)));
                        return n;
                      })
                    }
                  />
                </TableHead>
                <TableHead className="w-8" />
                <SortHead label="Created" by="createdAt" sort={sort} onSort={toggleSort} />
                <SortHead label="Occurred" by="occurredAt" sort={sort} onSort={toggleSort} />
                {FIXED_COLUMNS.map((c) => (
                  <TableHead key={c.id} className="whitespace-nowrap">
                    {c.label}
                  </TableHead>
                ))}
                {columns.map((c) => (
                  <TableHead key={c} className="whitespace-nowrap font-mono text-xs">
                    {c}
                  </TableHead>
                ))}
                <TableHead>Body</TableHead>
                <TableHead className="w-12 pr-4" />
              </TableRow>
            </TableHeader>
            {/* Dimmed while the rows still answer the previous query. */}
            <TableBody aria-busy={fetching} className={data && current?.query !== query ? "opacity-60" : undefined}>
              {!data ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={colSpan} className="py-16 text-center text-muted-foreground">
                    {current?.error ? "Events could not be loaded." : "Loading…"}
                  </TableCell>
                </TableRow>
              ) : rows.length === 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={colSpan} className="p-0">
                    {hasEvents ? (
                      <EmptyState icon title="No events match your filters" text="Try adjusting or resetting the filters." />
                    ) : noApps ? (
                      <EmptyState
                        icon
                        title="No events yet"
                        text="Add an app to get a key, then send events with it."
                        action={
                          <Link href="/apps" className={buttonVariants()}>
                            <Plus /> Add app
                          </Link>
                        }
                      />
                    ) : (
                      <EmptyState
                        icon
                        title="No events yet"
                        text={
                          appId
                            ? "Send events with this app's key to see them here."
                            : me.isAdmin
                              ? "POST JSON to /event to see it here."
                              : "Send events with one of your apps' keys to see them here."
                        }
                      />
                    )}
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((r) => {
                  const open = expanded.has(r.id);
                  return (
                    <Fragment key={r.id}>
                      <TableRow data-state={selected.has(r.id) ? "selected" : undefined}>
                        <TableCell className="pl-4">
                          <Checkbox
                            aria-label="Select event"
                            checked={selected.has(r.id)}
                            onCheckedChange={(c) =>
                              setSelected((s) => {
                                const n = new Set(s);
                                if (c) n.add(r.id);
                                else n.delete(r.id);
                                return n;
                              })
                            }
                          />
                        </TableCell>
                        <TableCell className="px-0">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-7"
                            aria-label="Toggle details"
                            aria-expanded={open}
                            onClick={() =>
                              setExpanded((s) => {
                                const n = new Set(s);
                                if (n.has(r.id)) n.delete(r.id);
                                else n.add(r.id);
                                return n;
                              })
                            }
                          >
                            <ChevronRight className={`transition-transform ${open ? "rotate-90" : ""}`} />
                          </Button>
                        </TableCell>
                        <TimeCell iso={r.createdAt} title={r.id} />
                        <TimeCell iso={r.occurredAt} />
                        {FIXED_COLUMNS.map((c) => {
                          const v = r.flat[fixedKey(r.flat, c) ?? ""] ?? (c.id === "priority" ? priorityOf(r) : undefined);
                          return (
                            <TableCell
                              key={c.id}
                              className={`max-w-52 truncate text-sm ${c.id === "session" || c.id === "deviceId" ? "font-mono text-xs" : ""}`}
                              title={v}
                            >
                              {v === undefined ? (
                                <span className="text-muted-foreground">—</span>
                              ) : c.id === "priority" ? (
                                <PriorityBadge value={v} />
                              ) : (
                                v
                              )}
                            </TableCell>
                          );
                        })}
                        {columns.map((c, i) => (
                          <TableCell key={c} className="max-w-52 truncate text-sm" title={r.flat[c]}>
                            {r.flat[c] === undefined ? (
                              <span className="text-muted-foreground">—</span>
                            ) : i === 0 ? (
                              <Badge variant="secondary">{r.flat[c]}</Badge>
                            ) : (
                              r.flat[c]
                            )}
                          </TableCell>
                        ))}
                        <TableCell className="max-w-72 truncate font-mono text-xs text-muted-foreground">
                          {JSON.stringify(r.body)}
                        </TableCell>
                        <TableCell className="pr-4">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-7 text-muted-foreground hover:text-destructive"
                            disabled={busy}
                            onClick={() => setConfirm({ kind: "one", event: r })}
                            aria-label="Delete event"
                          >
                            <Trash2 />
                          </Button>
                        </TableCell>
                      </TableRow>
                      {open && (
                        <TableRow className="bg-muted/30 hover:bg-muted/30">
                          <TableCell />
                          <TableCell colSpan={colSpan - 1} className="whitespace-normal">
                            {/* Not pushed right: the row is as wide as the table, past the window. */}
                            <div className="mb-1 flex flex-wrap items-center gap-3">
                              <div className="font-mono text-xs text-muted-foreground">id: {r.id}</div>
                              <ViewJourney event={r} />
                            </div>
                            <pre className="overflow-auto rounded-lg border bg-background p-3 font-mono text-xs">
                              {JSON.stringify(r.body, null, 2)}
                            </pre>
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  );
                })
              )}
            </TableBody>
          </Table>
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-sm">
            <div className="flex items-center gap-2 text-muted-foreground">
              Rows per page
              <Select
                value={String(pageSize)}
                onValueChange={(v) => {
                  setPageSize(Number(v));
                  setPage(1);
                }}
              >
                <SelectTrigger className="w-20" aria-label="Rows per page">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PAGE_SIZES.map((s) => (
                    <SelectItem key={s} value={String(s)}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2 text-muted-foreground">
              Page {page} of {data ? pageCount : "—"}
              <Button
                variant="outline"
                size="icon"
                aria-label="Previous page"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                <ChevronLeft />
              </Button>
              <Button
                variant="outline"
                size="icon"
                aria-label="Next page"
                disabled={!data || page >= pageCount}
                onClick={() => setPage(page + 1)}
              >
                <ChevronRight />
              </Button>
            </div>
          </div>
        </section>
      </main>

      {words && (
        <Dialog open onOpenChange={(o) => !o && !busy && setConfirm(null)}>
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle className="break-words">{words.title}</DialogTitle>
              <DialogDescription className="break-words">{words.text}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={() => setConfirm(null)}>
                Cancel
              </Button>
              <Button variant="destructive" disabled={busy} onClick={() => void runDelete()}>
                {busy ? "Deleting…" : words.button}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New event</DialogTitle>
            <DialogDescription>Any JSON body. Posted into the app you pick.</DialogDescription>
          </DialogHeader>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="event-app" className="font-medium">
              App
            </label>
            <Select items={myItems} value={target?.id ?? null} onValueChange={(v) => setNewApp(v ?? "")}>
              <SelectTrigger id="event-app" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {myItems.map((a) => (
                  <SelectItem key={a.value} value={a.value}>
                    {a.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <textarea
            aria-label="Event body"
            value={newBody}
            onChange={(e) => setNewBody(e.target.value)}
            className="h-48 w-full rounded-md border bg-transparent p-2 font-mono text-sm"
          />
          <DialogFooter>
            <Button disabled={busy || !target} onClick={addEvent}>
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Shell>
  );
}

function deleteWords(confirm: Confirm, { selected, stored, app, isAdmin }: { selected: number; stored: number; app?: string; isAdmin: boolean }) {
  if (confirm.kind === "one")
    return { title: "Delete this event?", text: `${confirm.event.name}, ${timeAgo(confirm.event.createdAt)}. This can't be undone.`, button: "Delete" };
  if (confirm.kind === "selected") {
    const events = `${selected} event${selected === 1 ? "" : "s"}`;
    return { title: `Delete ${events}?`, text: "The selected events are deleted for good.", button: `Delete ${events}` };
  }
  const own = isAdmin ? "your apps and Default" : "all your apps";
  return {
    title: `Clear all events of ${app ?? own}?`,
    text:
      !app && isAdmin
        ? `This permanently deletes all ${stored} stored events of your own apps and Default. Other users' events are not touched.`
        : `This permanently deletes all ${stored} stored events of ${app ?? "your apps"}, not only those matching your search and filters.`,
    button: "Clear all",
  };
}

function SortHead({ label, by, sort, onSort }: { label: string; by: Sort["by"]; sort: Sort; onSort: (by: Sort["by"]) => void }) {
  const active = sort.by === by;
  const Icon = !active ? ArrowUpDown : sort.order === "asc" ? ArrowUp : ArrowDown;
  return (
    <TableHead aria-sort={active ? (sort.order === "asc" ? "ascending" : "descending") : undefined}>
      <button className="inline-flex items-center gap-1 font-medium" onClick={() => onSort(by)}>
        {label} <Icon className={`size-3.5 ${active ? "" : "text-muted-foreground"}`} />
      </button>
    </TableHead>
  );
}

function TimeCell({ iso, title }: { iso: string; title?: string }) {
  return (
    <TableCell className="whitespace-nowrap" title={title}>
      <div className="text-sm font-medium">{timeAgo(iso)}</div>
      <div className="text-xs text-muted-foreground">{new Date(iso).toLocaleString()}</div>
    </TableCell>
  );
}

/** `properties.priority`, when it is a plain value. */
function priorityOf({ properties }: StoredEvent) {
  const v = properties.priority;
  return v === null || v === undefined || typeof v === "object" ? undefined : String(v);
}

function timeAgo(iso: string) {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

const PRIORITY_STYLES: Record<string, string> = {
  P0: "border-transparent bg-red-600 text-white",
  P1: "border-transparent bg-orange-500 text-white",
  P2: "border-transparent bg-amber-400 text-black",
  P3: "border-transparent bg-sky-500 text-white",
};

function PriorityBadge({ value }: { value: string }) {
  const label = value.trim().toUpperCase();
  return (
    <Badge variant="outline" className={`font-semibold ${PRIORITY_STYLES[label] ?? ""}`}>
      {label}
    </Badge>
  );
}
