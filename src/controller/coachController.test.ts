import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Settings } from '../core/settings';
import { Transcript } from '../core/transcript';
import type { HistoryTurn } from '../core/transcript';
import type { Recognizer, ReplyProvider, Speaker, Vad, WakeWord } from '../voice/types';
import type { PageContext } from '../page/context';
import type { FillReply } from '../page/protocol';
import type { TabBridge } from '../page/tabBridge';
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
  calls: Parameters<ReplyProvider['stream']>[0][] = [];
  private queue: (string | Error | null)[] = [];
  private wakeUp?: () => void;
  stream = vi.fn((o: Parameters<ReplyProvider['stream']>[0]) => {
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

const pageCtx = (over: Partial<PageContext> = {}): PageContext => ({
  title: 'Shop', url: 'https://shop.example', selection: '', hover: null, focused: null,
  elements: Array.from({ length: 20 }, (_, i) => ({ index: i + 1, role: 'button', label: `b${i}`, rect: { x: 0, y: 0, w: 1, h: 1 } })),
  canvasHeavy: false, viewport: { w: 1280, h: 720 }, ...over,
});
const field = (id = 'lc1', value = '') => ({ id, label: 'Essay', placeholder: '', value, kind: 'textarea' as const, nearbyText: '' });

/** The page as the controller sees it. */
class FakeBridge implements TabBridge {
  ctx: PageContext | null = pageCtx();
  fillResult: FillReply = { ok: true, method: 'value' };
  private stepCb?: () => void;
  context = vi.fn(async () => this.ctx);
  screenshot = vi.fn(async () => 'SHOT');
  point = vi.fn(async () => true);
  hidePointer = vi.fn(async () => {});
  fill = vi.fn(async () => this.fillResult);
  undoFill = vi.fn(async () => {});
  watchStep = vi.fn(async (_i: number | null, cb: () => void) => { this.stepCb = cb; });
  stopWatch = vi.fn(async () => {});
  stepDone() { const cb = this.stepCb; this.stepCb = undefined; cb?.(); }
}

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

// ---------- setup ----------
let settings: Settings;
let deps: CoachDeps & { recognizer: FakeRecognizer; speaker: FakeSpeaker; vad: FakeVad; wake: FakeWake; reply: FakeReply; bridge: FakeBridge };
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
    bridge: new FakeBridge(),
    isMac: false,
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

// ---------- v0.2: page awareness ----------
describe('CoachController v0.2', () => {
  /** Ask by voice and let the bridge calls resolve. */
  async function ask(text: string) {
    askByVoice(text);
    await flush();
  }
  async function reply(...chunks: string[]) {
    for (const ch of chunks) deps.reply.push(ch);
    deps.reply.push(null);
    await flush();
  }
  async function sayNext(text: string) {
    deps.recognizer.final(text);
    vi.advanceTimersByTime(FINAL_DEBOUNCE_MS);
    await flush();
  }

  it('sends page context and a screenshot for "click this", text only for a general question', async () => {
    await make();
    await ask('what should I click here');
    expect(deps.reply.calls[0]!.userContext).toMatchObject({ imageJpegBase64: 'SHOT' });
    expect(deps.reply.calls[0]!.userContext!.text).toContain('[1] button "b0"');
    await reply('<say>Ok.</say>');
    deps.speaker.finish();
    await sayNext('what does photosynthesis mean');
    expect(deps.reply.calls[1]!.userContext!.imageJpegBase64).toBeUndefined();
  });

  it('still answers when the page cannot be read, and says so', async () => {
    await make();
    deps.bridge.ctx = null;
    await ask('what is on my screen');
    expect(view.pageAccess).toBe('none');
    expect(deps.reply.calls[0]!.userContext).toMatchObject({ imageJpegBase64: 'SHOT' });
    await reply('<say>Hello.</say>');
    expect(deps.speaker.spoken).toEqual(['Hello.']);
  });

  it('speaks only <say>, stores <show> as chat markdown, and never speaks tags', async () => {
    await make();
    await ask('next line please');
    await reply("<say>Here's how I'd write the next line. Subtract five.</say>", '<show>$$2x = 10$$</show><kind>content</kind>');
    expect(deps.speaker.spoken).toEqual(["Here's how I'd write the next line.", 'Subtract five.']);
    const coach = deps.transcript.entries().at(-1)!;
    expect(coach).toMatchObject({ role: 'coach', markdown: '$$2x = 10$$', final: true });
  });

  it('points at the target', async () => {
    await make();
    await ask('how do I sell this');
    await reply('<say>Click Create new listing.</say><target>12|Click here</target><kind>ui</kind>');
    expect(deps.bridge.point).toHaveBeenCalledWith({ kind: 'element', index: 12, caption: 'Click here' });
  });

  it('auto-advances a ui task after the step is done', async () => {
    await make();
    await ask('how do I sell this');
    await reply('<say>Click Create new listing.</say><target>12|Click here</target><kind>ui</kind>');
    expect(deps.bridge.watchStep).toHaveBeenCalledWith(12, expect.any(Function));
    deps.speaker.finish();
    deps.bridge.stepDone();
    await flush();
    expect(deps.reply.calls[1]!.userText).toBe("I did that. What's next?");
    expect(deps.transcript.entries().some((e) => e.role === 'user' && e.text.startsWith('I did that'))).toBe(false);
  });

  it('does not watch or auto-advance content help', async () => {
    await make();
    await ask('explain this');
    await reply('<say>This means x.</say><target>point:400,300|This line</target><kind>content</kind>');
    expect(deps.bridge.watchStep).not.toHaveBeenCalled();
  });

  it('stops auto-advancing after 8 steps', async () => {
    await make();
    await ask('how do I sell this');
    for (let i = 0; i < 10; i++) {
      await reply('<say>Next.</say><target>3|Click</target><kind>ui</kind>');
      deps.speaker.finish();
      deps.bridge.stepDone();
      await flush();
    }
    expect(deps.reply.calls).toHaveLength(9); // the question + 8 automatic steps
  });

  it('done hides the hand and stops watching', async () => {
    await make();
    await ask('how do I sell this');
    deps.bridge.hidePointer.mockClear();
    deps.bridge.stopWatch.mockClear();
    await reply('<say>All set, it is listed.</say><kind>ui</kind><done/>');
    expect(deps.bridge.hidePointer).toHaveBeenCalled();
    expect(deps.bridge.stopWatch).toHaveBeenCalled();
  });

  it('defers a step-done while the coach is still talking, and drops it if the user speaks first', async () => {
    await make();
    await ask('how do I sell this');
    await reply('<say>Click Create new listing.</say><target>12|Click here</target><kind>ui</kind>');
    deps.bridge.stepDone(); // speaker still busy
    await flush();
    expect(deps.reply.calls).toHaveLength(1);
    deps.speaker.finish();
    await flush();
    expect(deps.reply.calls).toHaveLength(2);

    await reply('<say>Now add photos.</say><target>4|Click</target><kind>ui</kind>');
    deps.bridge.stepDone();
    await flush();
    vi.advanceTimersByTime(BARGE_IN_GRACE_MS);
    deps.vad.speechStart(); // the user talks over it
    deps.speaker.finish();
    await flush();
    expect(deps.reply.calls).toHaveLength(2);
  });

  it('asks before the first fill, fills on a spoken "yes" (not sent to Gemini), then fills automatically', async () => {
    await make();
    deps.bridge.ctx = pageCtx({ focused: field('lc1') });
    await ask('what should I write here');
    await reply('<say>Try this opening.</say><show>It was a dark night.</show><fill mode="insert">It was a dark night.</fill><kind>content</kind>');
    expect(view.pendingFill).toMatchObject({ text: 'It was a dark night.' });
    expect(deps.speaker.spoken.at(-1)).toBe('Want me to put that in?');
    expect(deps.bridge.fill).not.toHaveBeenCalled();
    deps.speaker.finish();
    await sayNext('yes');
    expect(deps.bridge.fill).toHaveBeenCalledWith('lc1', 'It was a dark night.', 'insert');
    expect(deps.reply.calls).toHaveLength(1);
    expect(view.pendingFill).toBeNull();
    expect(view.canUndoFill).toBe(true);

    deps.speaker.finish();
    await sayNext('and the next sentence');
    await reply('<say>Continue with this.</say><fill mode="insert">The wind howled.</fill><kind>content</kind>');
    expect(deps.bridge.fill).toHaveBeenLastCalledWith('lc1', 'The wind howled.', 'insert');
    c.undoFill();
    expect(deps.bridge.undoFill).toHaveBeenCalled();
  });

  it('asks before replacing a filled field even after consent', async () => {
    await make();
    deps.bridge.ctx = pageCtx({ focused: field('lc1') });
    await ask('what should I enter here');
    await reply('<say>Use Closed Won.</say><fill>Closed Won</fill>');
    c.acceptFill();
    await flush();
    deps.speaker.finish();
    deps.bridge.ctx = pageCtx({ focused: field('lc1', 'Prospecting') });
    await sayNext('and this one');
    deps.bridge.fill.mockClear();
    await reply('<say>Use Negotiation.</say><fill>Negotiation</fill>');
    expect(deps.bridge.fill).not.toHaveBeenCalled();
    expect(view.pendingFill).toMatchObject({ text: 'Negotiation', replace: true });
    expect(deps.speaker.spoken.at(-1)).toBe("Want me to replace what's there?");
  });

  it('"no" declines; an unrelated reply drops the offer and goes to Gemini', async () => {
    await make();
    deps.bridge.ctx = pageCtx({ focused: field('lc1') });
    await ask('what should I write here');
    await reply('<say>Try this.</say><fill mode="insert">Hello.</fill>');
    deps.speaker.finish();
    await sayNext('no');
    expect(view.pendingFill).toBeNull();
    expect(deps.bridge.fill).not.toHaveBeenCalled();
    expect(deps.reply.calls).toHaveLength(1);

    deps.speaker.finish();
    await sayNext('what should I write here');
    await reply('<say>Try this.</say><fill mode="insert">Hello.</fill>');
    deps.speaker.finish();
    await sayNext('actually what does this word mean');
    expect(view.pendingFill).toBeNull();
    expect(deps.reply.calls).toHaveLength(3);
  });

  it('does not fill if the user moved to another field', async () => {
    await make();
    deps.bridge.ctx = pageCtx({ focused: field('lc1') });
    await ask('what should I write here');
    deps.bridge.ctx = pageCtx({ focused: field('lc2') });
    await reply('<say>Try this.</say><fill mode="insert">Hello.</fill>');
    expect(view.pendingFill).toBeNull();
    c.acceptFill();
    await flush();
    expect(deps.bridge.fill).not.toHaveBeenCalled();
  });

  it('tells the user to paste when the editor needs the clipboard', async () => {
    await make();
    deps.bridge.ctx = pageCtx({ focused: field('lc1') });
    deps.bridge.fillResult = { ok: false, method: 'clipboard', reason: 'editor needs paste' };
    await ask('what formula goes here');
    await reply("<say>Here's how I'd write it.</say><show>=SUM(A1:A9)</show><fill>=SUM(A1:A9)</fill>");
    c.acceptFill();
    await flush();
    expect(deps.speaker.spoken.at(-1)).toBe('I copied it. Press Control V to paste it in.');
  });

  it('a new question hides the hand and stops watching', async () => {
    await make();
    await ask('how do I sell this');
    await reply('<say>Click it.</say><target>2|Click</target><kind>ui</kind>');
    deps.speaker.finish();
    deps.bridge.hidePointer.mockClear();
    deps.bridge.stopWatch.mockClear();
    await sayNext('wait, what is this page');
    expect(deps.bridge.hidePointer).toHaveBeenCalled();
    expect(deps.bridge.stopWatch).toHaveBeenCalled();
  });
});

// ---------- v0.2 review fixes ----------
describe('CoachController v0.2 review fixes', () => {
  async function ask(text: string) {
    askByVoice(text);
    await flush();
  }
  async function reply(...chunks: string[]) {
    for (const ch of chunks) deps.reply.push(ch);
    deps.reply.push(null);
    await flush();
  }
  async function sayNext(text: string) {
    deps.recognizer.final(text);
    vi.advanceTimersByTime(FINAL_DEBOUNCE_MS);
    await flush();
  }

  it('an interrupted turn does not go on to watch, fill or ask', async () => {
    await make();
    deps.bridge.ctx = pageCtx({ focused: field('lc1') });
    let releasePoint!: () => void;
    deps.bridge.point = vi.fn(() => new Promise<boolean>((r) => (releasePoint = () => r(true))));
    await ask('what should I write here');
    await reply('<say>Try this.</say><target>3|This line</target><fill mode="insert">Hello.</fill><kind>ui</kind>');
    vi.advanceTimersByTime(BARGE_IN_GRACE_MS);
    deps.vad.speechStart(); // barge-in while the turn is still pointing
    releasePoint();
    await flush();
    expect(deps.bridge.watchStep).not.toHaveBeenCalled();
    expect(view.pendingFill).toBeNull();
    expect(deps.speaker.spoken).not.toContain('Want me to put that in?');
  });

  it('a slow fill confirmation does not cut off a new question', async () => {
    await make();
    deps.bridge.ctx = pageCtx({ focused: field('lc1') });
    await ask('what should I write here');
    await reply('<say>Try this.</say><fill mode="insert">Hello.</fill>');
    let releaseFill!: () => void;
    deps.bridge.fill = vi.fn(() => new Promise((r) => (releaseFill = () => r({ ok: true, method: 'value' as const }))));
    c.acceptFill();
    deps.speaker.finish();
    await sayNext('and now explain this paragraph');
    const before = deps.speaker.stop.mock.calls.length;
    releaseFill();
    await flush();
    expect(deps.speaker.spoken).not.toContain("I've put it in.");
    expect(deps.speaker.stop.mock.calls.length).toBe(before);
    expect(deps.reply.calls).toHaveLength(2);
  });

  it('with no field selected, says how to get it in, and the text is in the chat', async () => {
    await make();
    await ask('what should I enter');
    await reply('<say>Use Closed Won.</say><fill>Closed Won</fill>');
    expect(deps.speaker.spoken.at(-1)).toBe("Click into the field and ask again, and I'll put it in.");
    expect(deps.transcript.entries().at(-1)).toMatchObject({ role: 'coach', markdown: 'Closed Won' });
  });

  it('when the page cannot copy, the panel copies and says to paste', async () => {
    const copy = vi.fn(async () => true);
    await make({ copyToClipboard: copy });
    deps.bridge.ctx = pageCtx({ focused: field('lc1') });
    deps.bridge.fillResult = { ok: false, method: 'failed', reason: 'clipboard: Document is not focused' };
    await ask('what formula goes here');
    await reply('<say>Use this.</say><show>=SUM(A1:A9)</show><fill>=SUM(A1:A9)</fill>');
    c.acceptFill();
    await flush();
    expect(copy).toHaveBeenCalledWith('=SUM(A1:A9)');
    expect(deps.speaker.spoken.at(-1)).toBe('I copied it. Press Control V to paste it in.');
  });

  it('clears an old fill offer when a new reply starts', async () => {
    await make();
    deps.bridge.ctx = pageCtx({ focused: field('lc1') });
    await ask('what should I write here');
    await reply('<say>Try this.</say><fill mode="insert">Hello.</fill>');
    expect(view.pendingFill).not.toBeNull();
    c.talkNow();
    await sayNext('how do I share this doc');
    expect(view.pendingFill).toBeNull();
  });

  it('re-checks the field before filling: text typed since the offer is never replaced without asking', async () => {
    await make();
    deps.bridge.ctx = pageCtx({ focused: field('lc1', '') });
    await ask('what should I enter here');
    await reply('<say>Use Closed Won.</say><fill>Closed Won</fill>');
    deps.bridge.ctx = pageCtx({ focused: field('lc1', 'Prospecting') }); // the user typed meanwhile
    c.acceptFill();
    await flush();
    expect(deps.bridge.fill).not.toHaveBeenCalled();
    expect(view.pendingFill).toMatchObject({ replace: true });
    expect(deps.speaker.spoken.at(-1)).toBe("Want me to replace what's there?");
  });

  it('pause stops auto-advance and hides the hand', async () => {
    await make();
    await ask('how do I sell this');
    await reply('<say>Click it.</say><target>2|Click</target><kind>ui</kind>');
    deps.bridge.stopWatch.mockClear();
    deps.bridge.hidePointer.mockClear();
    c.pause();
    expect(deps.bridge.stopWatch).toHaveBeenCalled();
    expect(deps.bridge.hidePointer).toHaveBeenCalled();
  });

  it('does not auto-advance while the user is mid-sentence', async () => {
    await make();
    await ask('how do I sell this');
    await reply('<say>Click it.</say><target>2|Click</target><kind>ui</kind>');
    deps.speaker.finish();
    deps.recognizer.final('wait');
    deps.bridge.stepDone(); // arrives during the pause-detection window
    await flush();
    expect(deps.reply.calls).toHaveLength(1);
    vi.advanceTimersByTime(FINAL_DEBOUNCE_MS);
    await flush();
    expect(deps.reply.calls).toHaveLength(2);
    expect(deps.reply.calls[1]!.userText).toBe('wait');
  });

  it('a pointing-only reply is not an error', async () => {
    await make();
    await ask('where is settings');
    await reply('<target>5|Here</target><kind>ui</kind>');
    expect(view.error).toBeNull();
  });
});
