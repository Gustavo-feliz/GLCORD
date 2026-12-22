import { useRef, useState, type FormEvent } from 'react';
import { normalizeCode, normalizeServerCode } from '../../../shared/constants.ts';
import type { CallDetails, CallSummary, Friend, PublicUser } from '../../../shared/types.ts';
import { api, errorText } from '../lib/api.ts';
import { app, confirmAction, openDm, openPanel, toast } from '../lib/app.ts';
import { ringPerson } from '../lib/rooms.ts';
import { callPath, navigate } from '../lib/router.ts';
import { useStore } from '../lib/store.ts';
import { Chat, Close, More, Pencil, Phone } from '../ui/icons.tsx';
import { ActionButton, Avatar, Menu, NameForm, presenceText, Terminal } from '../ui/parts.tsx';
import { PinWall, type PinWallHandle } from '../ui/PinWall.tsx';

export function Home() {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid max-w-6xl gap-y-10 px-4 py-4 sm:px-8 sm:py-8 xl:grid-cols-[minmax(0,1.5fr)_minmax(320px,1fr)] xl:gap-x-12">
        <CodeEntry />
        <Recents />
        <Friends />
      </div>
    </div>
  );
}

const people = (n: number) => (n === 1 ? '1 pessoa' : `${n} pessoas`);

/** Vai colocando os hífens enquanto a pessoa digita: 7k4mq2 vira GL-7K4M-Q2. */
function formatTyping(raw: string): string {
  const whole = normalizeCode(raw);
  if (whole) return whole;
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length < 2) return clean;
  const body = (clean.startsWith('GL') ? clean.slice(2) : clean).slice(0, 6);
  return ['GL', body.slice(0, 4), body.slice(4)].filter(Boolean).join('-');
}

function CodeEntry() {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const wall = useRef<PinWallHandle>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const server = normalizeServerCode(code);
    const whole = normalizeCode(code);
    if (server) navigate(`/convite/${server}`);
    else if (whole) navigate(callPath(whole));
    else {
      setError('Esse código não está completo. Ele é assim: GL-7K4M-Q2.');
      wall.current?.tap(2);
    }
  };
  return (
    <section className="overflow-hidden rounded-lg border border-linha xl:col-span-2">
      <PinWall ref={wall} text={code.replace(/-$/, '') || 'GLCORD'} mono={code !== ''} pin={7} className="h-36 w-full sm:h-56" />
      <form onSubmit={submit} className="grid gap-x-3 gap-y-3 border-t border-linha p-4 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:p-5">
        <label htmlFor="code" className="text-lg font-extrabold sm:col-span-3">Entrar com código</label>
        <input
          id="code" value={code} placeholder="GL-7K4M-Q2" autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} enterKeyHint="go"
          className="field min-h-14 font-mono text-2xl font-medium tracking-[-0.02em]"
          onChange={(e) => {
            const { value } = e.target;
            const erasing = value.length < code.length;
            setCode(erasing ? value.toUpperCase() : /^\s*s/i.test(value) || value.includes('/convite/') ? (normalizeServerCode(value) ?? value.toUpperCase()) : formatTyping(value));
            setError('');
            wall.current?.tap(0.6);
          }}
        />
        <button className="btn btn-main min-h-14 px-8 text-lg">Entrar</button>
        <ActionButton className="btn min-h-14 px-6" run={async () => navigate(callPath((await api<CallDetails>('POST', '/api/calls', {})).code))}>Criar chamada</ActionButton>
        <p role="alert" className="text-sm empty:hidden sm:col-span-3">{error}</p>
      </form>
    </section>
  );
}

const day = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' });
const hour = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const when = (time: number) => (new Date(time).toDateString() === new Date().toDateString() ? hour : day).format(time);

function Recents() {
  const recents = useStore(app, (s) => s.recents);
  const synced = useStore(app, (s) => s.synced);
  if (!synced) return null;
  return (
    <section className="min-w-0">
      <h2 className="text-lg font-extrabold">Chamadas recentes</h2>
      {recents.length === 0
        ? <Terminal>nenhuma chamada ainda</Terminal>
        : <ul className="mt-3 border-t border-linha">{recents.map((r) => <Recent key={r.id} item={r} />)}</ul>}
    </section>
  );
}

function Recent({ item }: { item: CallSummary }) {
  const [editing, setEditing] = useState(false);
  const save = async (value: string) => {
    setEditing(false);
    if (value.trim() === (item.nickname ?? '')) return;
    await api('PATCH', `/api/calls/${item.id}`, { nickname: value }).catch((e: unknown) => toast(errorText(e)));
  };
  return (
    <li className="flex min-h-16 items-center gap-1 border-b border-linha">
      {editing ? (
        <form className="flex flex-1 items-center gap-2 py-2" onSubmit={(e) => (e.preventDefault(), save(new FormData(e.currentTarget).get('nick') as string))}>
          <input name="nick" aria-label={`Apelido de ${item.code}`} className="field" autoFocus maxLength={40} defaultValue={item.nickname ?? ''} placeholder="Apelido, tipo Jogatina" onKeyDown={(e) => e.key === 'Escape' && setEditing(false)} />
          <button className="btn">Salvar</button>
        </form>
      ) : (
        <>
          <button type="button" onClick={() => navigate(callPath(item.code))} className="group grid min-h-16 min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 rounded-sm text-left sm:grid-cols-[auto_minmax(0,1fr)_auto]">
            <span className="font-mono text-lg font-medium underline decoration-transparent underline-offset-4 transition-colors group-hover:decoration-papel">{item.code}</span>
            <span className={`col-start-1 row-start-2 truncate text-suave sm:col-start-2 sm:row-start-1 ${item.nickname ? '' : 'max-sm:hidden'}`}>{item.nickname}</span>
            <span className={`font-mono text-[13px] ${item.nickname ? 'row-span-2 sm:row-span-1' : ''} ${item.online ? 'text-papel' : 'text-fraco'}`}>{item.online ? `${people(item.online)} agora` : when(item.lastUsedAt)}</span>
          </button>
          <button type="button" className="btn-icon" aria-label={`Apelidar ${item.code}`} title="Apelidar" onClick={() => setEditing(true)}><Pencil className="size-[18px]" /></button>
          <ActionButton className="btn-icon -mr-3" aria-label={`Remover ${item.code} da lista`} title="Remover da lista" run={() => api('DELETE', `/api/calls/${item.id}/recent`)}><Close className="size-[18px]" /></ActionButton>
        </>
      )}
    </li>
  );
}

const order = { online: 0, away: 1, dnd: 2, offline: 3 };

export const addFriend = async (name: string) => {
  const { user, relation } = await api<{ user: PublicUser; relation: string }>('POST', '/api/friends', { name });
  return relation === 'friends' ? `Você e ${user.name} são amigos.` : `Pedido enviado para ${user.name}.`;
};

function Friends() {
  const { friends, incoming, outgoing } = useStore(app, (s) => s.friends);
  const synced = useStore(app, (s) => s.synced);
  const [only, setOnly] = useState<'on' | 'all'>('all');
  const online = friends.filter((f) => f.presence !== 'offline');
  const sorted = [...(only === 'on' ? online : friends)].sort((a, b) => order[a.presence] - order[b.presence]);
  return (
    <section className="min-w-0">
      <div className="mb-4 flex items-center justify-between gap-4">
        <h2 className="text-lg font-extrabold">Amigos</h2>
        {friends.length > 0 && (
          <div className="flex gap-1 text-sm">
            {([['on', `Online ${online.length}`], ['all', `Todos ${friends.length}`]] as const).map(([id, text]) => <button key={id} type="button" aria-pressed={only === id} onClick={() => setOnly(id)} className={`min-h-11 rounded-md px-3 font-semibold transition-colors md:min-h-9 ${only === id ? 'bg-s2' : 'text-suave hover:text-papel'}`}>{text}</button>)}
          </div>
        )}
      </div>
      <NameForm label="Adicionar por nome" button="Adicionar" submit={addFriend} />
      <div className="mt-5">
        {incoming.map((u) => (
          <div key={u.id} className="mb-2 rounded-lg border border-coral p-3">
            <p className="flex min-w-0 items-center gap-3"><Avatar user={u} /><span className="min-w-0"><b className="break-words">{u.name}</b> quer ser seu amigo</span></p>
            <div className="mt-3 flex gap-2">
              <ActionButton className="btn btn-main btn-sm flex-1" run={() => api('POST', '/api/friends', { userId: u.id })}>Aceitar</ActionButton>
              <ActionButton className="btn btn-sm flex-1" run={() => api('DELETE', `/api/friends/${u.id}`)}>Recusar</ActionButton>
            </div>
          </div>
        ))}
        {synced && online.length === 0 && <Terminal>nenhum amigo online</Terminal>}
        <ul>{sorted.map((f) => <FriendRow key={f.id} friend={f} />)}</ul>
        {outgoing.map((u) => (
          <div key={u.id} className="flex min-h-16 items-center gap-3 border-b border-linha">
            <Avatar user={u} />
            <span className="min-w-0 flex-1 truncate text-suave">{u.name}<span className="block text-sm text-fraco">pedido enviado</span></span>
            <ActionButton run={() => api('DELETE', `/api/friends/${u.id}`)}>Cancelar</ActionButton>
          </div>
        ))}
      </div>
    </section>
  );
}

function FriendRow({ friend }: { friend: Friend }) {
  return (
    <li className="flex min-h-16 items-center gap-1 border-b border-linha">
      <button type="button" aria-label={`Conversar com ${friend.name}`} onClick={async () => {
        try {
          navigate(await openDm(friend.id));
        } catch (error) {
          toast(errorText(error));
        }
      }} className={`flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-md text-left ${friend.presence === 'offline' ? 'text-suave' : ''}`}>
        <Avatar user={friend} presence={friend.presence} />
        <span className="min-w-0"><span className="block truncate font-bold">{friend.name}</span><span className="block truncate text-sm text-suave">{friend.inCall ? 'em chamada' : friend.statusText || presenceText[friend.presence]}</span></span>
        <Chat className="ml-auto size-[18px] text-fraco max-sm:hidden" />
      </button>
      <ActionButton className="btn-icon" aria-label={`Ligar para ${friend.name}`} title="Ligar" run={() => ringPerson(friend.id)}><Phone className="size-[18px]" /></ActionButton>
      <Menu label={`Mais opções de ${friend.name}`} trigger={<More />} triggerClass="btn-icon -mr-2">
        {(close) => (
          <>
            <button type="button" className="item" onClick={() => (close(), openPanel({ name: 'profile', userId: friend.id }))}>Ver perfil</button>
            <button type="button" className="item" onClick={async () => {
              close();
              if (await confirmAction(`${friend.name} sai da sua lista de amigos.`, 'Remover')) await api('DELETE', `/api/friends/${friend.id}`).catch((e: unknown) => toast(errorText(e)));
            }}>Remover amigo</button>
            <button type="button" className="item" onClick={async () => {
              close();
              if (await confirmAction(`${friend.name} não vai mais te achar, te chamar nem ver se você está online.`, 'Bloquear')) await api('PUT', `/api/blocks/${friend.id}`).catch((e: unknown) => toast(errorText(e)));
            }}>Bloquear</button>
          </>
        )}
      </Menu>
    </li>
  );
}
