"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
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
import { Button } from "@/components/ui/button";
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
import {
  api,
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

export function EventsDashboard() {
  const [appId, setAppId] = useState(""); // "" = all apps
  const [apps, setApps] = useState<App[]>([]);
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
  const [confirmClear, setConfirmClear] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [newBody, setNewBody] = useState('{\n  "type": "example"\n}');
  const [busy, setBusy] = useState(false);

  const [result, setResult] = useState<Result | null>(null);
  const [fieldList, setFieldList] = useState<(FieldList & { appId: string }) | null>(null);
  const [metaError, setMetaError] = useState<Error | null>(null);
  const [tick, setTick] = useState(0); // reloads the events
  const [metaTick, setMetaTick] = useState(0); // reloads the apps and the field list

  // A failed apps or field-list load gets one retry after a search succeeds; a failed search re-arms it.
  const metaRetry = useRef<"none" | "due" | "used">("none");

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
        setMetaError(error);
        if (metaRetry.current === "none") metaRetry.current = "due";
      },
    );
    return () => controller.abort();
  }, [appId, metaTick, isEmpty]);

  const loadError = current?.error ?? metaError;
  const offline = loadError instanceof TypeError; // fetch throws this when nothing answers
  const errorText = loadError
    ? offline
      ? `Could not reach the backend (${loadError.message}). Is it running on port 4000?`
      : loadError.message
    : null;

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

  const appItems = [{ value: ALL_APPS, label: "All apps" }, ...apps.map((a) => ({ value: a.id, label: a.name }))];
  const appName = apps.find((a) => a.id === appId)?.name;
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
      toast.error((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const deleteOne = (id: string) =>
    run(async () => {
      await api.remove(id);
      setSelected((s) => {
        const n = new Set(s);
        n.delete(id);
        return n;
      });
    }, "Event deleted");

  const deleteSelected = () =>
    run(async () => {
      const ids = [...selected];
      await api.removeMany(ids);
      setSelected(new Set());
    }, `Deleted ${selected.size} event(s)`);

  const clearAll = () =>
    run(async () => {
      await api.clear(appId);
      setSelected(new Set());
      setConfirmClear(false);
    }, appId ? `All events of ${appName} cleared` : "All events cleared");

  async function addEvent() {
    let parsed: unknown;
    try {
      parsed = JSON.parse(newBody);
    } catch {
      toast.error("Body is not valid JSON");
      return;
    }
    if (await run(() => api.create(parsed), "Event created in the Default app")) setAddOpen(false);
  }

  const latest = data?.stats.latestAt;
  const stats = [
    { label: "Total events", value: data ? storedTotal : "—", icon: Database },
    { label: "Matching filters", value: data ? total : "—", icon: Filter },
    { label: "Last 24 hours", value: data ? data.stats.last24h : "—", icon: Clock },
    { label: "Latest event", value: latest ? timeAgo(latest) : "—", icon: Activity },
  ];

  return (
    <div className="flex h-screen flex-col bg-muted/30">
      <header className="shrink-0 border-b bg-background">
        <div className="flex h-14 w-full items-center justify-between gap-3 px-4">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Database className="size-4" />
            </div>
            <span className="font-semibold tracking-tight">Events Store</span>
            <span
              className={`ml-2 inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs ${
                errorText ? "text-destructive" : "text-muted-foreground"
              }`}
            >
              <span
                className={`size-1.5 rounded-full ${errorText ? "bg-destructive" : result ? "bg-emerald-500" : "bg-muted-foreground"}`}
              />
              {errorText ? (offline ? "Offline" : "Error") : result ? "Connected" : "Connecting…"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <label className="hidden items-center gap-2 text-sm text-muted-foreground sm:flex">
              <Checkbox checked={autoRefresh} onCheckedChange={(c) => setAutoRefresh(!!c)} />
              Live
            </label>
            <Button variant="outline" size="sm" onClick={refresh}>
              <RefreshCw /> Refresh
            </Button>
            <Button size="sm" onClick={() => setAddOpen(true)}>
              <Plus /> New event
            </Button>
          </div>
        </div>
      </header>

      <main className="flex min-h-0 flex-1 flex-col gap-3 p-3">
        {errorText && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
          >
            <span className="min-w-0 break-words">{errorText}</span>
            <Button variant="outline" size="sm" onClick={refresh}>
              Try again
            </Button>
          </div>
        )}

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

        <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border bg-card">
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
                  <Button variant="destructive" size="sm" disabled={busy} onClick={deleteSelected}>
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
                onClick={() => setConfirmClear(true)}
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
                  <TableCell colSpan={colSpan} className="py-16">
                    <div className="flex flex-col items-center gap-2 text-center">
                      <Inbox className="size-8 text-muted-foreground" />
                      <div className="font-medium">{hasEvents ? "No events match your filters" : "No events yet"}</div>
                      <div className="text-sm text-muted-foreground">
                        {hasEvents
                          ? "Try adjusting or resetting the filters."
                          : appId
                            ? "Send events with this app's key to see them here."
                            : "POST JSON to /event to see it here."}
                      </div>
                    </div>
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
                            onClick={() => deleteOne(r.id)}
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
                            <div className="mb-1 font-mono text-xs text-muted-foreground">id: {r.id}</div>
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

      <Dialog open={confirmClear} onOpenChange={setConfirmClear}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Clear all events of {appId ? appName : "all apps"}?</DialogTitle>
            <DialogDescription>
              This permanently deletes all {storedTotal} stored events of {appId ? appName : "all apps"}, not only those
              matching your search and filters.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmClear(false)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={busy || !data} onClick={clearAll}>
              Clear all
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New event</DialogTitle>
            <DialogDescription>Any JSON body. Posted to /event, into the Default app.</DialogDescription>
          </DialogHeader>
          <textarea
            aria-label="Event body"
            value={newBody}
            onChange={(e) => setNewBody(e.target.value)}
            className="h-48 w-full rounded-md border bg-transparent p-2 font-mono text-sm"
          />
          <DialogFooter>
            <Button disabled={busy} onClick={addEvent}>
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function useDebounced<T>(value: T, ms: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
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
