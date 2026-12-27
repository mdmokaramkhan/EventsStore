"use client";

import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Database, Inbox } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function Logo() {
  return (
    <div className="flex items-center gap-2.5">
      <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
        <Database className="size-4" />
      </div>
      <span className="font-semibold tracking-tight whitespace-nowrap">Events Store</span>
    </div>
  );
}

export function ErrorAlert({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="flex shrink-0 items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
    >
      <span className="min-w-0 break-words">{children}</span>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function EmptyState({ title, text, action, icon }: { title: string; text?: string; action?: ReactNode; icon?: boolean }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center whitespace-normal">
      {icon && <Inbox className="size-8 text-muted-foreground" />}
      <div className="font-medium">{title}</div>
      {text && <div className="text-sm text-muted-foreground">{text}</div>}
      {action}
    </div>
  );
}

export function Field({ id, label, help, error, children }: { id: string; label: string; help?: string; error?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      {children}
      {error ? (
        <span id={`${id}-note`} role="alert" className="text-xs break-words text-destructive">
          {error}
        </span>
      ) : (
        help && (
          <span id={`${id}-note`} className="text-xs text-muted-foreground">
            {help}
          </span>
        )
      )}
    </div>
  );
}

/** No look-alike characters, so it can be read out and typed. */
function generatePassword() {
  const letters = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const limit = 256 - (256 % letters.length); // bytes above this would favour some letters
  let out = "";
  while (out.length < 12) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1));
    if (byte < limit) out += letters[byte % letters.length];
  }
  return out.match(/.{4}/g)!.join("-");
}

export const MIN_PASSWORD = 8;

/** A new password, shown as text so the admin can copy it. */
export function NewPasswordField({ label, value, onChange, error, help }: { label: string; value: string; onChange: (v: string) => void; error?: string; help?: string }) {
  return (
    <Field id="new-password" label={label} error={error} help={help}>
      <div className="flex gap-2">
        <Input
          id="new-password"
          className="font-mono"
          value={value}
          maxLength={200}
          autoComplete="off"
          spellCheck={false}
          placeholder="At least 8 characters"
          aria-invalid={!!error}
          aria-describedby="new-password-note"
          onChange={(e) => onChange(e.target.value)}
        />
        <Button type="button" variant="outline" onClick={() => onChange(generatePassword())}>
          Generate
        </Button>
      </div>
    </Field>
  );
}

/** A secret that is shown once, with a copy button. */
export function CopyValue({ label, value }: { label: string; value: string }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      toast.success("Copied");
    } catch {
      toast.error("Could not copy. Select the text and copy it.");
    }
  }
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="font-medium">{label}</span>
      <div className="flex items-center gap-2 rounded-lg border px-2.5 py-2">
        <code className="min-w-0 flex-1 font-mono text-xs break-all select-all">{value}</code>
        <Button type="button" variant="outline" size="sm" onClick={copy}>
          Copy
        </Button>
      </div>
    </div>
  );
}

export function useDebounced<T>(value: T, ms: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

/** Loads a list, and again after `reload`. A failed reload keeps what was there. */
export function useLoad<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [state, setState] = useState<{ data?: T; error?: Error; load?: typeof load }>({});
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setState({ data, load });
      },
      (error: Error) => {
        if (!controller.signal.aborted) setState((s) => ({ data: s.data, error, load }));
      },
    );
    return () => controller.abort();
  }, [load, tick]);
  // An error from before `load` changed says nothing about what is being loaded now.
  const error = state.load === load ? state.error : undefined;
  return { data: state.data, error, reload: () => setTick((n) => n + 1) };
}

export interface ListRow {
  id: string;
  name: string;
  tag: ReactNode;
  meta: string;
  cells: ReactNode[];
  actions?: ReactNode;
  /** Said instead of actions when there are none. */
  hint?: string;
}

/** A table on wide screens, stacked rows on narrow ones. */
export function RecordList({ heads, rows }: { heads: string[]; rows: ListRow[] }) {
  return (
    <>
      <ul className="lg:hidden">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-col gap-2 border-b px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate font-medium" title={r.name}>
                {r.name}
              </span>
              {r.tag}
            </div>
            <div className="text-xs break-words text-muted-foreground">{r.meta}</div>
            {r.actions && <div className="flex flex-wrap gap-2">{r.actions}</div>}
          </li>
        ))}
      </ul>
      <div className="hidden lg:block">
        <Table>
          <TableHeader className="bg-muted">
            <TableRow className="hover:bg-transparent">
              {heads.map((h, i) => (
                <TableHead key={h} className={i === 0 ? "pl-4" : undefined}>
                  {h}
                </TableHead>
              ))}
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                {r.cells.map((cell, i) => (
                  <TableCell key={heads[i]} className={i === 0 ? "max-w-72 truncate pl-4" : "max-w-64 truncate"} title={typeof cell === "string" ? cell : undefined}>
                    {cell}
                  </TableCell>
                ))}
                <TableCell className="pr-4 text-right">
                  {r.actions ? <div className="flex justify-end gap-2">{r.actions}</div> : <span className="text-xs text-muted-foreground">{r.hint}</span>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

export function ListSkeleton({ rows }: { rows: number }) {
  return (
    <div role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="space-y-2 border-b px-4 py-3">
          <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
          <div className="h-3 w-1/4 animate-pulse rounded bg-muted" />
        </div>
      ))}
    </div>
  );
}

export function ListCard({ title, text, action, children }: { title: string; text: string; action: ReactNode; children: ReactNode }) {
  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border bg-card">
      <div className="flex items-center justify-between gap-3 border-b p-4">
        <div className="min-w-0">
          <h1 className="text-base font-semibold">{title}</h1>
          <p className="text-sm text-muted-foreground">{text}</p>
        </div>
        {action}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </section>
  );
}

export const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
