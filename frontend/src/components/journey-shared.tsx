"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { useJourney } from "@/components/journey-context";
import { EmptyState, useLoad } from "@/components/shared";
import { api, errorMessage, type StoredEvent } from "@/lib/events";
import { journeyApi } from "@/lib/journeys";

/** Opens the person an event belongs to: its user, or else whoever its device is. */
export function ViewJourney({ event }: { event: StoredEvent }) {
  const { openPerson } = useJourney();
  const [finding, setFinding] = useState(false);
  const asked = useRef(0);
  // A late answer must not move someone who has closed the row or left the page.
  useEffect(
    () => () => {
      asked.current++;
      setFinding(false);
    },
    [],
  );
  const { appId, userId, deviceId } = event;
  const from = { label: "Events", href: "/" };

  async function open() {
    if (userId) return openPerson({ appId, kind: "user", id: userId, from });
    const turn = ++asked.current;
    setFinding(true);
    try {
      const { matches } = await journeyApi.find(appId, deviceId!);
      if (turn !== asked.current) return;
      const match = matches.find((m) => m.viaDevice === deviceId || m.kind === "device") ?? matches.find((m) => m.id === deviceId);
      if (match) openPerson({ appId, kind: match.kind, id: match.id, viaDevice: match.viaDevice, from });
      else toast.error("No one with this ID");
    } catch (e) {
      if (turn === asked.current) toast.error(errorMessage(e as Error));
    }
    if (turn === asked.current) setFinding(false);
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" size="sm" disabled={finding || !(userId || deviceId)} onClick={() => void open()}>
        {finding ? "Finding…" : "View this person's journey"}
      </Button>
      {!userId && !deviceId && (
        <span className="text-xs text-muted-foreground">This event has no user ID or device ID, so it belongs to nobody.</span>
      )}
    </div>
  );
}

export function Need({ title, text, action }: { title: string; text?: string; action?: ReactNode }) {
  return (
    <section className="shrink-0 rounded-lg border bg-card">
      <EmptyState icon title={title} text={text} action={action} />
    </section>
  );
}

export const addAppLink = (
  <Link href="/apps" className={buttonVariants()}>
    <Plus /> Add app
  </Link>
);

/** The apps I own, and the chosen one while it is still mine. */
export function useMyApps(chosen: string) {
  const { data: apps, error, reload } = useLoad(api.apps);
  const mine = (apps ?? []).filter((a) => a.mine);
  const app = mine.find((a) => a.id === chosen);
  return { apps, mine, app, appId: app?.id ?? "", items: mine.map((a) => ({ value: a.id, label: a.name })), error, reload };
}

const format = (options: Intl.DateTimeFormatOptions) => {
  const formatter = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour12: true, ...options });
  return (iso: string) => formatter.format(new Date(iso));
};
export const indiaTime = {
  day: format({ day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }),
  clock: format({ hour: "numeric", minute: "2-digit", second: "2-digit" }),
};
