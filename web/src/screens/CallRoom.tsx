import { useEffect, useMemo, useRef, useState } from 'react';
import { Chat } from '../chat/Chat.tsx';
import { chat, chatActions } from '../chat/store.ts';
import { call, canShareScreen, engine } from '../call/engine.ts';
import { devices, media } from '../call/media.ts';
import { app, openPanel } from '../lib/app.ts';
import { can, tintIn } from '../lib/rooms.ts';
import { callLink, navigate } from '../lib/router.ts';
import { comboText, device, settings } from '../lib/settings.ts';
import { useStore } from '../lib/store.ts';
import { AddPerson, Back, Bars, Cam, CamOff, Chat as ChatIcon, Close, Ears, EarsOff, Leave, Mic, MicOff, Phone, Screen, ScreenOff, Sound } from '../ui/icons.tsx';
import { InvitePanel } from '../ui/InvitePanel.tsx';
import { CopyButton, Dialog, Menu } from '../ui/parts.tsx';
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
  const [adding, setAdding] = useState(false);
  const [person, setPerson] = useState<string | null>(null);
  const { zone, cover } = useDropFiles(details.id, () => chatActions.setOpen(true));

  useEffect(() => {
    engine.setViewing(true);
    if (matchMedia('(min-width: 1200px)').matches || (details.kind === 'dm' && matchMedia('(min-width: 1024px)').matches)) chatActions.setOpen(true);
    return () => {
      engine.setViewing(false);
      chatActions.setOpen(false);
    };
  }, [details.kind]);
  const people = useMemo(() => members?.map((m) => m.user) ?? [...details.members, ...peers.map((p) => p.user)].filter((u, i, all) => all.findIndex((x) => x.id === u.id) === i), [members, details.members, peers]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden" {...zone}>
      <header className="flex h-16 shrink-0 items-center gap-1 px-2 sm:gap-2 sm:px-4 md:h-14">
        <button type="button" className="btn-icon md:hidden" aria-label="Voltar para o início. A chamada continua." title="A chamada continua" onClick={() => navigate(details.serverId ? `/s/${details.serverId}` : '/')}><Back /></button>
        {details.kind === 'call' ? (
          <>
            <div className="flex min-w-0 items-baseline gap-3">
              <span className="font-mono text-[clamp(1.2rem,5.4vw,1.6rem)] font-medium tracking-[-0.02em] whitespace-nowrap select-all">{details.code}</span>
              {details.nickname && <span className="hidden truncate text-suave md:block">{details.nickname}</span>}
            </div>
            <CopyButton text={callLink(details.code)} label="Copiar link" className="btn-icon w-auto gap-2 px-3 text-sm max-sm:[&>span]:sr-only" />
          </>
        ) : <h1 className="flex min-w-0 items-center gap-2.5 px-1 text-lg font-extrabold">{details.kind === 'voice' ? <Bars className="text-suave" /> : <Phone className="text-suave" />}<span className="truncate">{details.name}</span></h1>}
        {details.kind === 'call' && <button type="button" className="btn btn-sm ml-auto max-sm:px-3" aria-label="Adicionar pessoas" onClick={() => setAdding(true)}><AddPerson /><span className="max-sm:sr-only">Adicionar pessoas</span></button>}
        {server && can(server, 'invite') && <button type="button" className="btn btn-sm ml-auto max-sm:px-3" aria-label="Convidar para o servidor" onClick={() => openPanel({ name: 'server', id: server.id, page: 'convites' })}><AddPerson /><span className="max-sm:sr-only">Convidar</span></button>}
      </header>
      <Banners />
      <div className="relative flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col px-2 sm:px-4"><Stage openPerson={setPerson} /></div>
        {chatOpen && (
          <aside aria-label="Chat da chamada" className="flex min-h-0 w-full flex-col bg-tinta max-lg:absolute max-lg:inset-0 max-lg:z-20 lg:w-[380px] lg:border-l lg:border-linha">
            <div className="flex h-12 shrink-0 items-center justify-between pr-2 pl-4"><h2 className="font-bold">Chat</h2><button type="button" className="btn-icon" aria-label="Fechar chat" onClick={() => chatActions.setOpen(false)}><Close /></button></div>
            <Chat roomId={details.id} people={people} placeholder="Mensagem" narrow moderator={server ? can(server, 'messages') : false} canPin={server ? can(server, 'messages') : true} tint={server && tintIn(server)} />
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
  const blocked = useStore(call, (s) => s.audioBlocked);
  const failed = useStore(call, (s) => s.peers.filter((p) => s.links[p.peerId] === 'failed' && !p.reconnecting).map((p) => p.user.name));
  const { micError, camError } = useStore(media, (s) => s);
  const [hidden, setHidden] = useState<string[]>([]);
  const problems = [micError, camError].filter((e): e is string => e !== null && !hidden.includes(e));
  const line = 'mx-2 mb-2 flex min-h-11 items-center justify-between gap-3 rounded-md border border-borda bg-s1 px-4 py-2 text-sm sm:mx-4';
  return (
    <div role="status">
      {!connected && <p className={line}>Sua internet caiu. Reconectando.</p>}
      {blocked && <p className={line}>O navegador segurou o som.<button type="button" className="btn btn-main btn-sm" onClick={engine.unblockAudio}><Sound className="size-4" />Ativar áudio</button></p>}
      {connected && failed.length > 0 && <p className={line}>Você e {new Intl.ListFormat('pt-BR').format(failed)} não conseguiram se conectar. A rede de um dos lados bloqueia a conexão direta. Trocar de Wi-Fi para 4G, ou o contrário, costuma resolver. Continuo tentando.</p>}
      {problems.map((p) => <p key={p} className={line}>{p}<button type="button" className="btn btn-sm" onClick={() => setHidden([...hidden, p])}>Entendi</button></p>)}
    </div>
  );
}

function Controls() {
  const { micOn, mic, deaf, camOn, micBusy, camBusy } = useStore(media, (s) => s);
  const keys = useStore(settings, (s) => s.keys);
  const talk = useStore(device, (s) => s.inputMode === 'talk');
  const roomId = useStore(call, (s) => s.call!.id);
  const screen = useStore(call, (s) => s.screen);
  const open = useStore(chat, (s) => s.open);
  const unread = useStore(app, (s) => (open ? 0 : (s.unread[roomId]?.count ?? 0)));
  const leave = () => {
    const { serverId, kind } = call.get().call!;
    engine.leave();
    if (kind !== 'dm') navigate(serverId ? `/s/${serverId}` : '/');
  };
  const live = micOn && !deaf && mic !== null;
  // Ligado = contorno. Desligado = preenchido em papel, para ninguém falar mudo sem perceber.
  const base = 'btn relative h-14 w-14 flex-col gap-0.5 px-0 text-[11px] sm:w-20 lg:w-24';
  const off = 'border-papel bg-papel text-tinta hover:not-disabled:bg-suave';
  const text = 'max-sm:sr-only';
  return (
    <footer className={`flex shrink-0 items-center justify-center gap-2 px-2 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] ${open ? 'max-lg:[@media(max-height:500px)]:hidden' : ''}`}>
      <button type="button" className={`${base} ${live ? '' : off}`} aria-busy={micBusy} aria-label={live ? 'Desligar microfone' : 'Ligar microfone'} title={keys.mic && `Atalho: ${comboText(keys.mic)}`} onClick={devices.toggleMic}>
        {live ? <Mic /> : <MicOff />}<span className={text}>{live ? (talk ? 'Aperte e fale' : 'Microfone') : 'Sem som'}</span>
      </button>
      <button type="button" className={`${base} ${deaf ? off : ''} max-sm:hidden`} aria-label={deaf ? 'Voltar a ouvir' : 'Parar de ouvir'} title={keys.deaf && `Atalho: ${comboText(keys.deaf)}`} onClick={devices.toggleDeaf}>
        {deaf ? <EarsOff /> : <Ears />}<span className={text}>{deaf ? 'Sem ouvir' : 'Ouvir'}</span>
      </button>
      <button type="button" className={`${base} ${camOn ? '' : off}`} aria-busy={camBusy} aria-label={camOn ? 'Desligar câmera' : 'Ligar câmera'} onClick={devices.toggleCam}>
        {camOn ? <Cam /> : <CamOff />}<span className={text}>Câmera</span>
      </button>
      {canShareScreen && (screen ? (
        <button type="button" className={`${base} btn-main`} aria-label="Parar de compartilhar" onClick={engine.stopShare}><ScreenOff /><span className={text}>Parar</span></button>
      ) : (
        <Menu label="Compartilhar tela" up align="center" triggerClass={base} trigger={<><Screen /><span className={text}>Tela</span></>}>
          {(close) => ([['text', 'Texto nítido', 'Código, páginas e documentos. 1080p, 15 fps.'], ['motion', 'Jogo e vídeo', 'Movimento liso. 1080p, 30 fps.']] as const).map(([mode, name, about]) => (
            <button key={mode} type="button" className="item py-2.5" onClick={() => (close(), void engine.share(mode))}>
              <span><b className="text-base">{name}</b><span className="block text-suave">{about}</span></span>
            </button>
          ))}
        </Menu>
      ))}
      <button type="button" className={`${base} ${open ? 'border-papel' : ''}`} aria-label={unread ? `Chat, ${unread} novas` : 'Chat'} aria-expanded={open} onClick={() => chatActions.setOpen(!open)}>
        <ChatIcon /><span className={text}>Chat</span>
        {unread > 0 && <span className="absolute -top-1.5 -right-1.5 grid h-6 min-w-6 place-items-center rounded-sm bg-papel px-1 font-mono text-xs font-bold text-tinta">{unread > 99 ? '99+' : unread}</span>}
      </button>
      <button type="button" className={`${base} sm:ml-4`} aria-label="Sair da chamada" onClick={leave}><Leave /><span className={text}>Sair</span></button>
    </footer>
  );
}
