import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { START_TIMEOUT_MS, playUtterance } from "@/lib/client/speech";

const utter = () => ({}) as SpeechSynthesisUtterance;
const handlers = () => ({ onStart: vi.fn(), onEnd: vi.fn(), onFail: vi.fn() });

function fakeSynth() {
  const synth = {
    speaking: false,
    pending: false,
    speak: vi.fn(() => void (synth.speaking = true)),
    cancel: vi.fn(() => void (synth.speaking = false)),
    resume: vi.fn(),
  };
  return synth;
}
const as = (s: ReturnType<typeof fakeSynth>) => s as unknown as SpeechSynthesis;

describe("playUtterance", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
  });

  it("speaks inside the tap, without cancelling, when nothing is playing", () => {
    const synth = fakeSynth();
    playUtterance(as(synth), utter(), handlers());
    expect(synth.cancel).not.toHaveBeenCalled();
    expect(synth.resume).toHaveBeenCalled();
    expect(synth.speak).toHaveBeenCalledTimes(1);
  });

  it("waits after cancelling the word that is playing", () => {
    const synth = fakeSynth();
    const first = handlers();
    playUtterance(as(synth), utter(), first);
    const second = utter();
    playUtterance(as(synth), second, handlers());
    expect(first.onEnd).toHaveBeenCalledTimes(1);
    expect(synth.speak).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(100);
    expect(synth.speak).toHaveBeenLastCalledWith(second);
  });

  it("reports speech that never starts, but not speech that did", () => {
    const silent = handlers();
    playUtterance(as(fakeSynth()), utter(), silent);
    vi.advanceTimersByTime(START_TIMEOUT_MS);
    expect(silent.onFail).toHaveBeenCalledTimes(1);

    const u = utter();
    const ok = handlers();
    playUtterance(as(fakeSynth()), u, ok);
    u.onstart!({} as SpeechSynthesisEvent);
    vi.advanceTimersByTime(START_TIMEOUT_MS * 2);
    expect(ok.onFail).not.toHaveBeenCalled();
  });

  it("does not let an old stop function cut off a newer word", () => {
    const synth = fakeSynth();
    const stopFirst = playUtterance(as(synth), utter(), handlers());
    playUtterance(as(synth), utter(), handlers());
    vi.advanceTimersByTime(100);
    synth.cancel.mockClear();
    stopFirst();
    expect(synth.cancel).not.toHaveBeenCalled();
  });
});
