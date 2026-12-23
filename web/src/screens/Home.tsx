import { useState, type FormEvent } from 'react';
import { nameKey, normalizeCode, normalizeServerCode } from '../../../shared/constants.ts';
import type { CallDetails, CallSummary, Friend, PublicUser } from '../../../shared/types.ts';
import { api, errorText } from '../lib/api.ts';
import { app, openDm, toast } from '../lib/app.ts';
import { enterVoice, ringPerson } from '../lib/rooms.ts';
import { callPath, navigate } from '../lib/router.ts';
import { useStore } from '../lib/store.ts';
import { useCode } from '../lib/streamer.ts';
import { clock } from '../lib/time.ts';
import { personMenu } from '../shell/menus.tsx';
import { onMenu, openMenuAt } from '../ui/ContextMenu.tsx';
import { AddPerson, Chat, Close, More, Pencil, People, Phone, Search } from '../ui/icons.tsx';
import { ActionButton, Avatar, NameForm, presenceText, ServerIcon, Terminal } from '../ui/parts.tsx';

type Tab = 'on' | 'all' | 'pending' | 'add';

/** Início: amigos no meio, chamada rápida e quem está ativo do lado. */
export function Home() {
  const { friends, incoming, outgoing } = useStore(app, (s) => s.friends);
  const synced = useStore(app, (s) => s.synced);
  const [picked, setTab] = useState<Tab | null>(null);
  const online = friends.filter((f) => f.presence !== 'offline').length;
  // Sem escolha ainda: abre onde há o que ver.
  const tab: Tab = picked ?? (incoming.length ? 'pending' : friends.length === 0 ? 'add' : online ? 'on' : 'all');
  const tabs: [Tab, string, number][] = [['on', 'Online', 0], ['all', 'Todos', 0], ['pending', 'Pendentes', incoming.length]];
  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-1 overflow-x-auto border-b border-trilho px-3 [scrollbar-width:none] sm:gap-2 sm:px-4">
        <h1 className="flex shrink-0 items-center gap-2 pr-2 font-bold max-sm:sr-only"><People className="text-fraco" />Amigos</h1>
        <span className="h-6 w-px shrink-0 bg-linha max-sm:hidden" />
        {tabs.map(([id, text, n]) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)} className={`flex min-h-11 shrink-0 items-center gap-1.5 rounded-md px-3 text-[15px] font-medium transition-colors md:min-h-7.5 ${tab === id ? 'bg-s2 text-papel' : 'text-suave hover:bg-s1 hover:text-papel'}`}>{text}{n > 0 && <span className="grid h-4.5 min-w-4.5 place-items-center rounded-full bg-perigo px-1 text-[11px] font-bold text-white">{n}</span>}</button>)}
        <button type="button" aria-pressed={tab === 'add'} onClick={() => setTab('add')} className={`min-h-11 shrink-0 rounded-md px-3 text-[15px] font-semibold transition-colors md:min-h-7.5 ${tab === 'add' ? 'text-coral' : 'bg-coral text-sobre'}`}><AddPerson className="sm:hidden" /><span className="max-sm:sr-only">Adicionar amigo</span></button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto max-xl:flex max-xl:flex-col max-xl:gap-6 max-xl:py-4 xl:flex xl:overflow-hidden">
        <aside aria-label="Chamadas" className="flex flex-col gap-7 max-xl:contents max-xl:[&>*]:order-3 max-xl:[&>*]:mx-4 max-xl:[&>*:first-child]:order-1 xl:order-2 xl:w-90 xl:p-4 xl:shrink-0 xl:overflow-y-auto xl:border-l xl:border-trilho">
          <CodeEntry />
          <Active />
          <Recents />
        </aside>
        <section className="min-w-0 px-4 max-xl:order-2 sm:px-6 xl:flex-1 xl:pb-8 xl:overflow-y-auto xl:pt-4">
          {tab === 'add' ? <div onFocusCapture={() => setTab('add')}><AddFriend empty={friends.length === 0} /></div> : tab === 'pending' ? <PendingList incoming={incoming} outgoing={outgoing} /> : <FriendList only={tab} ready={synced} />}
        </section>
      </div>
    </>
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
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const server = normalizeServerCode(code);
    const whole = normalizeCode(code);
    if (server) navigate(`/convite/${server}`);
    else if (whole) navigate(callPath(whole));
    else setError('Esse código não está completo. Ele é assim: GL-7K4M-Q2.');
  };
  return (
    <section className="cartao p-4">
      <h2 className="font-bold">Chamada rápida</h2>
      <p className="mt-0.5 text-sm text-suave">Crie uma e mande o código. Cabem 8 pessoas.</p>
      <ActionButton className="btn btn-main mt-3 w-full" run={async () => navigate(callPath((await api<CallDetails>('POST', '/api/calls', {})).code))}><Phone className="size-[18px]" />Criar chamada</ActionButton>
      <form onSubmit={submit} className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] gap-2">
        <label htmlFor="code" className="col-span-2 text-sm text-suave">Entrar com código</label>
        <input
          id="code" value={code} placeholder="GL-7K4M-Q2" autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} enterKeyHint="go"
          className="field font-mono text-lg font-medium tracking-[-0.02em]"
          onChange={(e) => {
            const { value } = e.target;
            const erasing = value.length < code.length;
            setCode(erasing ? value.toUpperCase() : /^\s*s/i.test(value) || value.includes('/convite/') ? (normalizeServerCode(value) ?? value.toUpperCase()) : formatTyping(value));
            setError('');
          }}
        />
        <button className="btn">Entrar</button>
        <p role="alert" className="col-span-2 text-sm empty:hidden">{error}</p>
      </form>
    </section>
  );
}

/** Quem está em voz agora nos meus servidores, e amigos em chamada. */
function Active() {
  const servers = useStore(app, (s) => s.servers);
  const me = useStore(app, (s) => s.me)!;
  const rooms = servers.flatMap((s) => s.channels.filter((c) => s.voice[c.id]?.length).map((c) => ({ server: s, channel: c, people: s.voice[c.id]! })));
  const inVoice = new Set(rooms.flatMap((r) => r.people.map((p) => p.user.id)));
  const calling = useStore(app, (s) => s.friends.friends.filter((f) => f.inCall)).filter((f) => !inVoice.has(f.id));
  return (
    <section>
      <h2 className="font-bold">Ativo agora</h2>
      {rooms.length + calling.length === 0 && <p className="mt-1 text-sm text-suave">Ninguém na voz. Quando alguém entrar em uma chamada, aparece aqui.</p>}
      <ul className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-2 empty:hidden">
        {rooms.map(({ server, channel, people: list }) => (
          <li key={channel.id} className="cartao p-3">
            <div className="flex items-center gap-3"><ServerIcon server={server} className="size-9 text-xs" /><p className="min-w-0 flex-1"><b className="block truncate text-[15px]">{channel.name}</b><span className="block truncate text-sm text-suave">{server.name}</span></p>
              {!list.some((p) => p.user.id === me.id) && <ActionButton run={() => enterVoice(channel.id)} aria-label={`Entrar em ${channel.name}`}>Entrar</ActionButton>}</div>
            <p className="mt-3 flex items-center gap-2 text-sm text-suave"><span className="flex -space-x-1.5">{list.slice(0, 5).map((p) => <span key={p.user.id} className="rounded-full border-2 border-lado"><Avatar user={p.user} className="size-6 text-[10px]" /></span>)}</span><span className="truncate">{list.map((p) => p.user.name).join(', ')}</span></p>
          </li>
        ))}
        {calling.map((f) => <li key={f.id} className="cartao flex items-center gap-3 p-3"><Avatar user={f} className="size-9 text-xs" /><p className="min-w-0"><b className="block truncate text-[15px]">{f.name}</b><span className="text-sm text-suave">em chamada</span></p></li>)}
      </ul>
    </section>
  );
}

const day = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' });
const when = (time: number) => (new Date(time).toDateString() === new Date().toDateString() ? clock(time) : day.format(time));

function Recents() {
  const recents = useStore(app, (s) => s.recents);
  const synced = useStore(app, (s) => s.synced);
  if (!synced) return null;
  return (
    <section className="min-w-0">
      <h2 className="font-bold">Chamadas recentes</h2>
      {recents.length === 0 ? <Terminal>nenhuma chamada ainda</Terminal> : <ul className="mt-2 -mx-2">{recents.map((r) => <Recent key={r.id} item={r} />)}</ul>}
    </section>
  );
}

function Recent({ item }: { item: CallSummary }) {
  const [editing, setEditing] = useState(false);
  const code = useCode(item.code);
  const save = async (value: string) => {
    setEditing(false);
    if (value.trim() === (item.nickname ?? '')) return;
    await api('PATCH', `/api/calls/${item.id}`, { nickname: value }).catch((e: unknown) => toast(errorText(e)));
  };
  return (
    <li className="group flex min-h-13 items-center rounded-md transition-colors hover:bg-s1">
      {editing ? (
        <form className="flex flex-1 items-center gap-2 p-1.5" onSubmit={(e) => (e.preventDefault(), save(new FormData(e.currentTarget).get('nick') as string))}>
          <input name="nick" aria-label={`Apelido de ${item.code}`} className="field" autoFocus maxLength={40} defaultValue={item.nickname ?? ''} placeholder="Apelido, tipo Jogatina" onKeyDown={(e) => e.key === 'Escape' && setEditing(false)} />
          <button className="btn">Salvar</button>
        </form>
      ) : (
        <>
          <button type="button" onClick={() => navigate(callPath(item.code))} className="min-h-13 min-w-0 flex-1 px-2 text-left">
            <span className={`block truncate font-medium ${item.nickname ? '' : 'font-mono'}`}>{item.nickname ?? code}</span>
            <span className="flex gap-2 text-[13px] text-suave">{item.nickname && <span className="font-mono">{code}</span>}<span className={item.online ? 'text-verde' : 'text-fraco'}>{item.online ? `${people(item.online)} agora` : when(item.lastUsedAt)}</span></span>
          </button>
          <span className="flex pr-1 transition-opacity focus-within:opacity-100 group-hover:opacity-100 pointer-fine:opacity-0">
            <button type="button" className="btn-icon" aria-label={`Apelidar ${item.code}`} title="Apelidar" onClick={() => setEditing(true)}><Pencil className="size-[18px]" /></button>
            <ActionButton className="btn-icon" aria-label={`Remover ${item.code} da lista`} title="Remover da lista" run={() => api('DELETE', `/api/calls/${item.id}/recent`)}><Close className="size-[18px]" /></ActionButton>
          </span>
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

function AddFriend({ empty }: { empty: boolean }) {
  const me = useStore(app, (s) => s.me)!;
  return (
    <div className="max-w-2xl pt-3">
      <h2 className="text-xl font-bold">Adicionar amigo</h2>
      <p className="mt-1 mb-4 text-suave">Escreva o nome exato de quem você procura. O seu, para passar aos outros, é <b className="text-papel">{me.name}</b>.</p>
      <NameForm label="Adicionar por nome" button="Adicionar" submit={addFriend} />
      {empty && <div className="mt-6 border-t border-linha pt-3"><Terminal>nenhum amigo ainda</Terminal></div>}
    </div>
  );
}

function PendingList({ incoming, outgoing }: { incoming: PublicUser[]; outgoing: PublicUser[] }) {
  if (incoming.length + outgoing.length === 0) return <Terminal>nenhum pedido esperando</Terminal>;
  return (
    <>
      {incoming.length > 0 && <h2 className="pt-3 pb-1 text-sm font-semibold text-fraco">Recebidos, {incoming.length}</h2>}
      {incoming.map((u) => (
        <div key={u.id} className="flex min-h-16 flex-wrap items-center gap-3 border-t border-linha py-2">
          <Avatar user={u} /><p className="min-w-40 flex-1"><b className="break-words">{u.name}</b> quer ser seu amigo</p>
          <ActionButton className="btn btn-main btn-sm" run={() => api('POST', '/api/friends', { userId: u.id })}>Aceitar</ActionButton>
          <ActionButton run={() => api('DELETE', `/api/friends/${u.id}`)}>Recusar</ActionButton>
        </div>
      ))}
      {outgoing.length > 0 && <h2 className="pt-5 pb-1 text-sm font-semibold text-fraco">Enviados, {outgoing.length}</h2>}
      {outgoing.map((u) => (
        <div key={u.id} className="flex min-h-16 items-center gap-3 border-t border-linha">
          <Avatar user={u} /><span className="min-w-0 flex-1 truncate"><b>{u.name}</b><span className="block text-sm text-suave">pedido enviado</span></span>
          <ActionButton run={() => api('DELETE', `/api/friends/${u.id}`)}>Cancelar</ActionButton>
        </div>
      ))}
    </>
  );
}

function FriendList({ only, ready }: { only: 'on' | 'all'; ready: boolean }) {
  const friends = useStore(app, (s) => s.friends.friends);
  const [text, setText] = useState('');
  const base = only === 'on' ? friends.filter((f) => f.presence !== 'offline') : friends;
  const shown = base.filter((f) => nameKey(f.name).includes(nameKey(text))).sort((a, b) => order[a.presence] - order[b.presence] || a.name.localeCompare(b.name));
  if (!ready) return null;
  if (base.length === 0) return <Terminal>{only === 'on' ? 'nenhum amigo online' : 'nenhum amigo ainda'}</Terminal>;
  return (
    <>
      <label className="relative block"><Search className="absolute top-1/2 right-3 size-4 -translate-y-1/2 text-fraco" /><input className="field pr-10 md:min-h-9" aria-label="Procurar amigo" placeholder="Procurar" value={text} onChange={(e) => setText(e.target.value)} /></label>
      <h2 className="pt-5 pb-2 text-sm font-semibold text-fraco">{only === 'on' ? 'Online' : 'Todos os amigos'}, {shown.length}</h2>
      <ul>{shown.map((f) => <FriendRow key={f.id} friend={f} />)}</ul>
    </>
  );
}

function FriendRow({ friend }: { friend: Friend }) {
  const round = 'grid size-11 shrink-0 place-items-center rounded-full bg-lado text-suave transition-colors hover:text-papel md:size-9';
  return (
    <li {...onMenu(friend.name, () => personMenu(friend))} className="-mx-2 flex min-h-15.5 items-center gap-2 border-t border-linha px-2 transition-colors hover:rounded-md hover:bg-s1 hover:[--fundo:var(--color-s1)]">
      <button type="button" aria-label={`Conversar com ${friend.name}`} onClick={async () => {
        try {
          navigate(await openDm(friend.id));
        } catch (error) {
          toast(errorText(error));
        }
      }} className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-md text-left">
        <Avatar user={friend} presence={friend.presence} className="size-9 text-xs" />
        <span className={`min-w-0 ${friend.presence === 'offline' ? 'text-suave' : ''}`}><span className="block truncate font-semibold">{friend.name}</span><span className="block truncate text-sm text-suave">{friend.inCall ? 'em chamada' : friend.statusText || presenceText[friend.presence]}</span></span>
        <span className={`${round} ml-auto max-sm:hidden`}><Chat className="size-[18px]" /></span>
      </button>
      <ActionButton className={round} aria-label={`Ligar para ${friend.name}`} title="Ligar" run={() => ringPerson(friend.id)}><Phone className="size-[18px]" /></ActionButton>
      <button type="button" className={round} aria-label={`Mais opções de ${friend.name}`} title="Mais opções" onClick={(e) => openMenuAt(e.currentTarget, friend.name, personMenu(friend))}><More className="size-[18px]" /></button>
    </li>
  );
}
