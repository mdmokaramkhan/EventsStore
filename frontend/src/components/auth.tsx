"use client";

import { createContext, useCallback, useContext, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ErrorAlert, Field, Logo } from "@/components/shared";
import { api, ApiError, currentAccount, errorMessage, onAccountChanged, onSignedOut, setAccount, type Me } from "@/lib/events";

const AuthContext = createContext<{ me: Me; signOut: () => Promise<void> } | null>(null);

export function useAuth() {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error("useAuth needs AuthGate");
  return auth;
}

type Session =
  | { state: "checking" }
  | { state: "in"; me: Me }
  | { state: "out"; notice?: string }
  | { state: "unknown"; error: Error }; // could not ask; the cookie may still be good

const SIGNED_OUT = "You were signed out. Sign in again.";
const CHANNEL = "es-session";

/** Tells the other tabs who is signed in now. */
function announce(id: string | null) {
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(id);
  channel.close();
}

/** Shows the pages only to someone who is signed in, and the sign-in screen otherwise. */
export function AuthGate({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [session, setSession] = useState<Session>({ state: "checking" });
  const [check, setCheck] = useState<{ tick: number; notice?: string }>({ tick: 0 });

  // The account is set at once, not on the next render, so nothing can be sent in between.
  const show = useCallback((next: Session) => {
    setAccount(next.state === "in" ? next.me.id : null);
    setSession(next);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    api.me(controller.signal).then(
      (me) => {
        if (!controller.signal.aborted) show({ state: "in", me });
      },
      (error: Error) => {
        if (controller.signal.aborted) return;
        show(error instanceof ApiError && error.status === 401 ? { state: "out", notice: check.notice } : { state: "unknown", error });
      },
    );
    return () => controller.abort();
  }, [check, show]);

  useEffect(() => onSignedOut(() => show({ state: "out", notice: SIGNED_OUT })), [show]);

  useEffect(() => {
    // Takes the pages down, with their data and open dialogs, and asks again who this is.
    function reload() {
      toast.dismiss();
      show({ state: "checking" });
      setCheck((c) => ({ tick: c.tick + 1, notice: SIGNED_OUT }));
    }
    function recheck() {
      const shown = currentAccount();
      if (!shown || document.visibilityState !== "visible") return;
      api.me().then(
        (me) => {
          if (currentAccount() === shown && me.id !== shown) reload();
        },
        (error: Error) => {
          // Offline says nothing about the account; every change asks again anyway.
          if (currentAccount() === shown && error instanceof ApiError && error.status === 401) show({ state: "out", notice: SIGNED_OUT });
        },
      );
    }
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = ({ data }) => {
      if (data !== currentAccount()) reload();
    };
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", recheck);
    const stop = onAccountChanged(reload);
    return () => {
      channel.close();
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", recheck);
      stop();
    };
  }, [show]);

  async function signOut() {
    try {
      await api.logout();
      router.replace("/");
      show({ state: "out" });
      announce(null);
    } catch (e) {
      toast.error(errorMessage(e as Error));
    }
  }

  if (session.state === "checking")
    return <div className="flex h-dvh items-center justify-center text-sm text-muted-foreground">Loading…</div>;

  // The key drops everything the pages kept when another person signs in.
  if (session.state === "in")
    return (
      <AuthContext.Provider key={session.me.id} value={{ me: session.me, signOut }}>
        {children}
      </AuthContext.Provider>
    );

  return (
    <SignIn
      notice={session.state === "out" ? session.notice : undefined}
      loadError={session.state === "unknown" ? session.error : undefined}
      onRetry={() => setCheck((c) => ({ tick: c.tick + 1 }))}
      onSignedIn={(me) => {
        show({ state: "in", me });
        announce(me.id);
      }}
    />
  );
}

function SignIn({ notice, loadError, onRetry, onSignedIn }: { notice?: string; loadError?: Error; onRetry: () => void; onSignedIn: (me: Me) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [failure, setFailure] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const wrong = failure instanceof ApiError && failure.status === 401;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const address = email.trim();
    const found = {
      email: !address ? "Enter your email." : !/^[^@\s]+@gmail\.com$/i.test(address) ? "Enter a Gmail address." : undefined,
      password: password ? undefined : "Enter your password.",
    };
    setErrors(found);
    setFailure(null);
    if (found.email || found.password) return;
    setBusy(true);
    try {
      onSignedIn(await api.login(address, password));
    } catch (error) {
      setFailure(error as Error);
      setBusy(false);
    }
  }

  return (
    <main className="flex h-dvh overflow-auto bg-muted/30 p-4">
      <form noValidate onSubmit={submit} className="m-auto flex w-full max-w-[360px] flex-col gap-3.5 rounded-lg border bg-card p-6 text-sm">
        <Logo />
        <div>
          <h1 className="text-base font-semibold">Sign in</h1>
          <p className="text-muted-foreground">Use the account your admin gave you.</p>
        </div>
        {failure ? (
          <ErrorAlert>{errorMessage(failure)}</ErrorAlert>
        ) : loadError ? (
          <ErrorAlert onRetry={onRetry}>{errorMessage(loadError)}</ErrorAlert>
        ) : (
          notice && <ErrorAlert>{notice}</ErrorAlert>
        )}
        <Field id="email" label="Email" error={errors.email}>
          <Input
            id="email"
            type="email"
            autoComplete="username"
            placeholder="you@gmail.com"
            value={email}
            aria-invalid={!!errors.email || wrong}
            aria-describedby="email-note"
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field id="password" label="Password" error={errors.password}>
          <div className="relative">
            <Input
              id="password"
              type={show ? "text" : "password"}
              className="pr-14"
              autoComplete="current-password"
              placeholder="Password"
              maxLength={200}
              value={password}
              aria-invalid={!!errors.password || wrong}
              aria-describedby="password-note"
              onChange={(e) => setPassword(e.target.value)}
            />
            <Button type="button" variant="ghost" size="xs" className="absolute top-1 right-1" aria-pressed={show} onClick={() => setShow((s) => !s)}>
              {show ? "Hide" : "Show"}
            </Button>
          </div>
        </Field>
        <Button type="submit" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </Button>
        <p className="text-xs text-muted-foreground">Forgot your password? Ask your admin to set a new one.</p>
      </form>
    </main>
  );
}
