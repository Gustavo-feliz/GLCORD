import { chat, chatActions } from '../chat/store.ts';
import { call, canShareScreen, engine } from '../call/engine.ts';
import { devices } from '../call/media.ts';
import { app, openPanel } from './app.ts';
import { comboOf, device, settings, type Action } from './settings.ts';

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

const run: Record<Exclude<Action, 'talk'>, () => void> = {
  mic: devices.toggleMic,
  deaf: devices.toggleDeaf,
  cam: devices.toggleCam,
  share: () => (call.get().screen ? engine.stopShare() : canShareScreen && void engine.share('text')),
  chat: () => chatActions.setOpen(!chat.get().open),
  leave: () => engine.leave(),
  search: () => openPanel(app.get().panel?.name === 'search' ? null : { name: 'search' }),
  settings: () => openPanel({ name: 'settings' }),
};
const anywhere: Action[] = ['search', 'settings'];

let recording = false;
/** Enquanto a pessoa grava um atalho novo, os antigos não disparam. */
export const pauseKeys = (on: boolean) => void (recording = on);

addEventListener('keydown', (e) => {
  if (recording || app.get().status !== 'in') return;
  const combo = comboOf(e);
  if (!combo) return;
  const action = (Object.entries(settings.get().keys) as [Action, string][]).find(([, keys]) => keys === combo)?.[0];
  if (!action) return;
  // Letra sozinha não pode atrapalhar quem está escrevendo.
  if (isTyping(e.target) && !/^(Ctrl|Alt)/.test(combo)) return;
  if (action === 'talk') {
    if (device.get().inputMode !== 'talk' || call.get().phase !== 'in') return;
    e.preventDefault();
    if (!e.repeat) devices.hold(true);
    return;
  }
  if (!anywhere.includes(action) && call.get().phase !== 'in') return;
  e.preventDefault();
  if (!e.repeat) run[action]();
});
addEventListener('keyup', (e) => {
  if (settings.get().keys.talk.split('+').at(-1) === e.code) devices.hold(false);
});
addEventListener('blur', () => devices.hold(false));
