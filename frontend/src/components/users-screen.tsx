"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/components/auth";
import { Shell } from "@/components/shell";
import { CopyValue, EmptyState, ErrorAlert, Field, ListCard, ListSkeleton, MIN_PASSWORD, NewPasswordField, RecordList, shortDate, useLoad, type ListRow } from "@/components/shared";
import { api, ApiError, errorMessage, type User } from "@/lib/events";

/** Admin only. The API refuses everyone else; this just sends them back. */
export function UsersScreen() {
  const { me } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (!me.isAdmin) router.replace("/");
  }, [me.isAdmin, router]);
  return me.isAdmin ? <Users /> : null;
}

type Open =
  | { kind: "add" }
  | { kind: "created"; email: string; password: string }
  | { kind: "password" | "remove"; user: User };

function Users() {
  const { me } = useAuth();
  const { data: users, error, reload } = useLoad(api.users);
  const [open, setOpen] = useState<Open | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => setOpen(null);

  async function changeAccess(user: User, remove: boolean) {
    setBusy(true);
    try {
      await (remove ? api.removeAccess(user.id) : api.restoreAccess(user.id));
      toast.success(`Access ${remove ? "removed" : "restored"} for ${user.email}`);
      reload();
    } catch (e) {
      toast.error(errorMessage(e as Error));
      if (e instanceof ApiError && e.status === 404) reload();
    } finally {
      close();
      setBusy(false);
    }
  }

  const rows: ListRow[] = (users ?? []).map((u) => {
    const tag = u.isAdmin ? (
      <Badge variant="secondary">Admin</Badge>
    ) : u.disabled ? (
      <Badge variant="destructive">Removed</Badge>
    ) : (
      <Badge variant="secondary">Active</Badge>
    );
    const you = u.id === me.id;
    const created = shortDate(u.createdAt);
    const apps = `${u.appCount} app${u.appCount === 1 ? "" : "s"}`;
    return {
      id: u.id,
      name: u.email,
      tag,
      meta: u.isAdmin ? `${apps}${you ? " · you" : ""} · set in the server's env file` : `${apps} · created ${created}`,
      cells: [
        <span key="email" title={u.email}>
          {u.email} {you && <Badge variant="outline">You</Badge>}
        </span>,
        tag,
        String(u.appCount),
        u.isAdmin ? "—" : created,
      ],
      hint: "Set in the server's env file",
      actions: u.isAdmin ? undefined : u.disabled ? (
        <Button variant="outline" size="sm" disabled={busy} aria-label={`Restore access for ${u.email}`} onClick={() => void changeAccess(u, false)}>
          Restore access
        </Button>
      ) : (
        <>
          <Button variant="outline" size="sm" aria-label={`Set password for ${u.email}`} onClick={() => setOpen({ kind: "password", user: u })}>
            Set password
          </Button>
          <Button variant="destructive" size="sm" aria-label={`Remove access for ${u.email}`} onClick={() => setOpen({ kind: "remove", user: u })}>
            Remove access
          </Button>
        </>
      ),
    };
  });

  const addButton = (
    <Button disabled={!users} onClick={() => setOpen({ kind: "add" })}>
      <Plus /> Add user
    </Button>
  );

  return (
    <Shell tab="Users" error={error} connected={!!users}>
      <main className="flex min-h-0 flex-1 flex-col gap-3 p-3">
        {error && <ErrorAlert onRetry={reload}>{errorMessage(error)}</ErrorAlert>}
        <ListCard title="Users" text="Only you can create accounts." action={addButton}>
          {!users ? (
            error ? <EmptyState title="Users could not be loaded." /> : <ListSkeleton rows={4} />
          ) : (
            <>
              <RecordList heads={["Email", "Access", "Apps", "Created"]} rows={rows} />
              {users.every((u) => u.isAdmin) && (
                <EmptyState title="No users yet" text="Add a user to give someone their own apps and events." action={addButton} />
              )}
            </>
          )}
        </ListCard>
      </main>

      {open?.kind === "add" && (
        <AddUser
          onClose={close}
          onAdded={(email, password) => {
            setOpen({ kind: "created", email, password });
            reload();
          }}
        />
      )}

      {open?.kind === "created" && (
        <Dialog open disablePointerDismissal onOpenChange={(o) => !o && close()}>
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>User created</DialogTitle>
              <DialogDescription className="break-words">Give these to {open.email}. The password is not shown again.</DialogDescription>
            </DialogHeader>
            <CopyValue label="Password" value={open.password} />
            <DialogFooter>
              <Button onClick={close}>Done</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {open?.kind === "password" && <SetPassword user={open.user} onClose={close} />}

      {open?.kind === "remove" && (
        <Dialog open onOpenChange={(o) => !o && !busy && close()}>
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle className="break-words">Remove access for {open.user.email}?</DialogTitle>
              <DialogDescription>
                They are signed out now and can&apos;t sign in. Their apps and events are kept, and the keys keep collecting. You can restore access later.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={close}>
                Cancel
              </Button>
              <Button variant="destructive" disabled={busy} onClick={() => void changeAccess(open.user, true)}>
                {busy ? "Removing…" : "Remove access"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </Shell>
  );
}

const tooShort = `Use at least ${MIN_PASSWORD} characters.`;

function AddUser({ onClose, onAdded }: { onClose: () => void; onAdded: (email: string, password: string) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const address = email.trim().toLowerCase();
    const found = {
      email: /^[^@\s]+@gmail\.com$/.test(address) ? undefined : "Enter a Gmail address.",
      password: password.length >= MIN_PASSWORD ? undefined : tooShort,
    };
    setErrors(found);
    if (found.email || found.password) return;
    setBusy(true);
    try {
      await api.addUser(address, password);
      onAdded(address, password);
    } catch (err) {
      const failed = err as Error;
      if (failed instanceof ApiError && failed.status === 409) setErrors({ email: failed.message });
      else toast.error(errorMessage(failed));
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Add user</DialogTitle>
        </DialogHeader>
        <form noValidate onSubmit={submit} className="flex min-w-0 flex-col gap-4">
          <Field id="user-email" label="Gmail address" error={errors.email}>
            <Input
              id="user-email"
              type="email"
              autoComplete="off"
              placeholder="name@gmail.com"
              value={email}
              aria-invalid={!!errors.email}
              aria-describedby="user-email-note"
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <NewPasswordField
            label="Password"
            value={password}
            onChange={setPassword}
            error={errors.password}
            help="Shown as text, so you can copy it and give it to them."
          />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Creating…" : "Create user"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SetPassword({ user, onClose }: { user: User; onClose: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password.length < MIN_PASSWORD) return setError(tooShort);
    setError(undefined);
    setBusy(true);
    try {
      await api.setPassword(user.id, password);
      toast.success(`Password changed. ${user.email} is signed out everywhere.`);
      onClose();
    } catch (err) {
      const failed = err as Error;
      if (failed instanceof ApiError && failed.status === 400) setError(failed.message);
      else toast.error(errorMessage(failed));
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Set a new password</DialogTitle>
          <DialogDescription className="break-words">For {user.email}. They are signed out everywhere and must use the new one.</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={submit} className="flex min-w-0 flex-col gap-4">
          <NewPasswordField label="New password" value={password} onChange={setPassword} error={error} />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Set password"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
