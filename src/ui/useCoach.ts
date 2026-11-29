import { useCallback, useEffect, useRef, useState } from 'react';
import { CoachController, type CoachView } from '../controller/coachController';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type Settings } from '../core/settings';
import { Transcript, type Entry } from '../core/transcript';
import { GeminiReplyProvider } from '../voice/geminiReply';
import { ensureMicPermission } from '../voice/micPermission';
import { createVad } from '../voice/sileroVad';
import { playBeep, playTick } from '../voice/sounds';
import { createRecognizer } from '../voice/webSpeechRecognizer';
import { createWakeWord } from '../voice/voskWake';
import { createSpeaker } from '../voice/chromeSpeaker';
import { createTabBridge, type TabBridge } from '../page/tabBridge';

let sharedBridge: TabBridge | null = null; // one message listener per panel

const INITIAL_VIEW: CoachView = { mode: 'waitingWake', currentCoachLine: '', interimUser: '', error: null, pendingFill: null, canUndoFill: false, pageAccess: 'ok' };

/** Owns the controller for the panel's lifetime and exposes its view, the chat history and settings. */
export function useCoach() {
  const transcript = useRef(new Transcript()).current;
  const settingsRef = useRef<Settings>(DEFAULT_SETTINGS);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [view, setView] = useState<CoachView>(INITIAL_VIEW);
  const [entries, setEntries] = useState<readonly Entry[]>([]);
  const [generation, setGeneration] = useState(0); // bump to rebuild the controller (retry / settings saved)
  const controllerRef = useRef<CoachController | null>(null);

  useEffect(() => transcript.subscribe(() => setEntries(transcript.entries())), [transcript]);

  useEffect(() => {
    let cancelled = false;
    let controller: CoachController | null = null;
    (async () => {
      const s = await loadSettings();
      if (cancelled) return;
      settingsRef.current = s;
      setSettings(s);
      const getSettings = () => settingsRef.current;
      controller = new CoachController({
        getSettings,
        transcript,
        reply: new GeminiReplyProvider(getSettings),
        recognizer: createRecognizer(() => getSettings().speechLang),
        // Chrome's voice only for now; the Kokoro natural voice (src/voice/naturalSpeaker.ts) is parked.
        speaker: createSpeaker(() => getSettings().ttsVoiceName, () => getSettings().speechLang),
        vad: createVad(),
        wake: createWakeWord(),
        beep: playBeep,
        tick: playTick,
        micPermission: ensureMicPermission,
        bridge: (sharedBridge ??= createTabBridge()),
        isMac: /mac/i.test(navigator.platform),
        copyToClipboard: (text) => navigator.clipboard.writeText(text).then(() => true, () => false),
      });
      controllerRef.current = controller;
      controller.subscribe(setView);
      await controller.start();
    })().catch((err) => console.error('LiveCoach failed to start', err));
    return () => {
      cancelled = true;
      controller?.dispose();
      controllerRef.current = null;
    };
  }, [generation, transcript]);

  const save = useCallback(async (next: Settings) => {
    const saved = await saveSettings(next);
    settingsRef.current = saved;
    setSettings(saved);
    setGeneration((g) => g + 1);
  }, []);

  const retry = useCallback(() => setGeneration((g) => g + 1), []);

  return { view, entries, settings, controller: controllerRef, save, retry };
}
