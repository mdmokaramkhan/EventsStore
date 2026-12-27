const WINDOW_MS = 15 * 60_000;
const MAX_TRIES = 10;

/** Wrong sign-in tries per email and address. In memory, so a restart clears it. */
export class LoginLimit {
  private readonly tries = new Map<string, number[]>();

  /**
   * False when the limit is reached. Otherwise the try is counted at once, so
   * tries sent together can't all pass; `succeeded` takes the count back.
   */
  allow(key: string, now = Date.now()): boolean {
    const recent = (this.tries.get(key) ?? []).filter((t) => t > now - WINDOW_MS);
    if (recent.length >= MAX_TRIES) return false;
    if (this.tries.size > 10_000) this.prune(now);
    this.tries.set(key, [...recent, now]);
    return true;
  }

  succeeded(key: string) {
    this.tries.delete(key);
  }

  private prune(now: number) {
    for (const [key, times] of this.tries) if (times.at(-1)! <= now - WINDOW_MS) this.tries.delete(key);
  }
}
