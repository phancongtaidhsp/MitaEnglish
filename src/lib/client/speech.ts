/**
 * Playing one utterance reliably with the Web Speech API. Mobile browsers need care:
 * - `cancel()` right before `speak()` can silently drop the new utterance, so cancel only when something
 *   is queued, and then wait a moment. When idle, speak at once: iOS only allows speech from the tap itself.
 * - the engine can be left paused after the app was in the background, so resume it first;
 * - an utterance without a reference can be garbage collected before its events fire, so keep the current one.
 */

const AFTER_CANCEL_MS = 80;
/** Speech that has not started by then is reported as failed (voices may load over the network). */
export const START_TIMEOUT_MS = 4000;

interface PlayHandlers {
  onStart: () => void;
  /** Finished, stopped or replaced. */
  onEnd: () => void;
  /** Never started, or the engine reported an error. */
  onFail: () => void;
}

let current: { utterance: SpeechSynthesisUtterance; stop: () => void } | null = null;

/** Play `utterance`, replacing whatever is playing. Returns a function that stops this utterance only. */
export function playUtterance(synth: SpeechSynthesis, utterance: SpeechSynthesisUtterance, handlers: PlayHandlers): () => void {
  const wasBusy = synth.speaking || synth.pending;
  current?.stop();
  if (wasBusy) synth.cancel();

  let settled = false;
  let delay: ReturnType<typeof setTimeout> | undefined;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  const settle = (report: () => void) => {
    if (settled) return;
    settled = true;
    clearTimeout(delay);
    clearTimeout(watchdog);
    if (current?.utterance === utterance) current = null;
    report();
  };
  const stop = () => {
    if (settled) return;
    settle(handlers.onEnd);
    synth.cancel();
  };
  current = { utterance, stop };

  utterance.onstart = () => {
    clearTimeout(watchdog);
    if (!settled) handlers.onStart();
  };
  utterance.onend = () => settle(handlers.onEnd);
  utterance.onerror = (e) => settle(e.error === "canceled" || e.error === "interrupted" ? handlers.onEnd : handlers.onFail);

  const start = () => {
    synth.resume();
    synth.speak(utterance);
    watchdog = setTimeout(() => {
      settle(handlers.onFail);
      synth.cancel();
    }, START_TIMEOUT_MS);
  };
  if (wasBusy) delay = setTimeout(start, AFTER_CANCEL_MS);
  else start();
  return stop;
}
