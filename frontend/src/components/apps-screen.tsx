"use client";

import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/components/auth";
import { Shell } from "@/components/shell";
import { CopyValue, EmptyState, ErrorAlert, Field, ListCard, ListSkeleton, RecordList, shortDate, useLoad, type ListRow } from "@/components/shared";
import { api, ApiError, errorMessage, type App, type AppKey } from "@/lib/events";

type Open =
  | { kind: "add" }
  | { kind: "key"; result: AppKey }
  | { kind: "newKey" | "revoke" | "assign"; app: App };

export function AppsScreen() {
  const { me } = useAuth();
  const { data: apps, error, reload } = useLoad(api.apps);
  const [open, setOpen] = useState<Open | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => setOpen(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
      reload();
    } catch (e) {
      toast.error(errorMessage(e as Error));
      close();
      // It was revoked, moved or removed meanwhile.
      if (e instanceof ApiError && e.status === 404) reload();
    } finally {
      setBusy(false);
    }
  }

  const makeKey = (app: App) => run(async () => setOpen({ kind: "key", result: await api.newKey(app.id) }));

  const revoke = (app: App) =>
    run(async () => {
      await api.revokeKey(app.id);
      toast.success(`Key of ${app.name} revoked`);
      close();
    });

  const rows: ListRow[] = (apps ?? []).map((app) => {
    const isDefault = app.key === "none";
    const tag = isDefault ? (
      <Badge variant="outline">No key</Badge>
    ) : app.key === "revoked" ? (
      <Badge variant="destructive">Revoked</Badge>
    ) : (
      <Badge variant="secondary">Active</Badge>
    );
    const created = shortDate(app.createdAt);
    const about = isDefault ? "Events sent without a key" : `Created ${created}`;
    return {
      id: app.id,
      name: app.name,
      tag,
      meta: me.isAdmin ? `${app.ownerEmail} · ${about}` : about,
      cells: me.isAdmin ? [app.name, app.ownerEmail, tag, created] : [app.name, tag, created],
      hint: "Events sent without a key. Stays with the admin.",
      actions: isDefault ? undefined : (
        <>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            aria-label={`New key for ${app.name}`}
            // A revoked key has nothing left to break, so it needs no question.
            onClick={() => (app.key === "revoked" ? void makeKey(app) : setOpen({ kind: "newKey", app }))}
          >
            New key
          </Button>
          {app.key === "active" && (
            <Button variant="destructive" size="sm" aria-label={`Revoke the key of ${app.name}`} onClick={() => setOpen({ kind: "revoke", app })}>
              Revoke
            </Button>
          )}
          {me.isAdmin && (
            <Button variant="outline" size="sm" aria-label={`Assign ${app.name}`} onClick={() => setOpen({ kind: "assign", app })}>
              Assign
            </Button>
          )}
        </>
      ),
    };
  });

  const addButton = (
    <Button disabled={!apps} onClick={() => setOpen({ kind: "add" })}>
      <Plus /> Add app
    </Button>
  );

  return (
    <Shell tab="Apps" error={error} connected={!!apps}>
      <main className="flex min-h-0 flex-1 flex-col gap-3 p-3">
        {error && <ErrorAlert onRetry={reload}>{errorMessage(error)}</ErrorAlert>}
        <ListCard
          title="Apps"
          text={me.isAdmin ? "All apps. You see events only for your own apps and Default." : "Each app sends events with its own key."}
          action={addButton}
        >
          {!apps ? (
            error ? <EmptyState title="Apps could not be loaded." /> : <ListSkeleton rows={3} />
          ) : apps.length === 0 ? (
            <EmptyState icon title="No apps yet" text="Add an app to get a key, then send events with it." action={addButton} />
          ) : (
            <RecordList heads={me.isAdmin ? ["Name", "Owner", "Key", "Created"] : ["Name", "Key", "Created"]} rows={rows} />
          )}
        </ListCard>
      </main>

      {open?.kind === "add" && (
        <AddApp
          onClose={close}
          onAdded={(result) => {
            setOpen({ kind: "key", result });
            reload();
          }}
        />
      )}

      {open?.kind === "key" && (
        // The key can't be shown again, so a click outside must not lose it.
        <Dialog open disablePointerDismissal onOpenChange={(o) => !o && close()}>
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle className="break-words">Key for {open.result.app.name}</DialogTitle>
              <DialogDescription>Copy it now. It can&apos;t be shown again. If you lose it, make a new key.</DialogDescription>
            </DialogHeader>
            <CopyValue label="Key" value={open.result.key} />
            <p className="text-xs text-muted-foreground">
              Send it in the <code className="font-mono">x-app-key</code> header.
            </p>
            <DialogFooter>
              <Button onClick={close}>I&apos;ve saved it</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {(open?.kind === "newKey" || open?.kind === "revoke") && (
        <Dialog open onOpenChange={(o) => !o && !busy && close()}>
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle className="break-words">
                {open.kind === "newKey" ? `Make a new key for ${open.app.name}?` : `Revoke the key of ${open.app.name}?`}
              </DialogTitle>
              <DialogDescription>
                {open.kind === "newKey"
                  ? "The current key stops working at once. Events sent with it are rejected until your app uses the new one."
                  : "The app can't send events until you make a new key. Stored events are kept."}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={close}>
                Cancel
              </Button>
              <Button variant="destructive" disabled={busy} onClick={() => void (open.kind === "newKey" ? makeKey(open.app) : revoke(open.app))}>
                {open.kind === "newKey" ? (busy ? "Making…" : "Make new key") : busy ? "Revoking…" : "Revoke key"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {open?.kind === "assign" && (
        <AssignApp
          app={open.app}
          onClose={close}
          onDone={() => {
            close();
            reload();
          }}
        />
      )}
    </Shell>
  );
}

function AddApp({ onClose, onAdded }: { onClose: () => void; onAdded: (result: AppKey) => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(undefined);
    try {
      onAdded(await api.addApp(name.trim()));
    } catch (err) {
      const failed = err as Error;
      if (failed instanceof ApiError && (failed.status === 400 || failed.status === 409)) setError(failed.message);
      else toast.error(errorMessage(failed));
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Add app</DialogTitle>
        </DialogHeader>
        <form noValidate onSubmit={submit} className="flex min-w-0 flex-col gap-4">
          <Field id="app-name" label="Name" error={error}>
            <Input
              id="app-name"
              placeholder="Name your app"
              maxLength={200}
              value={name}
              aria-invalid={!!error}
              aria-describedby="app-name-note"
              onChange={(e) => {
                setName(e.target.value);
                setError(undefined);
              }}
            />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !name.trim()}>
              {busy ? "Adding…" : "Add app"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AssignApp({ app, onClose, onDone }: { app: App; onClose: () => void; onDone: () => void }) {
  const { me } = useAuth();
  const { data: users, error: loadError } = useLoad(api.users);
  const [ownerId, setOwnerId] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const choices = (users ?? []).filter((u) => !u.disabled && u.id !== app.ownerId).map((u) => ({ value: u.id, label: u.email }));
  const email = choices.find((c) => c.value === ownerId)?.label;
  const effect =
    ownerId === me.id
      ? "The app and its past events move to you."
      : app.mine
        ? "The app and its past events move to this user. You stop seeing its events."
        : `The app and its past events move to this user. ${app.ownerEmail} stops seeing its events.`;

  async function assign() {
    setBusy(true);
    try {
      await api.assignApp(app.id, ownerId);
      toast.success(`${app.name} moved to ${email}`);
      onDone();
    } catch (e) {
      const failed = e as Error;
      if (failed instanceof ApiError && (failed.status === 400 || failed.status === 409)) setError(failed.message);
      else {
        toast.error(errorMessage(failed));
        if (failed instanceof ApiError && failed.status === 404) onDone();
      }
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="break-words">Assign {app.name}</DialogTitle>
        </DialogHeader>
        <Field id="owner" label="New owner" error={error ?? (loadError && errorMessage(loadError))}>
          <Select
            items={choices}
            value={ownerId || null}
            onValueChange={(v) => {
              setOwnerId(v ?? "");
              setError(undefined);
            }}
          >
            <SelectTrigger id="owner" className="w-full" disabled={!users}>
              <SelectValue placeholder={users ? "Choose a user" : loadError ? "Users could not be loaded" : "Loading users…"} />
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
        <DialogDescription className="break-words">{effect} The key keeps working.</DialogDescription>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || !ownerId || !!error} onClick={() => void assign()}>
            {busy ? "Assigning…" : "Assign"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
