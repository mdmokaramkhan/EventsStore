"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useAuth } from "@/components/auth";
import { Logo } from "@/components/shared";
import { isOffline } from "@/lib/events";

const TABS = [
  { name: "Events", href: "/" },
  { name: "Funnels", href: "/funnels" },
  { name: "Journeys", href: "/journeys" },
  { name: "Apps", href: "/apps" },
  { name: "Users", href: "/users", admin: true },
] as const;

/** The header every page shares. Below `lg` the links move to a second row. */
export function Shell({ tab, error, connected, actions, onLeave, onCurrentTab, children }: {
  tab: (typeof TABS)[number]["name"];
  error: Error | null | undefined;
  connected: boolean;
  actions?: ReactNode;
  /** Set while there is unsaved work: it decides whether `go` happens. */
  onLeave?: (go: () => void) => void;
  /** For a page with views of its own: its link goes back to the first one. */
  onCurrentTab?: () => void;
  children: ReactNode;
}) {
  const { me, signOut } = useAuth();
  const router = useRouter();
  const state = error ? (isOffline(error) ? "Offline" : "Error") : connected ? "Connected" : "Connecting…";

  return (
    <div className="flex h-dvh flex-col bg-muted/30">
      <header className="flex shrink-0 flex-wrap items-center border-b bg-background lg:flex-nowrap">
        <div className="order-1 flex h-14 items-center pl-4">
          <Logo />
        </div>
        <nav className="order-3 flex w-full items-center gap-1 border-t px-3 py-2 max-sm:px-2 lg:order-2 lg:w-auto lg:border-0 lg:px-4">
          <span
            className={`order-2 ml-auto inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs whitespace-nowrap lg:order-1 lg:mr-2 lg:ml-0 ${
              error ? "text-destructive" : "text-muted-foreground"
            }`}
          >
            <span className={`size-1.5 rounded-full ${error ? "bg-destructive" : connected ? "bg-emerald-500" : "bg-muted-foreground"}`} />
            {/* The tabs don't fit a phone beside the word. */}
            <span className="max-sm:sr-only">{state}</span>
          </span>
          <div className="order-1 flex gap-1 lg:order-2">
            {TABS.filter((t) => !("admin" in t) || me.isAdmin).map((t) => (
              <Link
                key={t.name}
                href={t.href}
                aria-current={t.name === tab ? "page" : undefined}
                onNavigate={(e) => {
                  if (!onLeave) {
                    if (t.name === tab) onCurrentTab?.();
                    return;
                  }
                  e.preventDefault();
                  onLeave(() => router.push(t.href));
                }}
                className="inline-flex h-7 items-center rounded-lg px-2.5 max-sm:px-1.5 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=page]:bg-muted aria-[current=page]:text-foreground"
              >
                {t.name}
              </Link>
            ))}
          </div>
        </nav>
        <div className="order-2 ml-auto flex h-14 min-w-0 items-center gap-2 pr-4 lg:order-3">
          {actions}
          <Menu>
            <MenuTrigger render={<Button variant="outline" size="sm" aria-label={`Account of ${me.email}`} />}>
              <span className="sm:hidden">{me.email[0].toUpperCase()}</span>
              <span className="hidden max-w-32 truncate sm:inline md:max-w-56 lg:max-w-36 xl:max-w-56">{me.email}</span>
              <ChevronDown />
            </MenuTrigger>
            <MenuContent>
              <div className="px-2 py-1.5">
                <div className="text-xs text-muted-foreground">Signed in as</div>
                <div className="truncate" title={me.email}>
                  {me.email}
                </div>
              </div>
              <div className="my-1 h-px bg-border" />
              <MenuItem onClick={() => (onLeave ? onLeave(() => void signOut()) : void signOut())}>Sign out</MenuItem>
            </MenuContent>
          </Menu>
        </div>
      </header>
      {children}
    </div>
  );
}
