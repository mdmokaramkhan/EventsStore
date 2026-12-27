"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { PersonRef } from "@/lib/journeys";

export interface OpenPerson extends PersonRef {
  /** Set when a device ID led to its user. */
  viaDevice?: string | null;
  /** The screen to go back to; without it, the search on Journeys. */
  from?: { label: string; href: string };
  /** Goes up on every open, so the same person opened again is loaded afresh. */
  turn?: number;
}

const JourneyContext = createContext<{
  person: OpenPerson | null;
  setPerson: (person: OpenPerson | null) => void;
  /** Shows a person's timeline from any page. */
  openPerson: (person: OpenPerson) => void;
} | null>(null);

/** Sits inside AuthGate, so the person is forgotten when the account changes. */
export function JourneyProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [person, setPerson] = useState<OpenPerson | null>(null);
  const openPerson = (next: OpenPerson) => {
    setPerson({ ...next, turn: (person?.turn ?? 0) + 1 });
    router.push("/journeys");
  };
  return <JourneyContext.Provider value={{ person, setPerson, openPerson }}>{children}</JourneyContext.Provider>;
}

export function useJourney() {
  const journey = useContext(JourneyContext);
  if (!journey) throw new Error("useJourney needs JourneyProvider");
  return journey;
}
