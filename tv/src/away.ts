export const LONG_AWAY_MS = 12 * 60 * 60 * 1000;
const TICK_MS = 60_000;

/**
 * Calls `onBack` when the app is used again after at least `longMs` away: hidden,
 * or frozen by the TV without being hidden, which shows as a jump in the clock.
 * `shown` is false when the jump came while the app stayed on screen, which a
 * change of the TV's clock looks the same as.
 */
export function watchAway(
  onBack: (shown: boolean) => void,
  longMs = LONG_AWAY_MS,
  now: () => number = () => Date.now(),
): () => void {
  let lastSeen = now();
  const check = (shown: boolean) => {
    if (document.visibilityState === "hidden") return;
    const away = now() - lastSeen;
    lastSeen = now();
    if (away >= longMs) onBack(shown);
  };
  const tick = window.setInterval(() => check(false), TICK_MS);
  const onVisibility = () => check(true);
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    window.clearInterval(tick);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}

/** Resolves once `ping` succeeds, trying again every `everyMs`; false if it never does. */
export async function whenReachable(ping: () => Promise<unknown>, tries = 20, everyMs = 15_000): Promise<boolean> {
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      await ping();
      return true;
    } catch {
      await new Promise((resolve) => window.setTimeout(resolve, everyMs));
    }
  }
  return false;
}
