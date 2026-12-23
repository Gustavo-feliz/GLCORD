import { useEffect, useState, type ReactNode } from 'react';
import type { Channel, ServerInfo, Status } from '../../../shared/types.ts';
import { call, canShareScreen, engine } from '../call/engine.ts';
import { devices, media } from '../call/media.ts';
import { api, errorText } from '../lib/api.ts';
import { app, openPanel, toast } from '../lib/app.ts';
import { badgeOf } from '../lib/notify.ts';
import { can, enterVoice, isOwner, nameIn, sectionsOf } from '../lib/rooms.ts';
import { navigate, roomPath, usePath, type Route } from '../lib/router.ts';
import { comboText, settings } from '../lib/settings.ts';
import { readLocal, useStore, writeLocal } from '../lib/store.ts';
import { useCode } from '../lib/streamer.ts';
import { onMenu } from '../ui/ContextMenu.tsx';
import { AddPerson, Bell, BellOff, Cam, CamOff, Close, Down, Ears, EarsOff, Gear, Hangup, Hash, Leave, Lock, Mic, MicOff, Pencil, People, Plus, Screen, Search, Signal, Sound } from '../ui/icons.tsx';
import { placeFrame } from '../call/music.ts';
import { MusicDock } from '../screens/Music.tsx';
import { Mark } from '../ui/Logo.tsx';
import { Avatar, Menu, PresenceDot, presenceText, ServerIcon, Terminal } from '../ui/parts.tsx';
import { channelMenu, changeNickname, leaveServer, personMenu, serverMenu, toggleMuted } from './menus.tsx';

/** Moldura do site: servidores à esquerda, canais ou conversas ao lado, conteúdo no resto. */
export function Shell({ route, children }: { route: Route; children: ReactNode }) {
  // No celular cabe uma coisa por vez: a lista ou o conteúdo.
  const list = route.page === 'home' || (route.page === 'server' && !route.channel);
  const sideOnly = route.page === 'server' && !route.channel;
  return (
    <div className="fixed inset-x-0 top-(--topo) flex h-(--tela) overflow-hidden bg-trilho">
      <div className={`relative flex min-h-0 md:w-auto ${list ? (sideOnly ? 'max-md:w-full' : '') : 'max-md:hidden'}`}>
        <Rail route={route} />
        <div className={`min-h-0 w-62 flex-col bg-lado [--fundo:var(--color-lado)] ${sideOnly ? 'flex max-md:w-auto max-md:min-w-0 max-md:flex-1' : 'hidden md:flex'}`}>
          {route.page === 'server' ? <ServerSide id={route.id} channel={route.channel} /> : <HomeSide route={route} />}
          <Dock />
        </div>
      </div>
      <main className={`relative min-h-0 min-w-0 flex-1 flex-col bg-tinta ${sideOnly ? 'hidden md:flex' : 'flex'}`}>
        {children}
        {route.page === 'home' && <div className="bg-lado [--fundo:var(--color-lado)] md:hidden"><Dock /></div>}
      </main>
      <div ref={placeFrame} />
    </div>
  );
}

const Badge = ({ n, className = '' }: { n: number; className?: string }) =>
  n > 0 ? <span className={`grid h-4.5 min-w-4.5 place-items-center rounded-full bg-perigo px-1 text-[11px] leading-none font-bold text-white tabular-nums ${className}`}>{n > 99 ? '99+' : n}</span> : null;

function RailButton({ label, active, unread, badge, press, children, menu, plain = false }: { label: string; active: boolean; unread?: boolean; badge?: number; press: () => void; children: ReactNode; menu?: ReturnType<typeof onMenu>; plain?: boolean }) {
  const [tip, setTip] = useState<number | null>(null);
  return (
    <li className="group/rail relative flex justify-center" {...menu}>
      <span aria-hidden="true" className={`absolute top-1/2 left-0 w-1 -translate-y-1/2 rounded-r-full bg-papel transition-[height] ${active ? 'h-10' : `${unread ? 'h-2' : 'h-0'} pointer-fine:group-hover/rail:h-5`}`} />
      <button type="button" aria-label={label} aria-current={active ? 'page' : undefined} onClick={press}
        onPointerEnter={(e) => e.pointerType === 'mouse' && setTip(e.currentTarget.getBoundingClientRect().top + 24)} onPointerLeave={() => setTip(null)}
        className="relative size-12 shrink-0 transition-transform active:translate-y-px">
        <span className={`grid size-full place-items-center overflow-hidden transition-[border-radius,background-color,color] duration-200 ${active ? 'rounded-2xl' : 'rounded-3xl pointer-fine:group-hover/rail:rounded-2xl'} ${plain ? (active ? 'bg-coral text-sobre' : 'bg-tinta pointer-fine:group-hover/rail:bg-coral pointer-fine:group-hover/rail:text-sobre') : ''}`}>{children}</span>
        <Badge n={badge ?? 0} className="absolute -right-1.5 -bottom-1 box-content border-4 border-trilho" />
      </button>
      {tip !== null && <span aria-hidden="true" className="popup surge pointer-events-none fixed left-[76px] z-50 -translate-y-1/2 px-3 py-2 text-sm font-semibold whitespace-nowrap [animation-duration:90ms]" style={{ top: tip }}>{label}</span>}
    </li>
  );
}

function Rail({ route }: { route: Route }) {
  const servers = useStore(app, (s) => s.servers);
  const dms = useStore(app, (s) => s.dms.filter((d) => s.unread[d.id]));
  const requests = useStore(app, (s) => s.friends.incoming.length);
  const unread = useStore(app, (s) => s.unread);
  const current = useStore(call, (s) => (s.phase === 'in' ? s.call!.serverId : null));
  const home = route.page !== 'server';
  return (
    <nav aria-label="Servidores" className="flex w-18 shrink-0 flex-col bg-trilho">
      <ul className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto py-3 [scrollbar-width:none]">
        <RailButton plain label="Início" active={home} badge={home ? 0 : requests} press={() => navigate('/')}><Mark className={`h-4 ${home ? '[--color-coral:var(--color-sobre)] [--color-papel:var(--color-sobre)]' : 'pointer-fine:group-hover/rail:[--color-coral:var(--color-sobre)] pointer-fine:group-hover/rail:[--color-papel:var(--color-sobre)]'}`} /></RailButton>
        {dms.map((d) => <RailButton key={d.id} label={`Conversa com ${d.user.name}`} active={false} unread badge={unread[d.id]?.count} press={() => navigate(`/dm/${d.id}`)}><Avatar user={d.user} className="size-12 text-base" /></RailButton>)}
        <li aria-hidden="true" className="mx-auto h-0.5 w-8 shrink-0 rounded-full bg-linha" />
        {servers.map((s) => {
          const rooms = s.channels.map((c) => c.id);
          return (
            <RailButton key={s.id} label={s.name} active={route.page === 'server' && route.id === s.id} unread={rooms.some((id) => unread[id])} badge={badgeOf(rooms, false, unread)} press={() => navigate(serverPath(s))} menu={onMenu(s.name, () => serverMenu(s))}>
              <ServerIcon server={s} className="size-12 rounded-none text-base" />
              {current === s.id && <span className="absolute -top-1 -right-1 grid size-5 place-items-center rounded-full border-3 border-trilho bg-verde text-white box-content"><Sound className="size-3" /></span>}
            </RailButton>
          );
        })}
        <RailButton plain label="Criar ou entrar em um servidor" active={false} press={() => openPanel({ name: 'new-server' })}><Plus /></RailButton>
      </ul>
    </nav>
  );
}

const wide = matchMedia('(min-width: 768px)');
/** Na tela grande volta ao último canal aberto; no celular mostra a lista. */
export function serverPath(server: ServerInfo): string {
  if (!wide.matches) return `/s/${server.id}`;
  const last = readLocal<Record<string, string>>('channels', {})[server.id];
  const channel = server.channels.find((c) => c.id === last) ?? server.channels.find((c) => c.kind === 'text') ?? server.channels[0];
  return channel ? `/s/${server.id}/${channel.id}` : `/s/${server.id}`;
}
export const rememberChannel = (serverId: string, id: string) => writeLocal('channels', { ...readLocal<Record<string, string>>('channels', {}), [serverId]: id });

const row = (active: boolean) => `flex min-h-11 w-full items-center gap-2.5 rounded-md px-2 text-left transition-colors md:min-h-8.5 ${active ? 'bg-s2 text-papel' : 'text-suave hover:bg-s1 hover:text-papel'}`;

function HomeSide({ route }: { route: Route }) {
  const dms = useStore(app, (s) => s.dms);
  const requests = useStore(app, (s) => s.friends.incoming.length);
  const unread = useStore(app, (s) => s.unread);
  const keys = useStore(settings, (s) => s.keys.search);
  return (
    <>
      <div className="flex h-12 shrink-0 items-center border-b border-trilho px-2.5">
        <button type="button" onClick={() => openPanel({ name: 'search' })} className="flex min-h-9 w-full items-center gap-2 rounded-md bg-trilho px-2.5 text-sm text-suave transition-colors hover:text-papel md:min-h-7.5"><Search className="size-4" />Ir para<kbd className="ml-auto font-mono text-[11px] text-fraco">{keys && comboText(keys)}</kbd></button>
      </div>
      <nav aria-label="Conversas" className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        <button type="button" className={`${row(route.page === 'home')} md:min-h-10.5`} onClick={() => navigate('/')}><span className="grid w-8 place-items-center"><People /></span><span className="flex-1 font-semibold">Amigos</span><Badge n={requests} /></button>
        <h2 className="px-2 pt-4 pb-1 text-xs font-semibold text-fraco">Conversas diretas</h2>
        {dms.length === 0 && <p className="px-2 py-1 text-sm text-fraco">Clique em um amigo para conversar.</p>}
        <ul className="grid gap-0.5">
          {dms.map((d) => {
            const active = route.page === 'dm' && route.id === d.id;
            return (
              <li key={d.id} className="group relative" {...onMenu(d.user.name, () => personMenu(d.user))}>
                <button type="button" className={`${row(active)} group md:min-h-10.5 ${active ? '[--fundo:var(--color-s2)]' : 'hover:[--fundo:var(--color-s1)]'}`} onClick={() => navigate(`/dm/${d.id}`)}>
                  <Avatar user={d.user} presence={d.user.presence} className="size-8 text-xs" />
                  <span className={`min-w-0 flex-1 ${unread[d.id] ? 'text-papel' : ''}`}><span className="block truncate text-[15px] leading-5 font-medium">{d.user.name}</span>{(d.user.inCall || d.user.statusText) && <span className="block truncate text-xs leading-4 text-fraco">{d.user.inCall ? 'em chamada' : d.user.statusText}</span>}</span>
                  <Badge n={unread[d.id]?.count ?? 0} />
                </button>
                <button type="button" aria-label={`Fechar conversa com ${d.user.name}`} title="Fechar conversa" className="absolute top-1/2 right-1 hidden size-9 -translate-y-1/2 place-items-center rounded-sm text-fraco hover:text-papel pointer-fine:group-hover:grid" onClick={() => {
                  api('DELETE', `/api/dms/${d.id}`).catch((e: unknown) => toast(errorText(e)));
                  if (active) navigate('/');
                }}><Close className="size-4" /></button>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}

function ServerSide({ id, channel }: { id: string; channel: string | null }) {
  const server = useStore(app, (s) => s.servers.find((x) => x.id === id));
  const synced = useStore(app, (s) => s.synced);
  if (!server) return synced ? <div className="flex-1 p-4"><Terminal>esse servidor não está mais aqui</Terminal></div> : <div className="flex-1" />;
  const art = server.banner;
  return (
    <>
      <div className={`relative shrink-0 border-b border-trilho ${art ? 'h-34' : ''}`} {...onMenu(server.name, () => serverMenu(server))}>
        {art && <><img src={art} alt="" className="absolute inset-0 size-full object-cover" /><span className="absolute inset-x-0 top-0 h-12 bg-black/50" /></>}
        <Menu label={`Opções de ${server.name}`} align="left" triggerClass={`relative flex h-12 w-full items-center gap-2 px-4 text-left transition-colors ${art ? 'text-white hover:bg-black/20' : 'hover:bg-s1'}`} trigger={<><span className="min-w-0 flex-1 truncate font-bold">{server.name}</span><Down className="size-4" /></>}>
          {(close) => {
            const go = (page: string) => (close(), openPanel({ name: 'server', id, page }));
            const icon = '[&_svg]:size-[18px] justify-between';
            return (
              <>
                {can(server, 'invite') && <button type="button" className={`item ${icon} text-coral`} onClick={() => go('convites')}>Convidar pessoas<AddPerson /></button>}
                <button type="button" className={`item ${icon}`} onClick={() => go('geral')}>{can(server, 'server') ? 'Configurações do servidor' : 'Sobre o servidor'}<Gear /></button>
                {can(server, 'channels') && <button type="button" className={`item ${icon}`} onClick={() => go('canais')}>Criar canal<Plus /></button>}
                <div className="mx-1.5 my-1 h-px bg-linha" />
                <button type="button" className={`item ${icon}`} onClick={() => go('avisos')}>Avisos deste servidor<Bell /></button>
                <button type="button" className={`item ${icon}`} onClick={() => (close(), void changeNickname(server, app.get().me!))}>Mudar meu apelido aqui<Pencil /></button>
                {!isOwner(server) && <><div className="mx-1.5 my-1 h-px bg-linha" /><button type="button" className={`item item-danger ${icon}`} onClick={() => (close(), void leaveServer(server))}>Sair do servidor<Leave /></button></>}
              </>
            );
          }}
        </Menu>
      </div>
      <nav aria-label={`Canais de ${server.name}`} className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {server.channels.length === 0 && <Terminal>nenhum canal ainda</Terminal>}
        {sectionsOf(server).map(([name, channels]) => <Section key={name} server={server} name={name} channels={channels} current={channel} />)}
      </nav>
    </>
  );
}

function Section({ server, name, channels, current }: { server: ServerInfo; name: string; channels: Channel[]; current: string | null }) {
  const key = `${server.id}:${name}`;
  const folded = useStore(app, () => readLocal<string[]>('folded', []).includes(key));
  const unread = useStore(app, (s) => s.unread);
  const toggle = () => {
    const list = readLocal<string[]>('folded', []);
    writeLocal('folded', folded ? list.filter((k) => k !== key) : [...list, key]);
    app.set({});
  };
  return (
    <section>
      {name ? (
        <div className="flex items-center pt-4 pb-1">
          <button type="button" aria-expanded={!folded} onClick={toggle} className="flex min-h-9 min-w-0 flex-1 items-center gap-1 text-left text-xs font-semibold text-fraco transition-colors hover:text-papel md:min-h-6"><Down className={`size-3 transition-transform ${folded ? '-rotate-90' : ''}`} /><span className="truncate">{name}</span></button>
          {can(server, 'channels') && <button type="button" className="hidden size-6 place-items-center rounded-sm text-fraco hover:text-papel pointer-fine:grid" aria-label={`Novo canal em ${name}`} title="Novo canal" onClick={() => openPanel({ name: 'server', id: server.id, page: 'canais' })}><Plus className="size-4" /></button>}
        </div>
      ) : <div className="pt-3" />}
      <ul className="grid gap-0.5">
        {channels.map((c) => {
          if (folded && c.id !== current && !unread[c.id] && !server.voice[c.id]) return null;
          return <ChannelRow key={c.id} server={server} channel={c} active={c.id === current} />;
        })}
      </ul>
    </section>
  );
}

function ChannelRow({ server, channel, active }: { server: ServerInfo; channel: Channel; active: boolean }) {
  const unread = useStore(app, (s) => s.unread[channel.id]);
  const muted = useStore(settings, (s) => s.mutedRooms.includes(channel.id));
  const here = useStore(call, (s) => s.phase === 'in' && s.call!.id === channel.id);
  const talking = useStore(call, (s) => (s.call?.id === channel.id ? s.peers.filter((p) => p.speaking).map((p) => p.user.id) : []));
  useStore(app, (s) => s.members[server.id]);
  const inside = server.voice[channel.id] ?? [];
  const voice = channel.kind === 'voice';
  const fresh = unread && !muted;
  const limit = voice && channel.userLimit > 0;
  const tool = 'grid size-7 place-items-center rounded-sm text-fraco hover:text-papel';
  return (
    <li>
      <div className="group relative" {...onMenu(channel.name, () => channelMenu(server, channel))}>
        {fresh && <span aria-hidden="true" className="absolute top-1/2 -left-2 h-2 w-1 -translate-y-1/2 rounded-r-full bg-papel" />}
        <button type="button" className={`${row(active)} ${fresh ? 'font-semibold text-papel' : 'font-medium'} ${muted ? 'opacity-45' : ''}`} aria-current={active ? 'page' : undefined}
          onClick={() => (voice ? void enterVoice(channel.id) : navigate(`/s/${server.id}/${channel.id}`))}>
          <span className={`relative ${here ? 'text-verde' : 'text-fraco'}`}>{voice ? <Sound className="size-[18px]" /> : <Hash className="size-[18px]" />}{channel.locked && <Lock className="absolute -right-1 -bottom-0.5 size-2.5 rounded-full bg-lado [stroke-width:3]" />}</span>
          <span className={`min-w-0 flex-1 truncate text-[15px] ${can(server, 'channels') || !voice ? 'pointer-fine:group-hover:pr-12' : ''}`}>{channel.name}</span>
          <Badge n={unread?.mentions ?? 0} />
          {limit && <span aria-hidden="true" className="font-mono text-[11px] text-fraco pointer-fine:group-hover:invisible">{String(inside.length).padStart(2, '0')}/{String(channel.userLimit).padStart(2, '0')}</span>}
        </button>
        <span className="absolute inset-y-0 right-1 hidden items-center pointer-fine:group-focus-within:flex pointer-fine:group-hover:flex">
          {!voice && <button type="button" className={tool} aria-label={muted ? `Voltar a avisar de ${channel.name}` : `Silenciar ${channel.name}`} title={muted ? 'Voltar a avisar' : 'Silenciar canal'} onClick={() => toggleMuted(channel.id)}><BellOff className="size-4" /></button>}
          {can(server, 'channels') && <button type="button" className={tool} aria-label={`Editar ${channel.name}`} title="Editar canal" onClick={() => openPanel({ name: 'server', id: server.id, page: `canais:${channel.id}` })}><Gear className="size-4" /></button>}
        </span>
      </div>
      {inside.length > 0 && (
        <ul className="mt-0.5 mb-1 ml-7 grid gap-0.5">
          {inside.map((p) => (
            <li key={p.user.id} {...onMenu(p.user.name, () => personMenu(p.user, server))}><button type="button" onClick={() => openPanel({ name: 'profile', userId: p.user.id })} className="flex min-h-11 w-full items-center gap-2 rounded-md px-1.5 text-sm text-suave transition-colors hover:bg-s1 hover:text-papel md:min-h-8">
              <span className={`rounded-full ${talking.includes(p.user.id) ? 'outline-2 outline-verde' : ''}`}><Avatar user={p.user} className="size-6 text-[10px]" /></span><span className="min-w-0 flex-1 truncate text-left">{nameIn(server.id, p.user)}</span>
              {p.screen && <span className="rounded-full bg-perigo px-1.5 text-[10px] leading-4.5 font-bold text-white">ao vivo</span>}
              {p.cam && <Cam className="size-3.5" />}{p.deaf ? <EarsOff className="size-3.5" /> : !p.mic && <MicOff className="size-3.5" />}
            </button></li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** Quem está falando não é novidade para quem lê a lista: só o ping e o caminho interessam aqui. */
function Connection() {
  const { peers, links, net, myPeerId, since } = useStore(call, (s) => s);
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  const others = peers.filter((p) => p.peerId !== myPeerId);
  const seconds = Math.floor((Date.now() - since) / 1000);
  const time = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map((n) => String(n).padStart(2, '0')).join(':');
  return (
    <div className="p-2">
      <p className="flex justify-between text-sm font-bold">Conexão<span className="font-mono font-normal text-suave">{time}</span></p>
      {others.length === 0 && <p className="mt-1 text-sm text-suave">Você está sozinho aqui. A conexão começa quando alguém entrar.</p>}
      <ul className="mt-2 grid gap-2.5">
        {others.map((p) => {
          const n = net[p.peerId];
          const up = links[p.peerId] === 'connected';
          return (
            <li key={p.peerId} className="text-sm">
              <span className="flex items-center gap-2"><Avatar user={p.user} className="size-6 text-[10px]" /><span className="min-w-0 flex-1 truncate font-semibold">{p.user.name}</span><span className={`font-mono text-xs ${up ? 'text-verde' : 'text-perigo'}`}>{!up ? 'sem conexão' : n ? `${n.ms} ms` : 'medindo'}</span></span>
              {up && n && <span className="block pl-8 text-xs text-suave">{n.relay ? 'Pelo repetidor do site' : 'Direto entre vocês'}{n.loss > 0.01 && `, ${Math.round(n.loss * 100)}% do som se perdendo`}</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function VoicePanel({ viewing }: { viewing: boolean }) {
  const active = useStore(call, (s) => s.call)!;
  const server = useStore(app, (s) => s.servers.find((x) => x.id === active.serverId)?.name);
  const code = useCode(active.code);
  const camOn = useStore(media, (s) => s.camOn);
  const sharing = useStore(call, (s) => s.screen !== null);
  const worst = useStore(call, (s) => {
    const others = s.peers.filter((p) => p.peerId !== s.myPeerId && !p.reconnecting);
    if (others.some((p) => s.links[p.peerId] === 'failed')) return 'bad';
    if (others.some((p) => s.links[p.peerId] !== 'connected')) return 'wait';
    return others.some((p) => (s.net[p.peerId]?.ms ?? 0) > 250 || (s.net[p.peerId]?.loss ?? 0) > 0.08) ? 'slow' : 'good';
  });
  const [text, tone] = { good: ['Voz conectada', 'text-verde'], slow: ['Voz conectada', 'text-[#e8b93c]'], wait: ['Conectando', 'text-[#e8b93c]'], bad: ['Alguém sem conexão', 'text-perigo'] }[worst]!;
  const wide = 'flex min-h-11 flex-1 items-center justify-center rounded-md bg-s1 transition-colors hover:bg-s2 md:min-h-8.5';
  const place = `${active.kind === 'call' ? (active.nickname ?? code) : active.name}${server ? ` / ${server}` : ''}`;
  return (
    <div className="border-b border-linha p-2">
      <div className="flex items-center gap-1">
        <div className="min-w-0 flex-1 pl-1">
          <Menu label="Detalhes da conexão" up align="left" wide triggerClass={`flex min-h-6 items-center gap-1.5 text-sm font-bold hover:underline ${tone}`} trigger={<><Signal className="size-4" />{text}</>}>{() => <Connection />}</Menu>
          {viewing ? <p className="truncate text-xs text-suave">{place}</p>
            : <button type="button" aria-label="Voltar para a chamada" onClick={() => navigate(roomPath(active))} className="block w-full truncate text-left text-xs text-suave hover:text-papel hover:underline">{place}</button>}
        </div>
        <button type="button" className="btn-icon" aria-label={viewing ? 'Desconectar' : 'Sair da chamada'} title="Desconectar" onClick={() => leaveCall(viewing)}><Hangup /></button>
      </div>
      {!viewing && (
        <div className="mt-2 flex gap-2">
          <button type="button" className={`${wide} ${camOn ? 'text-verde' : ''}`} aria-label={camOn ? 'Desligar câmera' : 'Ligar câmera'} title={camOn ? 'Desligar câmera' : 'Ligar câmera'} onClick={devices.toggleCam}>{camOn ? <Cam className="size-[18px]" /> : <CamOff className="size-[18px]" />}</button>
          {sharing ? <button type="button" className={`${wide} text-verde`} aria-label="Parar de compartilhar" title="Parar de compartilhar" onClick={engine.stopShare}><Screen className="size-[18px]" /></button>
            : canShareScreen && <button type="button" className={wide} aria-label="Compartilhar tela" title="Compartilhar tela" onClick={() => void engine.share('text')}><Screen className="size-[18px]" /></button>}
        </div>
      )}
    </div>
  );
}

/** Sai da voz. Se a chamada estava na frente, volta para o lugar de onde ela veio. */
export function leaveCall(viewing: boolean) {
  const { serverId, kind } = call.get().call!;
  engine.leave();
  if (viewing && kind !== 'dm') navigate(serverId ? `/s/${serverId}` : '/');
}

/** Rodapé: a chamada em andamento e os controles da própria pessoa. */
function Dock() {
  const path = usePath();
  const me = useStore(app, (s) => s.me);
  const active = useStore(call, (s) => (s.phase === 'in' ? s.call : null));
  const speaking = useStore(call, (s) => s.peers.some((p) => p.peerId === s.myPeerId && p.speaking));
  const { micOn, deaf } = useStore(media, (s) => s);
  if (!me) return null;
  const viewing = active !== null && path === roomPath(active);
  const small = 'grid size-11 shrink-0 place-items-center rounded-md text-suave transition-colors hover:bg-s2 hover:text-papel md:size-8';
  const status = async (value: Status, close: () => void) => {
    close();
    await api('PATCH', '/api/me', { status: value }).catch((e: unknown) => toast(errorText(e)));
  };
  const live = micOn && !deaf;
  // Na chamada aberta os botões grandes já têm esses nomes; aqui eles dizem o estado.
  const away = active && !viewing;
  const micLabel = away ? (live ? 'Desligar microfone' : 'Ligar microfone') : live ? 'Microfone ligado' : 'Microfone mudo';
  const earLabel = away ? (deaf ? 'Voltar a ouvir' : 'Parar de ouvir') : deaf ? 'Som desligado' : 'Som ligado';
  return (
    <div className="shrink-0 p-2">
      <div className="rounded-lg bg-trilho [--fundo:var(--color-trilho)]">
        {active && <><VoicePanel viewing={viewing} /><MusicDock /></>}
        <div className="flex items-center gap-0.5 p-1.5">
          <Menu label="Seu status e perfil" up align="left" triggerClass="group flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md px-1 text-left transition-colors hover:bg-s2 hover:[--fundo:var(--color-s2)] md:min-h-10" className="min-w-0 flex-1" trigger={<>
            <span className={`rounded-full ${speaking ? 'outline-2 outline-verde' : ''}`}><Avatar user={me} presence={me.status === 'invisible' ? 'offline' : me.status} className="size-8 text-xs" /></span>
            <span className="min-w-0"><span className="block truncate text-sm leading-4.5 font-semibold">{me.name}</span><span className="block truncate text-xs leading-4 text-fraco">{me.statusText || (me.status === 'invisible' ? 'invisível' : presenceText[me.status])}</span></span>
          </>}>
            {(close) => (
              <>
                {([['online', 'Online', ''], ['away', 'Ausente', ''], ['dnd', 'Não perturbe', 'Sem som e sem avisos'], ['invisible', 'Invisível', 'Aparece offline para todos']] as const).map(([id, name, about]) => (
                  <button key={id} type="button" className="item" aria-pressed={me.status === id} onClick={() => void status(id, close)}>
                    <PresenceDot presence={id === 'invisible' ? 'offline' : id} /><span className="flex-1"><b className="font-semibold">{name}</b>{about && <span className="block text-xs text-fraco">{about}</span>}</span>{me.status === id && <span className="size-1.5 rounded-full bg-current" />}
                  </button>
                ))}
                <div className="mx-1.5 my-1 h-px bg-linha" />
                <button type="button" className="item" onClick={() => (close(), openPanel({ name: 'settings', page: 'perfil' }))}>Editar perfil</button>
                <button type="button" className="item" onClick={() => (close(), openPanel({ name: 'profile', userId: me.id }))}>Ver como os outros veem</button>
              </>
            )}
          </Menu>
          <button type="button" className={small} aria-label={micLabel} title={live ? 'Desligar microfone' : 'Ligar microfone'} onClick={active ? devices.toggleMic : devices.presetMic}>{live ? <Mic className="size-[18px]" /> : <MicOff className="size-[18px] text-perigo" />}</button>
          <button type="button" className={small} aria-label={earLabel} title={deaf ? 'Voltar a ouvir' : 'Parar de ouvir'} onClick={devices.toggleDeaf}>{deaf ? <EarsOff className="size-[18px] text-perigo" /> : <Ears className="size-[18px]" />}</button>
          <button type="button" className={small} aria-label="Configurações" title="Configurações" onClick={() => openPanel({ name: 'settings' })}><Gear className="size-[18px]" /></button>
        </div>
      </div>
    </div>
  );
}
