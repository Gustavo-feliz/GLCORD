import { useEffect, useMemo, useRef, useState } from 'react';
import { BOARD, type BoardSound } from '../../../shared/constants.ts';
import { Chat } from '../chat/Chat.tsx';
import { chat, chatActions } from '../chat/store.ts';
import { call, canShareScreen, engine } from '../call/engine.ts';
import { music } from '../call/music.ts';
import { devices, media } from '../call/media.ts';
import { app, openPanel } from '../lib/app.ts';
import { can, tintIn } from '../lib/rooms.ts';
import { callLink, navigate } from '../lib/router.ts';
import { comboText, device, settings } from '../lib/settings.ts';
import { useStore } from '../lib/store.ts';
import { useCode } from '../lib/streamer.ts';
import { leaveCall } from '../shell/Shell.tsx';
import { favorites, noteEmoji } from '../ui/EmojiPicker.tsx';
import { AddPerson, Back, Cam, CamOff, Chat as ChatIcon, Close, Ears, EarsOff, Hangup, Mic, MicOff, Music, Phone, Screen, ScreenOff, Smile, Sound } from '../ui/icons.tsx';
import { InvitePanel } from '../ui/InvitePanel.tsx';
import { CopyButton, Dialog, Menu } from '../ui/parts.tsx';
import { MusicAlert } from './Music.tsx';
import { PersonDialog } from './PersonDialog.tsx';
import { Stage } from './Stage.tsx';

const typing = (target: EventTarget | null) => target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);

/** Solta ou cola arquivos em qualquer ponto da sala. */
export function useDropFiles(roomId: string, onFiles?: () => void) {
  const [dropping, setDropping] = useState(false);
  const depth = useRef(0);
  const after = useRef(onFiles);
  after.current = onFiles;
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length === 0 || (typing(e.target) && e.clipboardData!.types.includes('text/plain'))) return;
      e.preventDefault();
      after.current?.();
      chatActions.sendFiles(roomId, files);
    };
    addEventListener('paste', paste);
    return () => removeEventListener('paste', paste);
  }, [roomId]);
  const has = (e: React.DragEvent) => e.dataTransfer.types.includes('Files');
  return {
    zone: {
      onDragEnter: (e: React.DragEvent) => has(e) && (e.preventDefault(), depth.current++, setDropping(true)),
      onDragOver: (e: React.DragEvent) => has(e) && e.preventDefault(),
      onDragLeave: (e: React.DragEvent) => has(e) && --depth.current <= 0 && setDropping(false),
      onDrop: (e: React.DragEvent) => {
        if (!has(e)) return;
        e.preventDefault();
        depth.current = 0;
        setDropping(false);
        after.current?.();
        chatActions.sendFiles(roomId, [...e.dataTransfer.files]);
      },
    },
    cover: dropping && <div className="pointer-events-none absolute inset-3 z-40 grid place-items-center rounded-lg border-2 border-dashed border-papel bg-tinta/90 text-xl font-bold">Solte para mandar no chat</div>,
  };
}

export function CallRoom() {
  const details = useStore(call, (s) => s.call)!;
  const peers = useStore(call, (s) => s.peers);
  const chatOpen = useStore(chat, (s) => s.open);
  const server = useStore(app, (s) => s.servers.find((x) => x.id === details.serverId));
  const members = useStore(app, (s) => (details.serverId ? s.members[details.serverId] : undefined));
  const code = useCode(details.code);
  const [adding, setAdding] = useState(false);
  const [person, setPerson] = useState<string | null>(null);
  const { zone, cover } = useDropFiles(details.id, () => chatActions.setOpen(true));

  useEffect(() => {
    engine.setViewing(true);
    // Canal de voz tem a conversa dele nos canais de texto ao lado: ali o chat começa fechado.
    if (details.kind !== 'voice' && matchMedia(details.kind === 'dm' ? '(min-width: 1024px)' : '(min-width: 1200px)').matches) chatActions.setOpen(true);
    return () => {
      engine.setViewing(false);
      chatActions.setOpen(false);
    };
  }, [details.kind]);
  const people = useMemo(() => members?.map((m) => m.user) ?? [...details.members, ...peers.map((p) => p.user)].filter((u, i, all) => all.findIndex((x) => x.id === u.id) === i), [members, details.members, peers]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-trilho [--fundo:var(--color-trilho)]" {...zone}>
      <header className="flex h-16 shrink-0 items-center gap-1 px-2 sm:gap-2 sm:px-4 md:h-13">
        <button type="button" className="btn-icon md:hidden" aria-label="Voltar para o início. A chamada continua." title="A chamada continua" onClick={() => navigate(details.serverId ? `/s/${details.serverId}` : '/')}><Back /></button>
        {details.kind === 'call' ? (
          <>
            <div className="flex min-w-0 items-baseline gap-3">
              <span className="font-mono text-[clamp(1.1rem,5vw,1.3rem)] font-medium tracking-[-0.02em] whitespace-nowrap select-all">{code}</span>
              {details.nickname && <span className="hidden truncate text-suave md:block">{details.nickname}</span>}
            </div>
            <CopyButton text={callLink(details.code)} label="Copiar link" className="btn-icon w-auto gap-2 px-3 text-sm max-sm:[&>span]:sr-only" />
          </>
        ) : <h1 className="flex min-w-0 items-center gap-2.5 px-1 font-bold">{details.kind === 'voice' ? <Sound className="text-fraco" /> : <Phone className="text-fraco" />}<span className="truncate">{details.name}</span></h1>}
        {details.kind === 'call' && <button type="button" className="btn btn-sm ml-auto max-sm:px-3" aria-label="Adicionar pessoas" onClick={() => setAdding(true)}><AddPerson /><span className="max-sm:sr-only">Adicionar pessoas</span></button>}
        {server && can(server, 'invite') && <button type="button" className="btn btn-sm ml-auto max-sm:px-3" aria-label="Convidar para o servidor" onClick={() => openPanel({ name: 'server', id: server.id, page: 'convites' })}><AddPerson /><span className="max-sm:sr-only">Convidar</span></button>}
      </header>
      <Banners />
      <div className="relative flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col px-2 sm:px-4"><Stage openPerson={setPerson} /></div>
        {chatOpen && (
          <aside aria-label="Chat da chamada" className="flex min-h-0 w-full flex-col bg-tinta max-lg:absolute max-lg:inset-0 max-lg:z-20 [--fundo:var(--color-tinta)] lg:w-[380px] lg:rounded-tl-lg">
            <div className="flex h-12 shrink-0 items-center justify-between pr-2 pl-4"><h2 className="font-bold">Chat</h2><button type="button" className="btn-icon" aria-label="Fechar chat" onClick={() => chatActions.setOpen(false)}><Close /></button></div>
            <Chat roomId={details.id} people={people} placeholder="Mensagem" narrow moderator={server ? can(server, 'messages') : false} canPin={server ? can(server, 'messages') : true} tint={server && tintIn(server)} server={server} />
          </aside>
        )}
      </div>
      <Controls />
      {adding && <Dialog title="Adicionar pessoas" onClose={() => setAdding(false)}><InvitePanel call={details} peers={peers} showCode /></Dialog>}
      {person && <PersonDialog peerId={person} onClose={() => setPerson(null)} />}
      {cover}
    </div>
  );
}

function Banners() {
  const connected = useStore(app, (s) => s.connected);
  const outdated = useStore(app, (s) => s.outdated);
  const blocked = useStore(call, (s) => s.audioBlocked);
  const failed = useStore(call, (s) => s.peers.filter((p) => s.links[p.peerId] === 'failed' && !p.reconnecting).map((p) => p.user.name));
  const { micError, camError } = useStore(media, (s) => s);
  const [hidden, setHidden] = useState<string[]>([]);
  const problems = [micError, camError].filter((e): e is string => e !== null && !hidden.includes(e));
  const line = 'mx-2 mb-2 flex min-h-11 items-center justify-between gap-3 rounded-md bg-s2 px-4 py-2 text-sm sm:mx-4';
  return (
    <div role="status">
      {!connected && <p className={line}>Sua internet caiu. Reconectando.</p>}
      {blocked && <p className={line}>O navegador segurou o som.<button type="button" className="btn btn-main btn-sm" onClick={engine.unblockAudio}><Sound className="size-4" />Ativar áudio</button></p>}
      {outdated && <p className={line}>O site foi atualizado. Recarregue para ter tudo funcionando.<button type="button" className="btn btn-sm" onClick={() => location.reload()}>Recarregar</button></p>}
      <MusicAlert className={line} />
      {connected && failed.length > 0 && <p className={line}>Você e {new Intl.ListFormat('pt-BR').format(failed)} não conseguiram se conectar. A rede de um dos lados está bloqueando a chamada. Continuo tentando. Se demorar, saiam e entrem de novo, ou troquem de Wi-Fi para 4G.</p>}
      {problems.map((p) => <p key={p} className={line}>{p}<button type="button" className="btn btn-sm" onClick={() => setHidden([...hidden, p])}>Entendi</button></p>)}
    </div>
  );
}

const SOUNDS: Record<BoardSound, string> = { palmas: 'Palmas', buzina: 'Buzina', tambor: 'Ba dum tss', grilo: 'Grilos', vitoria: 'Vitória', derrota: 'Que pena', suspense: 'Suspense', sino: 'Sino' };

function Fun() {
  const board = useStore(settings, (s) => s.board);
  return (
    <div className="p-1.5">
      <div className="grid grid-cols-6">
        {favorites().map((e) => <button key={e} type="button" aria-label={`Mandar ${e} para todos`} className="grid h-11 place-items-center rounded-md text-2xl transition-[background-color,scale] hover:bg-s2 active:scale-90" onClick={() => (noteEmoji(e), engine.fun('emoji', e))}>{e}</button>)}
      </div>
      <p className="px-1 pt-3 pb-1.5 text-xs font-semibold text-fraco">Sons, todos ouvem</p>
      <div className="grid grid-cols-2 gap-1.5">
        {BOARD.map((b) => <button key={b} type="button" className="min-h-11 rounded-md bg-s1 px-3 text-left text-sm font-medium transition-colors hover:bg-s2 active:bg-linha md:min-h-9.5" onClick={() => engine.fun('sound', b)}>{SOUNDS[b]}</button>)}
      </div>
      {!board && <p className="px-1 pt-2 text-xs text-suave">Você desligou os sons para si em Avisos e sons.</p>}
    </div>
  );
}

function Controls() {
  const { micOn, mic, deaf, camOn, micBusy, camBusy } = useStore(media, (s) => s);
  const keys = useStore(settings, (s) => s.keys);
  const talk = useStore(device, (s) => s.inputMode === 'talk');
  const roomId = useStore(call, (s) => s.call!.id);
  const screen = useStore(call, (s) => s.screen);
  const playing = useStore(music, (s) => s.state?.playing ?? false);
  const open = useStore(chat, (s) => s.open);
  const unread = useStore(app, (s) => (open ? 0 : (s.unread[roomId]?.count ?? 0)));
  const live = micOn && !deaf && mic !== null;
  const tip = (text: string, key: string) => (key ? `${text} (${comboText(key)})` : text);
  // Desligado fica vermelho, para ninguém falar mudo sem perceber.
  const base = 'relative grid size-12 shrink-0 max-[410px]:size-11 place-items-center rounded-full transition-[background-color,color,scale] duration-150 active:scale-94';
  const plain = `${base} bg-s2 text-papel hover:bg-linha`;
  const off = `${base} bg-[color-mix(in_srgb,var(--color-perigo)_24%,var(--color-trilho))] text-[color-mix(in_srgb,var(--color-perigo)_70%,var(--color-papel))] hover:bg-[color-mix(in_srgb,var(--color-perigo)_34%,var(--color-trilho))]`;
  const on = `${base} bg-papel text-tinta hover:bg-suave`;
  return (
    <footer className={`flex shrink-0 justify-center px-2 pt-2 pb-[max(14px,env(safe-area-inset-bottom))] ${open ? 'max-lg:[@media(max-height:500px)]:hidden' : ''}`}>
      <div className="flex items-center gap-1 rounded-full bg-lado p-1.5 [box-shadow:var(--shadow-alto)] min-[400px]:gap-2">
        <button type="button" className={live ? plain : off} aria-busy={micBusy} aria-label={live ? 'Desligar microfone' : 'Ligar microfone'} title={tip(live ? (talk ? `Segure ${comboText(keys.talk)} para falar` : 'Desligar microfone') : 'Ligar microfone', keys.mic)} onClick={devices.toggleMic}>{live ? <Mic /> : <MicOff />}</button>
        <button type="button" className={`${deaf ? off : plain} max-sm:hidden`} aria-label={deaf ? 'Voltar a ouvir' : 'Parar de ouvir'} title={tip(deaf ? 'Voltar a ouvir' : 'Parar de ouvir', keys.deaf)} onClick={devices.toggleDeaf}>{deaf ? <EarsOff /> : <Ears />}</button>
        <button type="button" className={camOn ? on : plain} aria-busy={camBusy} aria-label={camOn ? 'Desligar câmera' : 'Ligar câmera'} title={tip(camOn ? 'Desligar câmera' : 'Ligar câmera', keys.cam)} onClick={devices.toggleCam}>{camOn ? <Cam /> : <CamOff />}</button>
        {canShareScreen && (screen ? (
          <button type="button" className={`${base} bg-verde text-sobre hover:brightness-110`} aria-label="Parar de compartilhar" title="Parar de compartilhar" onClick={engine.stopShare}><ScreenOff /></button>
        ) : (
          <Menu label="Compartilhar tela" up align="center" triggerClass={plain} trigger={<Screen />}>
            {(close) => ([['text', 'Texto nítido', 'Código, páginas e documentos. 1080p, 15 fps.'], ['motion', 'Jogo e vídeo', 'Movimento liso. 1080p, 30 fps.']] as const).map(([mode, name, about]) => (
              <button key={mode} type="button" className="item py-2" onClick={() => (close(), void engine.share(mode))}>
                <span><b className="font-semibold">{name}</b><span className="block text-xs text-suave">{about}</span></span>
              </button>
            ))}
          </Menu>
        ))}
        <Menu label="Reações e sons" up wide align="center" triggerClass={plain} trigger={<Smile />}>{() => <Fun />}</Menu>
        <button type="button" className={playing ? `${base} bg-verde text-sobre hover:brightness-110` : plain} aria-label="Música" title="Tocar música para todos" onClick={() => openPanel({ name: 'music' })}><Music /></button>
        <button type="button" className={open ? on : plain} aria-label={unread ? `Chat, ${unread} novas` : 'Chat'} title="Chat" aria-expanded={open} onClick={() => chatActions.setOpen(!open)}>
          <ChatIcon />
          {unread > 0 && <span className="absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full border-3 border-lado bg-perigo px-1 text-[11px] font-bold text-white box-content">{unread > 99 ? '99+' : unread}</span>}
        </button>
        <button type="button" className={`${base} w-16 max-[410px]:w-13 bg-perigo text-white hover:brightness-90 sm:ml-1`} aria-label="Sair da chamada" title="Sair da chamada" onClick={() => leaveCall(true)}><Hangup /></button>
      </div>
    </footer>
  );
}
