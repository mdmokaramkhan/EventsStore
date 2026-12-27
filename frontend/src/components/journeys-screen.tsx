"use client";

import { useCallback, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useJourney } from "@/components/journey-context";
import { addAppLink, indiaTime, Need, useMyApps } from "@/components/journey-shared";
import { PathsView } from "@/components/paths-view";
import { PersonView } from "@/components/person-view";
import { Shell } from "@/components/shell";
import { ErrorAlert, Field, ListSkeleton, useLoad } from "@/components/shared";
import { ApiError, errorMessage, isOffline } from "@/lib/events";
import { funnelApi } from "@/lib/funnels";
import { journeyApi, type PersonMatch } from "@/lib/journeys";

export type JourneyTab = "people" | "paths";

export function JourneysScreen() {
  const { person, setPerson } = useJourney();
  const [tab, setTab] = useState<JourneyTab>("people");

  const toggle = <Switch tab={tab} onChange={setTab} />;
  const view = person ? "person" : tab;
  // People and Paths stay mounted, so each keeps what was typed and found.
  return (
    <>
      <div className={view === "people" ? "contents" : "hidden"}>
        <People toggle={toggle} />
      </div>
      <div className={view === "paths" ? "contents" : "hidden"}>
        <PathsView toggle={toggle} shown={view === "paths"} />
      </div>
      {person && (
        <PersonView
          key={`${person.turn} ${person.appId} ${person.kind} ${person.id}`}
          who={person}
          onPeople={() => {
            setTab("people");
            setPerson(null);
          }}
        />
      )}
    </>
  );
}

function Switch({ tab, onChange }: { tab: JourneyTab; onChange: (tab: JourneyTab) => void }) {
  return (
    <div role="group" aria-label="View" className="inline-flex gap-0.5 self-start rounded-lg bg-muted p-0.5">
      {(["people", "paths"] as const).map((t) => (
        <Button key={t} variant={t === tab ? "outline" : "ghost"} size="sm" aria-pressed={t === tab} onClick={() => onChange(t)}>
          {t === "people" ? "People" : "Paths"}
        </Button>
      ))}
    </div>
  );
}

type Found = { id: string; matches?: PersonMatch[]; error?: Error };

function People({ toggle }: { toggle: ReactNode }) {
  const { openPerson } = useJourney();
  const [chosen, setChosen] = useState("");
  const [text, setText] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef(0); // a slower, older answer is ignored
  const { apps, mine, app, appId, items, error: appsError, reload } = useMyApps(chosen);

  // To say at once when the app has nothing to search.
  const loadNames = useCallback(async (signal: AbortSignal) => (appId ? { appId, list: await funnelApi.eventNames(appId, signal) } : null), [appId]);
  const namesLoad = useLoad(loadNames);
  const noEvents = !!appId && namesLoad.data?.appId === appId && !namesLoad.data.list.length;

  function forget() {
    latest.current++;
    setBusy(false);
    setFound(null);
  }

  const canOpen = (m: PersonMatch) => !!m.lastEventAt || m.users.length > 0;
  const open = (m: PersonMatch) => openPerson({ appId, kind: m.kind, id: m.id, viaDevice: m.viaDevice });

  async function find(e?: FormEvent) {
    e?.preventDefault();
    const id = text.trim();
    if (!appId || !id) return;
    const request = ++latest.current;
    setBusy(true);
    setFound(null);
    try {
      const { matches } = await journeyApi.find(appId, id);
      if (request !== latest.current) return;
      setFound({ id, matches });
      if (matches.length === 1 && canOpen(matches[0])) open(matches[0]);
    } catch (error) {
      if (request !== latest.current) return;
      setFound({ id, error: error as Error });
      if (error instanceof ApiError && error.message === "Unknown appId") reload();
    }
    setBusy(false);
  }

  const failed = found?.error;
  const namesError = namesLoad.error && (isOffline(namesLoad.error) ? namesLoad.error : new Error("Event names could not be loaded."));
  const loadError = (failed && isOffline(failed) ? failed : undefined) ?? appsError ?? namesError;

  let below;
  if (loadError && isOffline(loadError)) below = <Need title="People could not be loaded." />;
  else if (apps && !mine.length) below = <Need title="No apps yet" text="Add an app and send events first." action={addAppLink} />;
  else if (!appId) below = <Need title="Choose an app first" text="Each person belongs to one app." />;
  else if (noEvents) below = <Need title={`${app!.name} has no events yet`} text="Send events with this app's key, then come back." />;
  else if (busy)
    below = (
      <section className="shrink-0 rounded-lg border bg-card">
        <ListSkeleton rows={3} />
      </section>
    );
  else if (failed) below = <ErrorAlert onRetry={() => void find()}>{errorMessage(failed)}</ErrorAlert>;
  else if (!found?.matches)
    below = <Need title="Find a person" text={'Type a user ID or device ID, or open a person from Events or from "See who dropped".'} />;
  else if (!found.matches.length)
    below = <Need title="No one with this ID" text={`Nothing for "${found.id}" in ${app!.name}. Type the whole ID, with the same capitals.`} />;
  else if (found.matches.length === 1 && !canOpen(found.matches[0]))
    below = <Need title="No events in the last 90 days" text="This person was seen before, but their events are deleted." />;
  else
    below = (
      <section className="shrink-0 rounded-lg border bg-card text-sm">
        <h2 className="border-b p-4 font-medium break-words">
          {found.matches.length === 1 ? "Found" : `Two people match ${found.id}`}
        </h2>
        <ul>
          {found.matches.map((m) => (
            <li key={`${m.kind} ${m.id}`} className="flex flex-col gap-2 border-b px-4 py-3 last:border-b-0">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate font-mono text-xs" title={m.id}>
                  {m.id}
                </span>
                <Badge variant="secondary">{m.kind === "user" ? "User" : "Device only"}</Badge>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">
                  {m.viaDevice && "Found by device ID · "}
                  {m.lastEventAt ? `Last event ${indiaTime.day(m.lastEventAt)}` : "No events in the last 90 days"}
                </span>
                <Button variant="outline" size="sm" disabled={!canOpen(m)} aria-label={`Open ${m.kind} ${m.id}`} onClick={() => open(m)}>
                  Open
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </section>
    );

  return (
    <Shell tab="Journeys" error={loadError} connected={!!apps}>
      <main className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3">
        {loadError && (
          <ErrorAlert
            onRetry={() => {
              reload();
              namesLoad.reload();
              if (failed) void find();
            }}
          >
            {errorMessage(loadError)}
          </ErrorAlert>
        )}

        <div className="flex shrink-0 flex-col gap-3 rounded-lg border bg-card p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {toggle}
            <span className="text-xs text-muted-foreground">Events of the last 90 days. Times are India time.</span>
          </div>
          <form onSubmit={find} className="flex flex-wrap items-end gap-2">
            <div className="w-full sm:w-56">
              <Field id="journey-app" label="App">
                <Select
                  items={items}
                  value={appId || null}
                  onValueChange={(v) => {
                    setChosen(v ?? "");
                    forget();
                  }}
                >
                  <SelectTrigger id="journey-app" className="w-full" disabled={!mine.length}>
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
            </div>
            <div className="w-full sm:max-w-md sm:flex-1">
              <Field id="journey-id" label="User ID or device ID">
                <Input
                  id="journey-id"
                  value={text}
                  maxLength={200}
                  autoComplete="off"
                  spellCheck={false}
                  disabled={!appId}
                  placeholder={appId ? "Type the whole ID" : "Choose an app first"}
                  onChange={(e) => {
                    setText(e.target.value);
                    forget();
                  }}
                />
              </Field>
            </div>
            <Button type="submit" className="w-full sm:w-auto" disabled={!appId || !text.trim() || busy}>
              <Search /> {busy ? "Finding…" : "Find"}
            </Button>
          </form>
        </div>

        {below}
      </main>
    </Shell>
  );
}
