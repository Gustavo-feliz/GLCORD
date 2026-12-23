import { useEffect, useMemo, useState } from 'react';
import type { CallDetails, Channel, ServerInfo, ServerMember } from '../../../shared/types.ts';
import { call } from '../call/engine.ts';
import { Chat, ChatTools } from '../chat/Chat.tsx';
import { api, errorText } from '../lib/api.ts';
import { app, loadMembers, openPanel, socket } from '../lib/app.ts';
import { can, enterVoice, nameIn, ringPerson, tintIn } from '../lib/rooms.ts';
import { navigate } from '../lib/router.ts';
import { readLocal, useStore, writeLocal } from '../lib/store.ts';
import { personMenu } from '../shell/menus.tsx';
import { rememberChannel, serverPath } from '../shell/Shell.tsx';
import { onMenu } from '../ui/ContextMenu.tsx';
import { Back, Clock, Crown, Hash, Lock, People, Phone, Sound } from '../ui/icons.tsx';
import { ActionButton, Avatar, presenceText, ServerIcon, Terminal } from '../ui/parts.tsx';
import { CallRoom, useDropFiles } from './CallRoom.tsx';

export function ServerView({ id, channel: channelId }: { id: string; channel: string | null }) {
  const server = useStore(app, (s) => s.servers.find((x) => x.id === id));
  const synced = useStore(app, (s) => s.synced);
  const connected = useStore(app, (s) => s.connected);
  const inside = useStore(call, (s) => (s.phase === 'in' ? s.call!.id : null));
  const channel = server?.channels.find((c) => c.id === channelId);
  useEffect(() => {
    if (connected) loadMembers(id);
  }, [id, connected]);
  // Canal apagado, ou servidor aberto na tela grande: vai para o último canal visto.
  const next = server && !channel ? serverPath(server) : null;
  useEffect(() => {
    if (next && next !== location.pathname && (channelId || matchMedia('(min-width: 768px)').matches)) navigate(next, true);
  }, [next, channelId]);
  useEffect(() => {
    if (channel) rememberChannel(id, channel.id);
  }, [id, channel]);

  if (!server) return synced ? <Empty text="esse servidor não existe mais ou você saiu dele" /> : null;
  if (!channel) return server.channels.length === 0 ? <Empty text="este servidor ainda não tem canais" /> : null;
  if (channel.kind === 'voice') return inside === channel.id ? <CallRoom /> : <VoiceDoor key={channel.id} server={server} channel={channel} />;
  return <TextRoom key={channel.id} server={server} channel={channel} />;
}

const Empty = ({ text }: { text: string }) => (
  <div className="p-6"><Terminal>{text}</Terminal><button type="button" className="btn mt-3" onClick={() => navigate('/')}>Ir para o início</button></div>
);

function TextRoom({ server, channel }: { server: ServerInfo; channel: Channel }) {
  const members = useStore(app, (s) => s.members[server.id]);
  const [shown, setShown] = useState(() => readLocal('members', true));
  const [drawer, setDrawer] = useState(false);
  const { zone, cover } = useDropFiles(channel.id);
  const people = useMemo(() => members?.map((m) => m.user) ?? [], [members]);
  const toggle = () => {
    if (!matchMedia('(min-width: 1024px)').matches) return setDrawer(!drawer);
    setShown(!shown);
    writeLocal('members', !shown);
  };
  return (
    <div className="relative flex min-h-0 flex-1 flex-col" {...zone}>
      <header className="flex h-14 shrink-0 items-center gap-1 border-b border-trilho px-2 sm:px-4 md:h-12">
        <button type="button" className="btn-icon md:hidden" aria-label="Voltar para os canais" onClick={() => navigate(`/s/${server.id}`)}><Back /></button>
        <Hash className="text-fraco" />
        <h1 className="ml-1.5 min-w-0 truncate font-bold">{channel.name}</h1>
        {channel.locked && <Lock className="size-4 shrink-0 text-fraco" />}
        {channel.topic && <p className="ml-3 truncate border-l border-borda pl-3 text-sm text-suave max-sm:hidden" title={channel.topic}>{channel.topic}</p>}
        <span className="flex-1" />
        <ChatTools roomId={channel.id} />
        <button type="button" className="btn-icon" aria-label="Pessoas do servidor" title="Pessoas do servidor" aria-pressed={shown} onClick={toggle}><People /></button>
      </header>
      <div className="relative flex min-h-0 flex-1">
        <Chat roomId={channel.id} people={people} placeholder={`Mensagem em #${channel.name}`} moderator={can(server, 'messages')} canPin={can(server, 'messages')} tint={tintIn(server)} server={server} slowmode={channel.slowmode}
          intro={<Intro mark={<span className="grid size-17 place-items-center rounded-full bg-s2"><Hash className="size-9" /></span>} title={`#${channel.name}`} text={channel.topic || `Aqui começa a conversa de #${channel.name}, em ${server.name}.`} />} />
        <Members server={server} members={members} className={`${shown ? 'lg:block' : ''} ${drawer ? 'max-lg:block' : ''} hidden max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:z-20`} />
      </div>
      {cover}
    </div>
  );
}

const Intro = ({ mark, title, text }: { mark: React.ReactNode; title: string; text: string }) => (
  <div className="pt-10 pb-2">{mark}<h2 className="mt-3 text-3xl font-extrabold [overflow-wrap:anywhere]">{title}</h2><p className="mt-1 max-w-prose text-suave">{text}</p></div>
);

export function Members({ server, members, className }: { server: ServerInfo; members: ServerMember[] | undefined; className: string }) {
  const tint = tintIn(server);
  const online = members?.filter((m) => m.presence !== 'offline') ?? [];
  const groups = [
    ...server.roles.map((r) => [r.name, online.filter((m) => server.roles.find((x) => m.roleIds.includes(x.id))?.id === r.id)] as const),
    ['Online', online.filter((m) => m.roleIds.length === 0)] as const,
    ['Offline', members?.filter((m) => m.presence === 'offline') ?? []] as const,
  ];
  return (
    <aside aria-label="Pessoas" className={`w-60 shrink-0 overflow-y-auto bg-lado px-2 pb-4 [--fundo:var(--color-lado)] ${className}`}>
      {groups.map(([name, list]) => list.length > 0 && (
        <section key={name}>
          <h2 className="px-2 pt-5 pb-1.5 text-xs font-semibold text-fraco">{name}, {list.length}</h2>
          <ul>{list.map((m) => (
            <li key={m.user.id} {...onMenu(m.user.name, () => personMenu(m.user, server))}><button type="button" onClick={() => openPanel({ name: 'profile', userId: m.user.id })} className={`flex min-h-11 w-full items-center gap-3 rounded-md px-2 text-left transition-colors hover:bg-s1 hover:[--fundo:var(--color-s1)] ${m.presence === 'offline' ? 'opacity-45 hover:opacity-100' : ''}`}>
              <Avatar user={m.user} presence={m.presence} className="size-8 text-xs" />
              <span className="min-w-0 flex-1"><span className="flex items-center gap-1.5 text-[15px] leading-5 font-medium"><span className="truncate" style={{ color: tint(m.user.id) }}>{m.nickname || m.user.name}</span>{server.ownerId === m.user.id && <Crown aria-label="Dono" className="size-3.5 text-[#e8b93c]" />}{m.timeoutUntil > 0 && <Clock aria-label="De castigo" className="size-3.5 text-perigo" />}</span>{(m.inCall || m.user.statusText) && <span className="block truncate text-xs text-suave">{m.inCall ? 'em chamada' : m.user.statusText}</span>}</span>
            </button></li>
          ))}</ul>
        </section>
      ))}
    </aside>
  );
}

/** Quem chega pelo link de um canal de voz vê quem está lá antes de entrar. */
function VoiceDoor({ server, channel }: { server: ServerInfo; channel: Channel }) {
  const inside = server.voice[channel.id] ?? [];
  const full = channel.userLimit > 0 && inside.length >= channel.userLimit;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-trilho">
      <header className="flex h-14 shrink-0 items-center px-2 md:hidden"><button type="button" className="btn-icon" aria-label="Voltar para os canais" onClick={() => navigate(`/s/${server.id}`)}><Back /></button></header>
      <div className="m-auto w-full max-w-md p-6 text-center">
        {inside.length > 0 && <ul className="mb-6 flex flex-wrap justify-center gap-4">{inside.map((p) => <li key={p.user.id} className="w-20"><Avatar user={p.user} className="size-16 text-xl" /><span className="mt-1.5 block truncate text-sm font-medium">{nameIn(server.id, p.user)}</span>{p.screen && <span className="text-xs text-suave">mostrando a tela</span>}</li>)}</ul>}
        <h1 className="text-3xl font-extrabold [overflow-wrap:anywhere]">{channel.name}</h1>
        <p className="mt-2 text-suave">{channel.topic || (inside.length === 0 ? 'Ninguém na voz agora.' : inside.length === 1 ? '1 pessoa na voz.' : `${inside.length} pessoas na voz.`)}{channel.userLimit > 0 && ` Cabem ${channel.userLimit}.`}</p>
        <ActionButton className="btn mt-6 min-h-12 bg-verde px-8 text-sobre hover:brightness-110" disabled={full} run={() => enterVoice(channel.id)}>{full ? 'Canal cheio' : 'Entrar na voz'}</ActionButton>
      </div>
    </div>
  );
}

export function DmView({ id }: { id: string }) {
  const [details, setDetails] = useState<CallDetails | null>(null);
  const [error, setError] = useState('');
  const inside = useStore(call, (s) => s.phase === 'in' && s.call!.id === id);
  const room = useStore(app, (s) => s.dms.find((d) => d.id === id));
  const me = useStore(app, (s) => s.me)!;
  const [waiting, setWaiting] = useState(false);
  const { zone, cover } = useDropFiles(id);
  useEffect(() => {
    let live = true;
    api<CallDetails>('GET', `/api/calls/${id}`).then((d) => live && setDetails(d), (e: unknown) => live && setError(errorText(e)));
    return () => void (live = false);
  }, [id]);
  // A outra pessoa já está na voz desta conversa?
  const connected = useStore(app, (s) => s.connected);
  useEffect(() => {
    if (inside || !connected) return setWaiting(false);
    const check = (peers: { user: { id: string } }[]) => setWaiting(peers.some((p) => p.user.id !== me.id));
    return watchRoster(id, check);
  }, [id, inside, connected, me.id]);
  if (error) return <Empty text={error.toLowerCase()} />;
  const other = room?.user ?? details?.members.find((m) => m.id !== me.id);
  if (!details || !other) return null;
  if (inside) return <CallRoom />;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col" {...zone}>
      <header className="flex h-14 shrink-0 items-center gap-1 border-b border-trilho px-2 sm:px-4 md:h-12">
        <button type="button" className="btn-icon md:hidden" aria-label="Voltar para o início" onClick={() => navigate('/')}><Back /></button>
        <button type="button" onClick={() => openPanel({ name: 'profile', userId: other.id })} className="flex min-h-11 min-w-0 items-center gap-3 rounded-md px-1 text-left">
          <Avatar user={other} presence={room?.user.presence} className="size-8 text-xs" />
          <span className="min-w-0"><h1 className="truncate leading-5 font-bold">{other.name}</h1>{room && <span className="block truncate text-xs text-suave">{room.user.inCall ? 'em chamada' : room.user.statusText || presenceText[room.user.presence]}</span>}</span>
        </button>
        <span className="flex-1" />
        <ActionButton className="btn-icon" aria-label={`Ligar para ${other.name}`} title="Ligar" run={() => ringPerson(other.id)}><Phone /></ActionButton>
        <ChatTools roomId={id} />
      </header>
      {waiting && <p className="flex items-center gap-3 bg-[color-mix(in_srgb,var(--color-verde)_18%,var(--color-tinta))] px-4 py-2"><Sound className="text-verde" /><span className="flex-1"><b>{other.name}</b> está na voz desta conversa.</span><ActionButton className="btn btn-main btn-sm" run={() => enterVoice(id)}>Entrar</ActionButton></p>}
      <Chat key={id} roomId={id} people={[other, me]} placeholder={`Mensagem para ${other.name}`} intro={<Intro mark={<Avatar user={other} className="size-20 text-2xl" />} title={other.name} text={`Aqui começa a conversa entre você e ${other.name}. Só vocês dois leem.`} />} />
      {cover}
    </div>
  );
}

function watchRoster(id: string, seen: (peers: { user: { id: string } }[]) => void) {
  const roster = (r: { callId: string; peers: { user: { id: string } }[] }) => r.callId === id && seen(r.peers);
  socket.on('call:roster', roster);
  // O chat desta conversa já assina a sala; aqui só pega quem está lá agora.
  socket.emit('call:subscribe', { callId: id }, (reply) => reply.ok && seen(reply.peers));
  return () => void socket.off('call:roster', roster);
}

interface Preview {
  id: string;
  name: string;
  description: string;
  color: string;
  icon: string | null;
  banner: string | null;
  members: number;
  online: number;
  joined: boolean;
}

export function InvitePage({ code }: { code: string }) {
  const [server, setServer] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    api<Preview>('POST', '/api/servers/preview', { code }).then((s) => live && setServer(s), (e: unknown) => live && setError(errorText(e)));
    return () => void (live = false);
  }, [code]);
  if (error) return <Empty text={error.toLowerCase()} />;
  if (!server) return null;
  const open = () => navigate(`/s/${server.id}`);
  return (
    <div className="flex min-h-0 flex-1 overflow-y-auto p-4">
      <article className="m-auto w-full max-w-md overflow-hidden rounded-lg bg-lado [box-shadow:var(--shadow-alto)]">
        {server.banner ? <img src={server.banner} alt="" className="h-36 w-full object-cover" /> : <div className="h-36" style={{ background: server.color }} />}
        <div className="p-6">
          <ServerIcon server={server} className="-mt-16 mb-4 size-20 rounded-[30%] border-4 border-lado text-2xl" />
          <h1 className="text-3xl font-extrabold break-words">{server.name}</h1>
          {server.description && <p className="mt-2 text-suave">{server.description}</p>}
          <p className="mt-3 text-sm text-suave">{server.members === 1 ? '1 pessoa' : `${server.members} pessoas`}, {server.online} online</p>
          {server.joined ? <button type="button" className="btn btn-main mt-6 min-h-14 w-full text-lg" onClick={open}>Abrir servidor</button>
            : <ActionButton className="btn btn-main mt-6 min-h-14 w-full text-lg" run={async () => {
              await api('POST', '/api/servers/enter', { code });
              open();
            }}>Entrar no servidor</ActionButton>}
        </div>
      </article>
    </div>
  );
}
