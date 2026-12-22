import { useMemo, useState } from 'react';
import { nameKey } from '../../../shared/constants.ts';
import { errorText } from '../lib/api.ts';
import { app, openDm, openPanel, toast } from '../lib/app.ts';
import { enterVoice } from '../lib/rooms.ts';
import { callPath, navigate } from '../lib/router.ts';
import { serverPath } from '../shell/Shell.tsx';
import { useStore } from '../lib/store.ts';
import { Bars, Hash } from './icons.tsx';
import { Avatar, Dialog, ServerIcon, Terminal } from './parts.tsx';

/** Ctrl + K: digita um pedaço do nome e vai. */
export function QuickSwitch() {
  const { servers, friends, recents } = useStore(app, (s) => s);
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const all = useMemo(() => [
    ...friends.friends.map((f) => ({ id: f.id, name: f.name, place: 'conversa', icon: <Avatar user={f} presence={f.presence} className="size-8 text-xs" />, go: () => openDm(f.id).then(navigate) })),
    ...servers.flatMap((s) => [
      { id: s.id, name: s.name, place: 'servidor', icon: <ServerIcon server={s} className="size-8 text-xs" />, go: async () => navigate(serverPath(s)) },
      ...s.channels.map((c) => ({ id: c.id, name: c.name, place: s.name, icon: <span className="grid size-8 place-items-center text-suave">{c.kind === 'voice' ? <Bars /> : <Hash />}</span>, go: async () => (c.kind === 'voice' ? void enterVoice(c.id) : navigate(`/s/${s.id}/${c.id}`)) })),
    ]),
    ...recents.map((r) => ({ id: r.id, name: r.nickname ?? r.code, place: 'chamada', icon: <span className="grid size-8 place-items-center text-suave"><Bars /></span>, go: async () => navigate(callPath(r.code)) })),
  ], [friends, servers, recents]);
  const wanted = nameKey(text);
  const found = all.filter((x) => nameKey(`${x.name} ${x.place}`).includes(wanted)).sort((a, b) => Number(!nameKey(a.name).startsWith(wanted)) - Number(!nameKey(b.name).startsWith(wanted))).slice(0, 9);
  const go = (i: number) => {
    openPanel(null);
    found[i]?.go().catch((e: unknown) => toast(errorText(e)));
  };
  return (
    <Dialog title="Ir para" onClose={() => openPanel(null)}>
      <input className="field field-big" autoFocus aria-label="Nome da pessoa, canal ou servidor" placeholder="Pessoa, canal ou servidor" value={text} onChange={(e) => (setText(e.target.value), setAt(0))} onKeyDown={(e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') (e.preventDefault(), setAt((at + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % Math.max(1, found.length)));
        if (e.key === 'Enter') (e.preventDefault(), go(at));
      }} />
      <ul className="mt-3 min-h-64">
        {found.length === 0 && <Terminal>nada com esse nome</Terminal>}
        {found.map((x, i) => <li key={`${x.place}${x.id}`}><button type="button" onClick={() => go(i)} className={`flex min-h-12 w-full items-center gap-3 rounded-md px-2 text-left ${i === at ? 'bg-s2' : 'hover:bg-s1'}`}>{x.icon}<span className="min-w-0 flex-1 truncate font-semibold">{x.name}</span><span className="truncate text-sm text-fraco">{x.place}</span></button></li>)}
      </ul>
    </Dialog>
  );
}
