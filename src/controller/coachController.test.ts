import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Settings } from '../core/settings';
import { Transcript } from '../core/transcript';
import type { HistoryTurn } from '../core/transcript';
import type { Recognizer, ReplyProvider, Speaker, Vad, WakeWord } from '../voice/types';
import { BARGE_IN_GRACE_MS, CoachController, FINAL_DEBOUNCE_MS, type CoachDeps, type CoachView } from './coachController';

// ---------- fakes ----------
class FakeRecognizer implements Recognizer {
  start = vi.fn();
  stop = vi.fn();
  private p?: (t: string) => void;
  private f?: (t: string) => void;
  private e?: (c: string) => void;
  onPartial(cb: (t: string) => void) { this.p = cb; }
  onFinal(cb: (t: string) => void) { this.f = cb; }
  onError(cb: (c: string) => void) { this.e = cb; }
  partial(t: string) { this.p?.(t); }
  final(t: string) { this.f?.(t); }
  error(c: string) { this.e?.(c); }
}

class FakeSpeaker implements Speaker {
  spoken: string[] = [];
  busy = false;
  private s?: () => void;
  private i?: () => void;
  speak = vi.fn((sentence: string) => {
    this.spoken.push(sentence);
    if (!this.busy) { this.busy = true; this.s?.(); }
  });
  stop = vi.fn(() => { if (this.busy) { this.busy = false; this.i?.(); } });
  private e?: (err: Error) => void;
  onStart(cb: () => void) { this.s = cb; }
  onIdle(cb: () => void) { this.i = cb; }
  onError(cb: (err: Error) => void) { this.e = cb; }
  fail(err: Error) { this.e?.(err); }
  finish() { this.busy = false; this.i?.(); }
}

class FakeVad implements Vad {
  cb?: { onSpeechStart(): void; onSpeechEnd(): void };
  start = vi.fn(async (cb: { onSpeechStart(): void; onSpeechEnd(): void }) => { this.cb = cb; });
  setSensitivity = vi.fn();
  stop = vi.fn();
  dispose = vi.fn();
  speechStart() { this.cb?.onSpeechStart(); }
  speechEnd() { this.cb?.onSpeechEnd(); }
}

class FakeWake implements WakeWord {
  onWake?: () => void;
  fail = false;
  start = vi.fn(async (cb: () => void) => { if (this.fail) throw new Error('no key'); this.onWake = cb; });
  stop = vi.fn();
  dispose = vi.fn();
  wake() { this.onWake?.(); }
}

/** A reply stream the test drives chunk by chunk. */
class FakeReply implements ReplyProvider {
  calls: { history: HistoryTurn[]; userText: string; signal: AbortSignal }[] = [];
  private queue: (string | Error | null)[] = [];
  private wakeUp?: () => void;
  stream = vi.fn((o: { systemPrompt: string; history: HistoryTurn[]; userText: string; signal: AbortSignal }) => {
    this.calls.push(o);
    const self = this;
    return (async function* () {
      while (true) {
        if (self.queue.length === 0) await new Promise<void>((r) => (self.wakeUp = r));
        const next = self.queue.shift();
        if (next === null || next === undefined) return;
        if (next instanceof Error) throw next;
        yield next;
      }
    })();
  });
  push(item: string | Error | null) { this.queue.push(item); const w = this.wakeUp; this.wakeUp = undefined; w?.(); }
}

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

// ---------- setup ----------
let settings: Settings;
let deps: CoachDeps & { recognizer: FakeRecognizer; speaker: FakeSpeaker; vad: FakeVad; wake: FakeWake; reply: FakeReply };
let c: CoachController;
let view: CoachView;

async function make(overrides: Partial<CoachDeps> = {}) {
  deps = {
    getSettings: () => settings,
    transcript: new Transcript(),
    reply: new FakeReply(),
    recognizer: new FakeRecognizer(),
    speaker: new FakeSpeaker(),
    vad: new FakeVad(),
    wake: new FakeWake(),
    beep: vi.fn(async () => {}),
    tick: vi.fn(async () => {}),
    micPermission: vi.fn(async () => true),
    ...overrides,
  } as typeof deps;
  c = new CoachController(deps);
  c.subscribe((v) => (view = v));
  await c.start();
}

/** Wake, say `text`, and get to 'thinking'. */
function askByVoice(text: string) {
  deps.wake.wake();
  deps.vad.speechStart();
  deps.recognizer.final(text);
  vi.advanceTimersByTime(FINAL_DEBOUNCE_MS);
}

/** Get the coach speaking its first sentence, past the barge-in grace period. */
async function coachSpeaking(sentence = 'First step is long. ') {
  askByVoice('help');
  await flush();
  deps.reply.push(sentence);
  await flush();
  vi.advanceTimersByTime(BARGE_IN_GRACE_MS);
}

beforeEach(() => {
  vi.useFakeTimers();
  settings = { ...DEFAULT_SETTINGS, geminiApiKey: 'key' };
});
afterEach(() => { c?.dispose(); vi.useRealTimers(); });

// ---------- tests ----------
describe('CoachController', () => {
  it('recognition never starts while waiting for the wake word', async () => {
    await make();
    deps.vad.speechStart();
    deps.vad.speechEnd();
    expect(deps.recognizer.start).not.toHaveBeenCalled();
    expect(view.mode).toBe('waitingWake');
  });

  it('wake plays the tick and starts recognition in the same step', async () => {
    await make();
    deps.wake.wake();
    expect(deps.tick).toHaveBeenCalledTimes(1);
    expect(deps.recognizer.start).toHaveBeenCalledTimes(1);
    expect(view.mode).toBe('listening');
  });

  it('final transcript asks the coach with history excluding the new text', async () => {
    await make();
    deps.transcript.addFinal('user', 'text', 'earlier');
    deps.transcript.addFinal('coach', 'text', 'reply');
    askByVoice('how do I sell my car');
    await flush();
    expect(view.mode).toBe('thinking');
    expect(deps.recognizer.stop).toHaveBeenCalled();
    expect(deps.reply.calls[0]?.userText).toBe('how do I sell my car');
    expect(deps.reply.calls[0]?.history).toEqual([{ role: 'user', text: 'earlier' }, { role: 'model', text: 'reply' }]);
    expect(deps.transcript.entries().at(-1)).toMatchObject({ role: 'user', source: 'voice', text: 'how do I sell my car', final: true });
  });

  it('shows interim speech without adding it to the transcript', async () => {
    await make();
    deps.wake.wake();
    deps.recognizer.partial('how do');
    expect(view.interimUser).toBe('how do');
    expect(deps.transcript.entries()).toHaveLength(0);
    deps.recognizer.final('how do I');
    expect(view.interimUser).toBe('how do I');
    expect(deps.transcript.entries()).toHaveLength(0);
    vi.advanceTimersByTime(FINAL_DEBOUNCE_MS);
    expect(view.interimUser).toBe('');
  });

  it('ignores empty finals', async () => {
    await make();
    deps.wake.wake();
    deps.recognizer.final('   ');
    vi.advanceTimersByTime(FINAL_DEBOUNCE_MS);
    expect(deps.reply.stream).not.toHaveBeenCalled();
    expect(view.mode).toBe('listening');
  });

  it('speaks the first sentence before the stream ends', async () => {
    await make();
    askByVoice('help');
    await flush();
    deps.reply.push('Open Marketplace. ');
    await flush();
    expect(deps.speaker.speak).toHaveBeenCalledWith('Open Marketplace.');
    expect(view.mode).toBe('coachSpeaking');
    expect(view.currentCoachLine).toBe('Open Marketplace.');
  });

  it('strips markdown from spoken and displayed text', async () => {
    await make();
    askByVoice('help');
    await flush();
    deps.reply.push('Click **Sell**.');
    deps.reply.push(null);
    await flush();
    expect(deps.speaker.spoken).toEqual(['Click Sell.']);
    expect(deps.transcript.entries().at(-1)).toMatchObject({ role: 'coach', text: 'Click Sell.', final: true });
  });

  it('barge-in stops the coach and listens again', async () => {
    await make();
    await coachSpeaking();
    expect(deps.vad.setSensitivity).toHaveBeenLastCalledWith('bargeIn');
    const signal = deps.reply.calls[0]!.signal;
    deps.recognizer.start.mockClear();
    deps.vad.speechStart();
    expect(signal.aborted).toBe(true);
    expect(deps.speaker.stop).toHaveBeenCalled();
    expect(deps.vad.setSensitivity).toHaveBeenLastCalledWith('normal');
    expect(deps.recognizer.start).toHaveBeenCalledTimes(1);
    expect(view.mode).toBe('listening');
    // Later chunks from the aborted stream are not spoken.
    deps.reply.push('Ignored. ');
    await flush();
    expect(deps.speaker.spoken).toEqual(['First step is long.']);
  });

  it('turn is done only when the stream ended and the speaker is idle', async () => {
    await make();
    askByVoice('help');
    await flush();
    deps.reply.push('Step one. ');
    deps.reply.push(null);
    await flush();
    expect(view.mode).toBe('coachSpeaking');
    deps.speaker.finish();
    expect(view.mode).toBe('listening');
    vi.advanceTimersByTime(11999);
    expect(deps.beep).not.toHaveBeenCalled();
  });

  it('follow-up timeout beeps and then waits for the wake word', async () => {
    await make();
    deps.wake.wake();
    vi.advanceTimersByTime(12000);
    expect(deps.beep).toHaveBeenCalledTimes(1);
    expect(deps.recognizer.stop).toHaveBeenCalled();
    expect(view.mode).toBe('autoPaused');
    await flush();
    expect(view.mode).toBe('waitingWake');
  });

  it('speech resets the follow-up timer', async () => {
    await make();
    deps.wake.wake();
    vi.advanceTimersByTime(11000);
    deps.vad.speechStart();
    vi.advanceTimersByTime(5000);
    expect(deps.beep).not.toHaveBeenCalled();
    deps.vad.speechEnd();
    vi.advanceTimersByTime(12000);
    expect(deps.beep).toHaveBeenCalledTimes(1);
  });

  it('uses the configured follow-up window', async () => {
    settings.followUpWindowMs = 3000;
    await make();
    deps.wake.wake();
    vi.advanceTimersByTime(3000);
    expect(deps.beep).toHaveBeenCalledTimes(1);
  });

  it('missing API key shows an error and returns to listening', async () => {
    await make();
    askByVoice('help');
    await flush();
    deps.reply.push(new Error('missingApiKey'));
    await flush();
    expect(view.error).toBe('missingApiKey');
    expect(view.mode).toBe('listening');
  });

  it('a stream failing midway keeps what was said and shows an error', async () => {
    await make();
    askByVoice('help');
    await flush();
    deps.reply.push('Step one. ');
    await flush();
    deps.reply.push(new Error('boom'));
    await flush();
    deps.speaker.finish();
    expect(deps.transcript.entries().at(-1)).toMatchObject({ role: 'coach', text: 'Step one.', final: true });
    expect(view.error).toBe('replyFailed');
    expect(view.mode).toBe('listening');
    vi.advanceTimersByTime(settings.followUpWindowMs);
    expect(deps.beep).toHaveBeenCalledTimes(1);
  });

  it('mic denied stops start-up with an error', async () => {
    await make({ micPermission: vi.fn(async () => false) });
    expect(view.error).toBe('micDenied');
    expect(deps.vad.start).not.toHaveBeenCalled();
  });

  it('recognizer not-allowed error shows micDenied and pauses', async () => {
    await make();
    deps.wake.wake();
    deps.recognizer.error('not-allowed');
    expect(view.error).toBe('micDenied');
    expect(view.mode).toBe('waitingWake');
  });

  it('recognizer no-speech error is ignored', async () => {
    await make();
    deps.wake.wake();
    deps.recognizer.error('no-speech');
    expect(view.error).toBeNull();
    expect(view.mode).toBe('listening');
  });

  it('wake word unavailable still allows talk-now', async () => {
    const wake = new FakeWake();
    wake.fail = true;
    await make({ wake });
    expect(view.error).toBe('wakeWordUnavailable');
    c.talkNow();
    expect(view.mode).toBe('listening');
    expect(deps.recognizer.start).toHaveBeenCalled();
  });

  it('typed message with voice replies on is spoken', async () => {
    await make();
    const p = c.sendTyped('what about pricing?');
    await flush();
    expect(deps.transcript.entries()[0]).toMatchObject({ role: 'user', source: 'text', text: 'what about pricing?' });
    expect(deps.reply.calls[0]?.history).toEqual([]);
    deps.reply.push('Check similar cars. ');
    deps.reply.push(null);
    await p;
    expect(deps.speaker.speak).toHaveBeenCalledWith('Check similar cars.');
    expect(view.mode).toBe('coachSpeaking');
    deps.speaker.finish();
    // Typed while idle: don't open the mic afterwards.
    expect(view.mode).toBe('waitingWake');
    expect(deps.recognizer.start).not.toHaveBeenCalled();
  });

  it('typed message while listening keeps the follow-up window', async () => {
    await make();
    deps.wake.wake();
    const p = c.sendTyped('and then?');
    await flush();
    deps.reply.push('Add photos. ');
    deps.reply.push(null);
    await p;
    deps.speaker.finish();
    expect(view.mode).toBe('listening');
  });

  it('typed message with voice replies off is only shown', async () => {
    settings.speakTypedReplies = false;
    await make();
    const p = c.sendTyped('what about pricing?');
    await flush();
    deps.reply.push('Check similar cars. ');
    deps.reply.push(null);
    await p;
    expect(deps.speaker.speak).not.toHaveBeenCalled();
    expect(deps.transcript.entries().at(-1)).toMatchObject({ role: 'coach', source: 'text', text: 'Check similar cars.', final: true });
    expect(view.mode).toBe('waitingWake');
  });

  it('typed message while muted is spoken but the mic stays off', async () => {
    await make();
    c.toggleMute();
    expect(view.mode).toBe('muted');
    deps.vad.start.mockClear();
    const p = c.sendTyped('hi');
    await flush();
    deps.reply.push('Hello. ');
    deps.reply.push(null);
    await p;
    expect(deps.speaker.speak).toHaveBeenCalledWith('Hello.');
    deps.speaker.finish();
    expect(view.mode).toBe('muted');
    expect(deps.vad.start).not.toHaveBeenCalled();
    expect(deps.recognizer.start).not.toHaveBeenCalled();
  });

  it('mute turns mic off and unmute turns it back on', async () => {
    await make();
    c.toggleMute();
    expect(deps.vad.stop).toHaveBeenCalled();
    expect(deps.wake.stop).toHaveBeenCalled();
    deps.vad.start.mockClear();
    deps.wake.start.mockClear();
    c.toggleMute();
    await flush();
    expect(view.mode).toBe('waitingWake');
    expect(deps.vad.start).toHaveBeenCalledTimes(1);
    expect(deps.wake.start).toHaveBeenCalledTimes(1);
  });

  it('pause stops the coach and waits for the wake word', async () => {
    await make();
    askByVoice('help');
    await flush();
    deps.reply.push('Talking now. ');
    await flush();
    const signal = deps.reply.calls[0]!.signal;
    c.pause();
    expect(signal.aborted).toBe(true);
    expect(deps.speaker.stop).toHaveBeenCalled();
    expect(deps.recognizer.stop).toHaveBeenCalled();
    expect(view.mode).toBe('waitingWake');
  });

  it('starting a new turn clears an old error', async () => {
    await make();
    askByVoice('help');
    await flush();
    deps.reply.push(new Error('boom'));
    await flush();
    expect(view.error).toBe('replyFailed');
    c.pause();
    deps.wake.wake();
    expect(view.error).toBeNull();
  });

  // ---------- review fixes ----------

  it('an empty reply shows an error', async () => {
    await make();
    askByVoice('help');
    await flush();
    deps.reply.push(null);
    await flush();
    expect(view.error).toBe('replyFailed');
    expect(view.mode).toBe('listening');
  });

  it('classifies an invalid key error', async () => {
    await make();
    askByVoice('help');
    await flush();
    deps.reply.push(new Error('API key not valid. Please pass a valid API key.'));
    await flush();
    expect(view.error).toBe('invalidApiKey');
  });

  it('waits for a pause before answering, joining final segments', async () => {
    await make();
    deps.wake.wake();
    deps.recognizer.final('how do I');
    vi.advanceTimersByTime(FINAL_DEBOUNCE_MS - 100);
    deps.recognizer.partial('um list');
    vi.advanceTimersByTime(FINAL_DEBOUNCE_MS - 100);
    deps.recognizer.final('list my car');
    vi.advanceTimersByTime(FINAL_DEBOUNCE_MS - 1);
    expect(deps.reply.stream).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await flush();
    expect(deps.reply.calls[0]?.userText).toBe('how do I list my car');
    expect(deps.transcript.entries().filter((e) => e.role === 'user')).toHaveLength(1);
  });

  it('ignores barge-in during the grace period after the coach starts', async () => {
    await make();
    askByVoice('help');
    await flush();
    deps.reply.push('Step one. ');
    await flush();
    deps.speaker.stop.mockClear();
    deps.vad.speechStart();
    expect(view.mode).toBe('coachSpeaking');
    expect(deps.speaker.stop).not.toHaveBeenCalled();
    vi.advanceTimersByTime(BARGE_IN_GRACE_MS);
    deps.vad.speechStart();
    expect(view.mode).toBe('listening');
  });

  it('talk-now while the coach speaks interrupts it', async () => {
    await make();
    await coachSpeaking();
    c.talkNow();
    expect(deps.speaker.stop).toHaveBeenCalled();
    expect(view.mode).toBe('listening');
  });

  it('a VAD start failure shows the engine error and still starts the wake word', async () => {
    const vad = new FakeVad();
    vad.start = vi.fn(async () => { throw new Error('ort wasm failed'); });
    await make({ vad });
    expect(view.error).toBe('voiceEngineFailed');
    expect(view.errorDetail).toContain('ort wasm failed');
    expect(deps.wake.start).toHaveBeenCalled();
  });

  it('muting while the mic is still starting turns it off once started', async () => {
    let release!: () => void;
    const vad = new FakeVad();
    vad.start = vi.fn(() => new Promise<void>((r) => (release = r)));
    deps = undefined as never;
    const starting = make({ vad });
    await flush();
    c.toggleMute();
    vad.stop.mockClear();
    release();
    await starting;
    await flush();
    expect(view.mode).toBe('muted');
    expect(vad.stop).toHaveBeenCalled();
    expect(deps.wake.start).not.toHaveBeenCalled();
  });

  it('dispose releases the voice engines', async () => {
    await make();
    c.dispose();
    expect(deps.vad.dispose).toHaveBeenCalled();
    expect(deps.wake.dispose).toHaveBeenCalled();
  });

  it('a beep that never finishes still returns to waiting', async () => {
    await make({ beep: vi.fn(() => new Promise<void>(() => {})) });
    deps.wake.wake();
    vi.advanceTimersByTime(settings.followUpWindowMs);
    expect(view.mode).toBe('autoPaused');
    await vi.advanceTimersByTimeAsync(1000);
    expect(view.mode).toBe('waitingWake');
  });

  it("shows a note when the natural voice fails and Chrome's voice takes over", async () => {
    await make();
    deps.speaker.fail(new Error('wasm blocked'));
    expect(view.error).toBe('voiceFallback');
    expect(view.errorDetail).toBe('wasm blocked');
  });
});
