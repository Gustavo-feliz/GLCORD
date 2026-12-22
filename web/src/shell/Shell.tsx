import type { ReactNode } from 'react';
import { MicOff, Bars, BellOff, Cam, CamOff, Down, Ears, EarsOff, Gear, Hash, Home, Leave, Mic, Plus, Screen, Search } from '../ui/icons.tsx';
import type { Channel, ServerInfo, Status } from '../../../shared/types.ts';
import { call, engine } from '../call/engine.ts';
import { devices, media } from '../call/media.ts';
import { api, errorText } from '../lib/api.ts';
import { app, confirmAction, openPanel, toast } from '../lib/app.ts';
import { badgeOf } from '../lib/notify.ts';
import { can, enterVoice, isOwner, sectionsOf } from '../lib/rooms.ts';
import { navigate, roomPath, usePath, type Route } from '../lib/router.ts';
import { setSettings, settings, comboText } from '../lib/settings.ts';
import { readLocal, useStore, writeLocal } from '../lib/store.ts';
import { Mark } from '../ui/Logo.tsx';
import { Avatar, Menu, PresenceDot, presenceText, ServerIcon, Terminal } from '../ui/parts.tsx';

/** Moldura do site: servidores à esquerda, canais ou conversas ao lado, conteúdo no resto. */
export function Shell({ route, children }: { route: Route; children: ReactNode }) {
  // No celular cabe uma coisa por vez: a lista ou o conteúdo.
  const list = route.page === 'home' || (route.page === 'server' && !route.channel);
  const sideOnly = route.page === 'server' && !route.channel;
  return (
    <div className="fixed inset-x-0 top-(--topo) flex h-(--tela) overflow-hidden">
      <div className={`flex min-h-0 flex-col md:w-auto ${list ? (sideOnly ? 'max-md:w-full' : '') : 'max-md:hidden'}`}>
        <div className="flex min-h-0 flex-1">
          <Rail route={route} />
          <div className={`min-h-0 w-64 flex-col border-r border-linha bg-s1 [--fundo:var(--color-s1)] ${sideOnly ? 'flex max-md:flex-1 max-md:border-0' : 'hidden md:flex'}`}>
            {route.page === 'server' ? <ServerSide id={route.id} channel={route.channel} /> : <HomeSide route={route} />}
          </div>
        </div>
        <div className={route.page === 'home' ? 'hidden md:block' : ''}><Dock /></div>
      </div>
      <main className={`relative min-h-0 min-w-0 flex-1 flex-col ${sideOnly ? 'hidden md:flex' : 'flex'}`}>
        {children}
        {route.page === 'home' && <div className="md:hidden"><Dock /></div>}
      </main>
    </div>
  );
}

const Badge = ({ n, className = '' }: { n: number; className?: string }) =>
  n > 0 ? <span className={`grid h-5 min-w-5 place-items-center rounded-sm bg-coral px-1 font-mono text-[11px] font-bold text-sobre ${className}`}>{n > 99 ? '99+' : n}</span> : null;

function RailButton({ label, active, unread, badge, press, children }: { label: string; active: boolean; unread?: boolean; badge?: number; press: () => void; children: ReactNode }) {
  return (
    <li className="relative flex justify-center">
      <span aria-hidden="true" className={`absolute left-0 top-1/2 w-1 -translate-y-1/2 rounded-r-sm bg-papel transition-[height] ${active ? 'h-9' : unread ? 'h-2' : 'h-0'}`} />
      <button type="button" aria-label={label} title={label} aria-current={active ? 'page' : undefined} onClick={press} className={`relative grid size-12 place-items-center rounded-lg transition-[outline-color,transform] active:translate-y-px outline-2 outline-offset-2 outline-transparent ${active ? '' : 'hover:outline-borda'}`}>
        {children}
        <Badge n={badge ?? 0} className="absolute -right-1.5 -bottom-1.5 border-3 border-tinta box-content" />
      </button>
    </li>
  );
}

function Rail({ route }: { route: Route }) {
  const servers = useStore(app, (s) => s.servers);
  const dms = useStore(app, (s) => s.dms.filter((d) => s.unread[d.id]));
  const unread = useStore(app, (s) => s.unread);
  const current = useStore(call, (s) => (s.phase === 'in' ? s.call!.serverId : null));
  return (
    <nav aria-label="Servidores" className="flex w-18 shrink-0 flex-col border-r border-linha">
      <ul className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto py-3 [scrollbar-width:none]">
        <RailButton label="Início" active={route.page !== 'server'} press={() => navigate('/')}><span className="grid size-full place-items-center rounded-lg bg-s2"><Mark className="h-4" /></span></RailButton>
        {dms.map((d) => <RailButton key={d.id} label={`Conversa com ${d.user.name}`} active={false} unread badge={unread[d.id]?.count} press={() => navigate(`/dm/${d.id}`)}><Avatar user={d.user} className="size-12 text-base" /></RailButton>)}
        {servers.length > 0 && <li aria-hidden="true" className="mx-auto h-px w-8 shrink-0 bg-borda" />}
        {servers.map((s) => {
          const rooms = s.channels.map((c) => c.id);
          return (
            <RailButton key={s.id} label={s.name} active={route.page === 'server' && route.id === s.id} unread={rooms.some((id) => unread[id])} badge={badgeOf(rooms, false, unread)} press={() => navigate(serverPath(s))}>
              <ServerIcon server={s} />
              {current === s.id && <span className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-sm bg-papel text-tinta"><Bars className="size-3.5" /></span>}
            </RailButton>
          );
        })}
        <RailButton label="Criar ou entrar em um servidor" active={false} press={() => openPanel({ name: 'new-server' })}><span className="grid size-full place-items-center rounded-lg border border-dashed border-borda text-suave"><Plus /></span></RailButton>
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

const row = (active: boolean) => `flex min-h-11 w-full items-center gap-3 rounded-md px-2.5 text-left transition-colors md:min-h-10 ${active ? 'bg-s2 text-papel' : 'text-suave hover:bg-s2 hover:text-papel'}`;

function HomeSide({ route }: { route: Route }) {
  const dms = useStore(app, (s) => s.dms);
  const unread = useStore(app, (s) => s.unread);
  const keys = useStore(settings, (s) => s.keys.search);
  return (
    <>
      <div className="shrink-0 p-2">
        <button type="button" onClick={() => openPanel({ name: 'search' })} className="flex min-h-10 w-full items-center gap-2 rounded-md border border-borda px-3 text-sm text-suave transition-colors hover:border-papel"><Search className="size-4" />Ir para<kbd className="ml-auto font-mono text-xs text-fraco">{keys && comboText(keys)}</kbd></button>
      </div>
      <nav aria-label="Conversas" className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <button type="button" className={row(route.page === 'home')} onClick={() => navigate('/')}><Home /><span className="font-semibold">Início</span></button>
        <h2 className="px-2.5 pt-5 pb-1.5 text-xs font-semibold text-fraco">Conversas</h2>
        {dms.length === 0 && <p className="px-2.5 text-sm text-suave">Clique em um amigo para conversar.</p>}
        <ul>
          {dms.map((d) => {
            const active = route.page === 'dm' && route.id === d.id;
            return (
              <li key={d.id} className="group relative">
                <button type="button" className={`${row(active)} md:min-h-12`} onClick={() => navigate(`/dm/${d.id}`)}>
                  <Avatar user={d.user} presence={d.user.presence} className="size-8 text-xs" />
                  <span className={`min-w-0 flex-1 ${unread[d.id] ? 'text-papel' : ''}`}><span className="block truncate font-semibold">{d.user.name}</span>{(d.user.inCall || d.user.statusText) && <span className="block truncate text-xs text-fraco">{d.user.inCall ? 'em chamada' : d.user.statusText}</span>}</span>
                  <Badge n={unread[d.id]?.count ?? 0} />
                </button>
                <button type="button" aria-label={`Fechar conversa com ${d.user.name}`} title="Fechar conversa" className="absolute top-1/2 right-1 hidden size-8 -translate-y-1/2 place-items-center rounded-sm bg-s2 text-suave hover:text-papel pointer-fine:group-hover:grid" onClick={() => {
                  api('DELETE', `/api/dms/${d.id}`).catch((e: unknown) => toast(errorText(e)));
                  if (active) navigate('/');
                }}>×</button>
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
  if (!server) return synced ? <div className="p-4"><Terminal>esse servidor não está mais aqui</Terminal></div> : null;
  return (
    <>
      <Menu label={`Opções de ${server.name}`} align="left" triggerClass="relative flex h-14 w-full items-center gap-2 border-b border-linha px-4 text-left transition-colors hover:bg-s2" trigger={<><span className="min-w-0 flex-1 truncate text-[1.05rem] font-extrabold">{server.name}</span><Down className="size-4 text-suave" /></>}>
        {(close) => {
          const go = (page: string) => (close(), openPanel({ name: 'server', id, page }));
          return (
            <div className="px-0">
              {can(server, 'invite') && <button type="button" className="item" onClick={() => go('convites')}>Convidar pessoas</button>}
              {can(server, 'channels') && <button type="button" className="item" onClick={() => go('canais')}>Criar canal</button>}
              <button type="button" className="item" onClick={() => go('avisos')}>Avisos deste servidor</button>
              <button type="button" className="item" onClick={() => go('geral')}>{can(server, 'server') ? 'Configurações do servidor' : 'Sobre o servidor'}</button>
              {!isOwner(server) && <button type="button" className="item" onClick={async () => {
                close();
                if (!(await confirmAction(`Você sai de ${server.name}. Para voltar vai precisar de um convite.`, 'Sair do servidor'))) return;
                await api('POST', `/api/servers/${id}/leave`).then(() => navigate('/'), (e: unknown) => toast(errorText(e)));
              }}>Sair do servidor</button>}
            </div>
          );
        }}
      </Menu>
      <nav aria-label={`Canais de ${server.name}`} className="min-h-0 flex-1 overflow-y-auto pb-3">
        {server.banner ? <img src={server.banner} alt="" className="h-24 w-full object-cover" /> : <ServerPattern color={server.color} />}
        <div className="px-2">
          {server.channels.length === 0 && <Terminal>nenhum canal ainda</Terminal>}
          {sectionsOf(server).map(([name, channels]) => <Section key={name} server={server} name={name} channels={channels} current={channel} />)}
        </div>
      </nav>
    </>
  );
}

/** Capa de quem não escolheu uma: barras na cor do servidor, como um medidor de voz parado. */
export function ServerPattern({ color, className = 'h-16' }: { color: string; className?: string }) {
  return (
    <div aria-hidden="true" className={`flex w-full items-end gap-1 overflow-hidden px-2 pt-2 ${className}`}>
      {Array.from({ length: 40 }, (_, i) => <i key={i} className="min-w-1 flex-1 rounded-t-[2px]" style={{ background: color, opacity: 0.25 + 0.55 * Math.abs(Math.sin(i * 1.7)), height: `${22 + 74 * Math.abs(Math.sin(i * 0.55) * Math.cos(i * 0.23))}%` }} />)}
    </div>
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
      {name ? <button type="button" aria-expanded={!folded} onClick={toggle} className="flex w-full items-center gap-1 px-1 pt-5 pb-1.5 text-left text-xs font-semibold text-fraco transition-colors hover:text-papel"><Down className={`size-3 transition-transform ${folded ? '-rotate-90' : ''}`} />{name}</button> : <div className="pt-3" />}
      <ul>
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
  const inside = server.voice[channel.id] ?? [];
  const fresh = unread && !muted;
  const mute = () => setSettings({ mutedRooms: muted ? settings.get().mutedRooms.filter((id) => id !== channel.id) : [...settings.get().mutedRooms, channel.id] });
  return (
    <li className="group relative">
      {fresh && <span aria-hidden="true" className="absolute top-1/2 -left-2 h-2 w-1 -translate-y-1/2 rounded-r-sm bg-papel" />}
      <button type="button" className={`${row(active)} ${fresh ? 'font-bold text-papel' : ''} ${muted ? 'opacity-50' : ''}`} aria-current={active ? 'page' : undefined}
        onClick={() => (channel.kind === 'voice' ? void enterVoice(channel.id) : navigate(`/s/${server.id}/${channel.id}`))}>
        {channel.kind === 'voice' ? <Bars className="size-[18px]" /> : <Hash className="size-[18px]" />}
        <span className="min-w-0 flex-1 truncate">{channel.name}</span>
        <Badge n={unread?.mentions ?? 0} />
      </button>
      <span className="absolute top-0 right-0 hidden h-10 items-center pointer-fine:group-focus-within:flex pointer-fine:group-hover:flex">
        <button type="button" className="grid size-8 place-items-center rounded-sm bg-s2 text-suave hover:text-papel" aria-label={muted ? `Voltar a avisar de ${channel.name}` : `Silenciar ${channel.name}`} title={muted ? 'Voltar a avisar' : 'Silenciar canal'} onClick={mute}><BellOff className="size-4" /></button>
        {can(server, 'channels') && <button type="button" className="grid size-8 place-items-center rounded-sm bg-s2 text-suave hover:text-papel" aria-label={`Editar ${channel.name}`} title="Editar canal" onClick={() => openPanel({ name: 'server', id: server.id, page: 'canais' })}><Gear className="size-4" /></button>}
      </span>
      {inside.length > 0 && (
        <ul className="mb-1 ml-9">
          {inside.map((p) => (
            <li key={p.user.id}><button type="button" onClick={() => openPanel({ name: 'profile', userId: p.user.id })} className="flex min-h-9 w-full items-center gap-2 rounded-sm px-1.5 text-sm text-suave transition-colors hover:bg-s2 hover:text-papel md:min-h-8">
              <Avatar user={p.user} className="size-6 text-[10px]" /><span className="min-w-0 flex-1 truncate text-left">{p.user.name}</span>
              {p.screen && <span className="rounded-sm bg-coral px-1.5 text-[11px] font-bold text-sobre">tela</span>}
              {p.cam && <Cam className="size-3.5" />}{p.deaf ? <EarsOff className="size-3.5" /> : !p.mic && <MicOff className="size-3.5" />}
            </button></li>
          ))}
        </ul>
      )}
    </li>
  );
}

export const roomTitle = (r: { kind: string; name: string; code: string; nickname: string | null }) => (r.kind === 'call' ? (r.nickname ?? r.code) : r.name);

/** Rodapé: a chamada em andamento e os controles da própria pessoa. */
function Dock() {
  const path = usePath();
  const me = useStore(app, (s) => s.me);
  const active = useStore(call, (s) => (s.phase === 'in' ? s.call : null));
  const server = useStore(app, (s) => s.servers.find((x) => x.id === active?.serverId)?.name);
  const people = useStore(call, (s) => s.peers.length);
  const sharing = useStore(call, (s) => s.screen !== null);
  const { micOn, deaf, camOn } = useStore(media, (s) => s);
  if (!me) return null;
  const viewing = active && path === roomPath(active);
  const small = 'grid size-11 shrink-0 place-items-center rounded-md transition-colors hover:bg-s2 md:size-9';
  const status = async (value: Status, close: () => void) => {
    close();
    await api('PATCH', '/api/me', { status: value }).catch((e: unknown) => toast(errorText(e)));
  };
  return (
    <div className="shrink-0 border-t border-r border-linha bg-tinta max-md:border-r-0">
      {active && !viewing && (
        <div className="flex items-center gap-1 border-b border-linha py-1.5 pr-1.5 pl-3">
          <button type="button" aria-label="Voltar para a chamada" onClick={() => navigate(roomPath(active))} className="group min-w-0 flex-1 text-left">
            <span className="flex items-center gap-2 text-sm font-bold text-coral"><Bars className="size-4" />{people === 1 ? 'Só você na voz' : `${people} na voz`}</span>
            <span className="block truncate text-sm text-suave group-hover:text-papel">{roomTitle(active)}{server && `, ${server}`}</span>
          </button>
          {sharing && <button type="button" className={`${small} text-coral`} aria-label="Parar de compartilhar" title="Parar de compartilhar" onClick={engine.stopShare}><Screen className="size-[18px]" /></button>}
          <button type="button" className={small} aria-label={camOn ? 'Desligar câmera' : 'Ligar câmera'} title={camOn ? 'Desligar câmera' : 'Ligar câmera'} onClick={devices.toggleCam}>{camOn ? <Cam className="size-[18px]" /> : <CamOff className="size-[18px] text-fraco" />}</button>
          <button type="button" className={small} aria-label="Sair da chamada" title="Sair da chamada" onClick={() => engine.leave()}><Leave className="size-[18px]" /></button>
        </div>
      )}
      <div className="flex items-center gap-1 p-2">
        <Menu label="Seu status e perfil" up align="left" triggerClass="flex min-h-11 min-w-0 max-w-44 items-center gap-2.5 rounded-md px-1.5 text-left transition-colors hover:bg-s2 md:w-44" trigger={<>
          <Avatar user={me} presence={me.status === 'invisible' ? 'offline' : me.status} className="size-9 text-xs" />
          <span className="min-w-0"><span className="block truncate text-sm font-bold">{me.name}</span><span className="block truncate text-xs text-suave">{me.statusText || (me.status === 'invisible' ? 'invisível' : presenceText[me.status])}</span></span>
        </>}>
          {(close) => (
            <>
              {([['online', 'Online', ''], ['away', 'Ausente', ''], ['dnd', 'Não perturbe', 'Sem som e sem avisos'], ['invisible', 'Invisível', 'Aparece offline para todos']] as const).map(([id, name, about]) => (
                <button key={id} type="button" className={`item ${me.status === id ? 'bg-s2' : ''}`} aria-pressed={me.status === id} onClick={() => void status(id, close)}>
                  <PresenceDot presence={id === 'invisible' ? 'offline' : id} /><span><b>{name}</b>{about && <span className="block text-xs text-suave">{about}</span>}</span>
                </button>
              ))}
              <div className="my-1.5 h-px bg-linha" />
              <button type="button" className="item" onClick={() => (close(), openPanel({ name: 'settings', page: 'perfil' }))}>Editar perfil</button>
              <button type="button" className="item" onClick={() => (close(), openPanel({ name: 'profile', userId: me.id }))}>Ver como os outros veem</button>
            </>
          )}
        </Menu>
        <span className="flex-1" />
        {active && !viewing && <>
          <button type="button" className={small} aria-label={micOn && !deaf ? 'Desligar microfone' : 'Ligar microfone'} title={micOn && !deaf ? 'Desligar microfone' : 'Ligar microfone'} onClick={devices.toggleMic}>{micOn && !deaf ? <Mic className="size-[18px]" /> : <MicOff className="size-[18px] text-coral" />}</button>
          <button type="button" className={small} aria-label={deaf ? 'Voltar a ouvir' : 'Parar de ouvir'} title={deaf ? 'Voltar a ouvir' : 'Parar de ouvir'} onClick={devices.toggleDeaf}>{deaf ? <EarsOff className="size-[18px] text-coral" /> : <Ears className="size-[18px]" />}</button>
        </>}
        <button type="button" className={small} aria-label="Configurações" title="Configurações" onClick={() => openPanel({ name: 'settings' })}><Gear className="size-[18px]" /></button>
      </div>
    </div>
  );
}
