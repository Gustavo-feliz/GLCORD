import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { PeerInfo } from '../../../shared/types.ts';
import { call, engine, isMe } from '../call/engine.ts';
import { media } from '../call/media.ts';
import { settings } from '../lib/settings.ts';
import { useStore } from '../lib/store.ts';
import { app } from '../lib/app.ts';
import { nameIn } from '../lib/rooms.ts';
import { personMenu } from '../shell/menus.tsx';
import { onMenu } from '../ui/ContextMenu.tsx';
import { EarsOff, Expand, MicOff, Screen, Signal } from '../ui/icons.tsx';
import { Avatar } from '../ui/parts.tsx';
import { music } from '../call/music.ts';
import { MusicTile } from './Music.tsx';
import { LiveVideo } from '../ui/video.tsx';

const GAP = 8;

/** Maior tamanho de quadro que cabe todo mundo sem rolar. */
export function fitTiles(width: number, height: number, count: number, tall: boolean) {
  let best = { w: 0, h: 0 };
  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols);
    const cellW = (width - GAP * (cols - 1)) / cols;
    const cellH = (height - GAP * (rows - 1)) / rows;
    // No celular o quadro pode esticar; na tela grande mantém 16:9.
    const ratio = tall ? Math.min(16 / 9, Math.max(3 / 4, cellW / cellH)) : 16 / 9;
    const w = Math.min(cellW, cellH * ratio);
    if (w * (w / ratio) > best.w * best.h) best = { w, h: w / ratio };
  }
  return { w: Math.floor(best.w), h: Math.floor(best.h) };
}

export function Stage({ openPerson }: { openPerson: (peerId: string) => void }) {
  const peers = useStore(call, (s) => s.peers);
  const watching = useStore(call, (s) => s.watching);
  const mine = useStore(call, (s) => s.screen);
  const shared = peers.find((p) => p.peerId === watching && p.screen);
  const sharers = peers.filter((p) => p.screen && !isMe(p));
  const bot = useStore(music, (s) => s.state !== null);
  const viewers = useStore(call, (s) => s.peers.filter((p) => p.watching === s.myPeerId).length);
  return (
    <>
      {mine && (
        <p className="mb-2 flex min-h-11 items-center gap-3 rounded-md bg-lado px-4 text-sm">
          <Screen className="size-4 text-verde" />
          <span className="flex-1">Você está compartilhando a tela.</span>
          <span className="font-mono text-[13px] text-suave">{viewers === 1 ? '1 assistindo' : `${viewers} assistindo`}</span>
        </p>
      )}
      {shared ? (
        <>
          <SharedScreen key={shared.peerId} peer={shared} sharers={sharers} />
          <ul className="flex h-[104px] shrink-0 gap-2 overflow-x-auto pt-2 sm:h-32 sm:justify-center">
            {peers.map((p) => <li key={p.peerId} className="aspect-[4/3] h-full shrink-0 sm:aspect-video"><Tile peer={p} open={openPerson} small /></li>)}
            {bot && <li className="aspect-[4/3] h-full shrink-0 sm:aspect-video"><MusicTile small /></li>}
          </ul>
        </>
      ) : <Grid peers={peers} open={openPerson} bot={bot} />}
    </>
  );
}

const phone = matchMedia('(max-width: 639px)');
const useNarrow = () => useSyncExternalStore((fn) => (phone.addEventListener('change', fn), () => phone.removeEventListener('change', fn)), () => phone.matches);

function Grid({ peers, open, bot }: { peers: PeerInfo[]; open: (peerId: string) => void; bot: boolean }) {
  // No celular os quadros são pequenos demais para o player do YouTube: ele ganha uma faixa própria em cima.
  const narrow = useNarrow();
  const video = useStore(music, (s) => s.state?.queue[0]?.kind === 'youtube' && !s.off);
  const above = bot && video && narrow;
  const inside = bot && !above;
  const count = Math.max(1, peers.length + (inside ? 1 : 0));
  const box = useRef<HTMLUListElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setSize(fitTiles(el.clientWidth, el.clientHeight, count, el.clientWidth < 640));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [count]);
  return (
    <>
    {above && <div className="mb-2 h-[260px] shrink-0"><MusicTile /></div>}
    <ul ref={box} className="flex min-h-0 flex-1 flex-wrap content-center justify-center gap-2 overflow-hidden">
      {peers.map((p) => <li key={p.peerId} style={{ width: size.w, height: size.h }}><Tile peer={p} open={open} /></li>)}
      {inside && <li style={{ width: size.w, height: size.h }}><MusicTile /></li>}
    </ul>
    </>
  );
}

function Tile({ peer, open, small = false }: { peer: PeerInfo; open: (peerId: string) => void; small?: boolean }) {
  const mine = isMe(peer);
  const status = useStore(call, (s) => s.links[peer.peerId]);
  const myCam = useStore(media, (s) => (mine ? s.cam : null));
  const mirror = useStore(settings, (s) => s.mirror);
  const [own, setOwn] = useState<MediaStream | null>(null);
  useEffect(() => setOwn(myCam ? new MediaStream([myCam]) : null), [myCam]);
  const stream = mine ? own : engine.stream(peer.peerId, 'cam');
  const serverId = useStore(call, (s) => s.call?.serverId);
  const server = useStore(app, (s) => s.servers.find((x) => x.id === serverId));
  const name = nameIn(serverId, peer.user);
  const net = useStore(call, (s) => s.net[peer.peerId]);
  const rising = useStore(call, (s) => s.floating.filter((f) => f.peerId === peer.peerId));
  const poor = !mine && net && (net.ms > 250 || net.loss > 0.08);
  const trouble = mine ? null
    : peer.reconnecting ? 'sem internet, voltando'
    : status === 'failed' ? 'não conectou com você'
    : status === 'reconnecting' ? 'reconectando'
    : status !== 'connected' ? 'conectando' : null;
  return (
    <button
      style={{ background: peer.cam && stream ? 'var(--color-lado)' : `color-mix(in srgb, ${peer.user.color} 42%, var(--color-trilho))` }} {...onMenu(name, () => personMenu(peer.user, server))}
      type="button" onClick={() => open(peer.peerId)} data-peer={peer.user.name} data-status={mine ? 'me' : status}
      aria-label={`${peer.user.name}${mine ? ' (você)' : ''}. Abrir opções`}
      className={`relative block size-full overflow-hidden rounded-lg text-left outline-offset-[-2px] after:pointer-events-none after:absolute after:inset-0 after:rounded-lg after:transition-[box-shadow] ${peer.speaking ? 'after:shadow-[inset_0_0_0_3px_var(--color-verde)]' : ''}`}
    >
      {peer.cam && stream
        ? <LiveVideo stream={stream} mirrored={mine && mirror} waiting={trouble ? undefined : 'abrindo a câmera'} className="" />
        : <span className={`grid size-full place-items-center ${small ? 'pb-4' : ''}`}><Avatar user={peer.user} className={small ? 'size-12 text-sm' : 'size-24 text-3xl'} /></span>}
      {trouble && (
        <span className="absolute inset-0 grid place-items-center bg-black/65 p-2 text-center font-mono text-[13px] text-white">
          <span>{!small && <b className="mb-1 block font-sans text-base">{name}</b>}{trouble}</span>
        </span>
      )}
      <span className={`absolute bottom-1.5 left-1.5 flex max-w-[calc(100%-12px)] items-center gap-1.5 rounded-md bg-black/60 px-2 font-medium text-white ${small ? 'py-0.5 text-xs' : 'py-1 text-sm'}`}>
        {peer.deaf ? <EarsOff className="size-3.5" /> : !peer.mic && <MicOff className="size-3.5" />}
        <span className="truncate">{mine ? 'Você' : name}</span>
        {peer.screen && <Screen className="size-3.5" />}
      </span>
      {rising.map((f) => <span key={f.id} aria-hidden="true" className={`flutua pointer-events-none absolute bottom-6 ${small ? 'text-3xl' : 'text-5xl'}`} style={{ left: `${22 + ((f.id * 37) % 50)}%` }}>{f.value}</span>)}
      {poor && !small && <span className="absolute top-2 right-2 flex items-center gap-1.5 rounded-md bg-black/60 px-2 py-1 text-xs text-white"><Signal className="size-3.5 text-[#e8b93c]" />conexão fraca</span>}
    </button>
  );
}

function SharedScreen({ peer, sharers }: { peer: PeerInfo; sharers: PeerInfo[] }) {
  const box = useRef<HTMLDivElement>(null);
  // O status muda quando a conexão é refeita: relê a faixa da tela junto.
  const status = useStore(call, (s) => s.links[peer.peerId]);
  const stream = engine.stream(peer.peerId, 'screen');
  const full = () => {
    if (document.fullscreenElement) return void document.exitFullscreen();
    const el = box.current!;
    if (el.requestFullscreen) void el.requestFullscreen().catch(() => {}); // Recusado pelo navegador: a tela segue como está.
    else (el.querySelector('video') as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null)?.webkitEnterFullscreen?.();
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-11 items-center gap-2">
        {sharers.length > 1 ? (
          <div role="tablist" aria-label="Telas compartilhadas" className="flex min-w-0 gap-1 overflow-x-auto">
            {sharers.map((p) => (
              <button key={p.peerId} role="tab" type="button" aria-selected={p.peerId === peer.peerId} onClick={() => engine.watch(p.peerId)}
                className={`flex min-h-11 items-center gap-2 border-b-2 px-3 text-sm font-semibold whitespace-nowrap transition-colors ${p.peerId === peer.peerId ? 'border-coral' : 'border-transparent text-suave hover:text-papel'}`}>
                Tela de {p.user.name}
              </button>
            ))}
          </div>
        ) : <p className="flex min-w-0 items-center gap-2 text-sm font-semibold"><Screen className="size-4 text-verde" /><span className="truncate">Tela de {peer.user.name}</span></p>}
        <button type="button" className="btn-icon ml-auto" aria-label="Tela cheia" title="Tela cheia" onClick={full}><Expand /></button>
      </div>
      <div ref={box} data-screen={peer.user.name} onDoubleClick={full} className="relative min-h-0 flex-1 overflow-hidden rounded-lg bg-black">
        <LiveVideo
          stream={stream} fit="contain"
          waiting={status === 'connected' ? `esperando a tela de ${peer.user.name}` : status === 'failed' ? `Você e ${peer.user.name} não conseguiram se conectar, então a tela não chega aqui.` : `reconectando com ${peer.user.name}`}
        />
        {status !== 'connected' && <p className="absolute top-3 left-3 rounded-md bg-black/70 px-3 py-1.5 font-mono text-[13px] text-white">{status === 'failed' ? `sem conexão com ${peer.user.name}` : 'reconectando'}</p>}
      </div>
    </div>
  );
}
