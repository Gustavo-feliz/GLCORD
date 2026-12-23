import { call } from '../call/engine.ts';
import { app } from './app.ts';
import { settings, type Settings } from './settings.ts';
import { muteWhen, quietWhen } from './sound.ts';
import { useStore } from './store.ts';

/** Modo streamer: ligado na mão ou sozinho enquanto a pessoa mostra a tela. */
const live = (s: Settings, sharing: boolean) => s.streamer || (s.streamerAuto && sharing);
export const hushes = (what: 'streamerCodes' | 'streamerSounds' | 'streamerNotify') => {
  const s = settings.get();
  return s[what] && live(s, call.get().screen !== null);
};

quietWhen(() => app.get().me?.status === 'dnd');
muteWhen(() => hushes('streamerSounds'));

export function useStreaming(): boolean {
  const sharing = useStore(call, (s) => s.screen !== null);
  return useStore(settings, (s) => live(s, sharing));
}
/** Códigos e convites saem da tela quando ela pode estar sendo vista por muita gente. */
export function useCode(code: string): string {
  const streaming = useStreaming();
  const hide = useStore(settings, (s) => s.streamerCodes);
  return streaming && hide ? code.replace(/(?<=^..-)[^-]+-.+/, '••••-••') : code;
}
