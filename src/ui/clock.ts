const TICK_MS = 30_000;

/** Runs `tick` about as often as the words of `agoLabel` change, and as the window is seen again:
 * timers sleep while it is not. For what lasts as long as the page. */
export function onClock(tick: () => void): void {
  const seen = () => {
    if (!document.hidden) tick();
  };
  setInterval(seen, TICK_MS);
  document.addEventListener("visibilitychange", seen);
}
