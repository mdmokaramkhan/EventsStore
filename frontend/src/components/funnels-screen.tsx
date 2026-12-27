"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { FunnelBuilder } from "@/components/funnel-builder";
import { ConfirmDialog, NameDialog } from "@/components/funnel-dialogs";
import { Shell } from "@/components/shell";
import { EmptyState, ErrorAlert, ListCard, ListSkeleton, RecordList, shortDate, useLoad, type ListRow } from "@/components/shared";
import { api, ApiError, errorMessage } from "@/lib/events";
import { funnelApi, type Funnel } from "@/lib/funnels";

type View = { kind: "list" } | { kind: "builder"; funnel: Funnel | null } | { kind: "gone" };

/** The list of saved funnels, and the builder for one of them. */
export function FunnelsScreen() {
  const [view, setView] = useState<View>({ kind: "list" });
  const toList = () => setView({ kind: "list" });

  if (view.kind === "builder")
    return <FunnelBuilder key={view.funnel?.id ?? "new"} funnel={view.funnel} onBack={toList} onGone={() => setView({ kind: "gone" })} />;

  if (view.kind === "gone")
    return (
      <Shell tab="Funnels" error={null} connected onCurrentTab={toList}>
        <main className="flex min-h-0 flex-1 flex-col p-3">
          <section className="rounded-lg border bg-card">
            <EmptyState
              icon
              title="This funnel is not available"
              text="It was deleted, or its app now belongs to someone else."
              action={<Button onClick={toList}>Back to funnels</Button>}
            />
          </section>
        </main>
      </Shell>
    );

  return <FunnelList onOpen={(funnel) => setView({ kind: "builder", funnel })} onGone={() => setView({ kind: "gone" })} />;
}

function FunnelList({ onOpen, onGone }: { onOpen: (funnel: Funnel | null) => void; onGone: () => void }) {
  const { data: funnels, error: listError, reload } = useLoad(funnelApi.list);
  const { data: apps, error: appsError, reload: reloadApps } = useLoad(api.apps);
  const [dialog, setDialog] = useState<{ kind: "rename" | "delete"; funnel: Funnel } | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => setDialog(null);
  const error = listError ?? appsError;
  const hasApps = !!apps?.some((a) => a.mine);

  async function open(id: string) {
    setBusy(true);
    try {
      onOpen(await funnelApi.get(id));
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) onGone();
      else toast.error(errorMessage(e as Error));
    } finally {
      setBusy(false);
    }
  }

  async function rename(funnel: Funnel, name: string) {
    // The settings are read again, so a rename never puts back older ones.
    try {
      const fresh = await funnelApi.get(funnel.id);
      await funnelApi.update(funnel.id, name, fresh);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return onGone();
      throw e;
    }
    toast.success("Funnel renamed");
    close();
    reload();
  }

  async function remove(funnel: Funnel) {
    setBusy(true);
    try {
      await funnelApi.remove(funnel.id);
      toast.success(`Funnel ${funnel.name} deleted`);
      reload();
    } catch (e) {
      toast.error(errorMessage(e as Error));
      if (e instanceof ApiError && e.status === 404) reload();
    } finally {
      close();
      setBusy(false);
    }
  }

  const rows: ListRow[] = (funnels ?? []).map((f) => ({
    id: f.id,
    name: f.name,
    tag: null,
    meta: `${f.appName} · ${f.steps.length} steps · changed ${shortDate(f.updatedAt)}`,
    cells: [
      <span key="name" className="font-medium" title={f.name}>
        {f.name}
      </span>,
      f.appName,
      String(f.steps.length),
      shortDate(f.updatedAt),
    ],
    actions: (
      <>
        <Button variant="outline" size="sm" disabled={busy} aria-label={`Open ${f.name}`} onClick={() => void open(f.id)}>
          Open
        </Button>
        <Button variant="outline" size="sm" aria-label={`Rename ${f.name}`} onClick={() => setDialog({ kind: "rename", funnel: f })}>
          Rename
        </Button>
        <Button variant="destructive" size="sm" aria-label={`Delete ${f.name}`} onClick={() => setDialog({ kind: "delete", funnel: f })}>
          <Trash2 /> Delete
        </Button>
      </>
    ),
  }));

  const newButton = (
    <Button disabled={!hasApps || !funnels} onClick={() => onOpen(null)}>
      <Plus /> New funnel
    </Button>
  );

  return (
    <Shell tab="Funnels" error={error} connected={!!funnels}>
      <main className="flex min-h-0 flex-1 flex-col gap-3 p-3">
        {error && (
          <ErrorAlert
            onRetry={() => {
              reload();
              reloadApps();
            }}
          >
            {errorMessage(error)}
          </ErrorAlert>
        )}
        <ListCard title="Funnels" text="See where people drop off between steps." action={newButton}>
          {!funnels || !apps ? (
            error ? <EmptyState title="Funnels could not be loaded." /> : <ListSkeleton rows={3} />
          ) : funnels.length ? (
            <RecordList heads={["Name", "App", "Steps", "Changed"]} rows={rows} />
          ) : hasApps ? (
            <EmptyState icon title="No funnels yet" text="Pick the steps people should take and see where they stop." action={newButton} />
          ) : (
            <EmptyState
              icon
              title="No apps yet"
              text="A funnel is built from one app's events. Add an app first."
              action={
                <Link href="/apps" className={buttonVariants()}>
                  <Plus /> Add app
                </Link>
              }
            />
          )}
        </ListCard>
      </main>

      {dialog?.kind === "rename" && (
        <NameDialog title="Rename funnel" button="Rename" initial={dialog.funnel.name} onClose={close} onSubmit={(name) => rename(dialog.funnel, name)} />
      )}
      {dialog?.kind === "delete" && (
        <ConfirmDialog
          title={`Delete the funnel ${dialog.funnel.name}?`}
          text="The saved funnel is deleted for good. Events are not touched."
          button={busy ? "Deleting…" : "Delete funnel"}
          busy={busy}
          onClose={close}
          onConfirm={() => void remove(dialog.funnel)}
        />
      )}
    </Shell>
  );
}
