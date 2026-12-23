import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { MAX_MESSAGE_CHARS, nameKey } from '../../../shared/constants.ts';
import type { ChatFile, ChatMessage, PublicUser, ServerInfo } from '../../../shared/types.ts';
import { api, errorText } from '../lib/api.ts';
import { app, confirmAction, openPanel, socket, toast } from '../lib/app.ts';
import { nameIn } from '../lib/rooms.ts';
import { settings } from '../lib/settings.ts';
import { useStore } from '../lib/store.ts';
import { clock, full } from '../lib/time.ts';
import { copyText, personMenu } from '../shell/menus.tsx';
import { onMenu, type MenuItem } from '../ui/ContextMenu.tsx';
import { EmojiPicker, favorites, noteEmoji } from '../ui/EmojiPicker.tsx';
import { Clock, Close, Copy, Download, FileIcon, More, Pencil, Pin, Plus, Reply, Search, Send, Smile, Sound, Trash, Wave } from '../ui/icons.tsx';
import { Avatar, Dialog, Menu, Terminal } from '../ui/parts.tsx';
import { COMMANDS, runCommand } from '../call/music.ts';
import { PlayForAll } from '../screens/Music.tsx';
import { canSpeak, say } from '../lib/speech.ts';
import { Markup } from './markup.tsx';
import { cancel, chat, chatActions, openRoom, readRoom, roomOf, sizeText, type Outgoing } from './store.ts';

const dayName = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();
const attempt = (task: Promise<unknown>) => void task.catch((e: unknown) => toast(errorText(e)));

export interface ChatProps {
  roomId: string;
  /** Quem está na sala, para completar e destacar as citações. */
  people: PublicUser[];
  placeholder: string;
  /** Pode apagar e fixar mensagens dos outros. */
  moderator?: boolean;
  canPin?: boolean;
  narrow?: boolean;
  /** Cor do nome por pessoa (cargo no servidor). */
  tint?: (userId: string) => string | undefined;
  intro?: ReactNode;
  /** Servidor desta conversa: dá apelidos, emojis e as regras do canal. */
  server?: ServerInfo;
  slowmode?: number;
}

export function Chat(props: ChatProps) {
  const { roomId, people, placeholder, narrow = false, intro, server, slowmode = 0 } = props;
  const { messages, more, loading, error, loaded } = useStore(chat, (s) => roomOf(roomId, s));
  const outgoing = useStore(chat, (s) => s.outgoing.filter((o) => o.callId === roomId));
  const me = useStore(app, (s) => s.me)!;
  const density = useStore(settings, (s) => s.density);
  const [zoom, setZoom] = useState<ChatFile | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const height = useRef(0);
  const [away, setAway] = useState(false);
  // Dá para citar pelo nome ou pelo apelido.
  const names = useMemo(() => people.flatMap((p) => [p.name, nameIn(server?.id, p)]), [people, server?.id]);
  useStore(settings, (s) => s.hour24);
  const jailed = useStore(app, (s) => s.members[server?.id ?? '']?.find((m) => m.user.id === me.id)?.timeoutUntil ?? 0);

  // A linha "novas" fica onde a pessoa parou, mesmo depois de marcar como lido.
  const waiting = useRef(app.get().unread[roomId]?.count ?? 0);
  const firstNew = useRef<number | null>(null);
  if (loaded && waiting.current > 0) {
    firstNew.current = messages.filter((m) => m.author.id !== me.id && !m.deleted).at(-waiting.current)?.id ?? null;
    waiting.current = 0;
  }

  useEffect(() => openRoom(roomId), [roomId]);
  const lastId = messages.at(-1)?.id;
  useEffect(() => {
    const read = () => readRoom(roomId);
    read();
    addEventListener('focus', read);
    document.addEventListener('visibilitychange', read);
    return () => (removeEventListener('focus', read), document.removeEventListener('visibilitychange', read));
  }, [roomId, lastId]);

  // Fica no fim enquanto a pessoa estiver no fim, mesmo quando uma imagem termina de carregar.
  useEffect(() => {
    const stick = () => {
      if (atBottom.current && list.current) list.current.scrollTop = list.current.scrollHeight;
    };
    const observer = new ResizeObserver(stick);
    observer.observe(content.current!);
    observer.observe(list.current!);
    return () => observer.disconnect();
  }, []);
  // Ao carregar mensagens antigas, mantém no lugar a que a pessoa estava lendo.
  const firstId = messages[0]?.id;
  useLayoutEffect(() => {
    const el = list.current!;
    if (!atBottom.current && height.current) el.scrollTop += el.scrollHeight - height.current;
  }, [firstId]);
  useLayoutEffect(() => {
    height.current = list.current!.scrollHeight;
  });
  const toEnd = () => {
    atBottom.current = true;
    list.current!.scrollTop = list.current!.scrollHeight;
  };
  const sentCount = outgoing.length;
  useEffect(() => {
    if (sentCount > 0) toEnd();
  }, [sentCount]);

  const onScroll = () => {
    const el = list.current!;
    const left = el.scrollHeight - el.scrollTop - el.clientHeight;
    atBottom.current = left < 60;
    setAway(left > 600);
    if (el.scrollTop < 200 && more && !loading && !error) chatActions.loadOlder(roomId);
  };
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <div ref={list} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain [overflow-anchor:none]">
        <div ref={content} className={`flex min-h-full flex-col justify-end pb-3 ${narrow ? 'px-3' : 'px-3 sm:px-5'}`}>
          {loaded && !more && intro}
          {loading && messages.length === 0 && <p className="py-3 font-mono text-[13px] text-fraco">carregando</p>}
          {error && <p className="flex items-center justify-between gap-3 py-2 text-sm">{error}<button type="button" className="btn btn-sm" onClick={() => (messages.length ? chatActions.loadOlder(roomId) : chatActions.reload(roomId))}>Tentar de novo</button></p>}
          {messages.length + outgoing.length === 0 && loaded && !intro && <Terminal>nenhuma mensagem ainda</Terminal>}
          {messages.map((m, i) => {
            const before = messages[i - 1];
            const newDay = !before || !sameDay(m.createdAt, before.createdAt);
            const joined = !newDay && before.author.id === m.author.id && !m.system && !before.system && m.createdAt - before.createdAt < 5 * 60_000 && !m.replyTo && m.id !== firstNew.current;
            return (
              <div key={m.id}>
                {newDay && <p className="flex items-center gap-3 pt-6 pb-1 text-xs font-semibold text-fraco before:h-px before:flex-1 before:bg-linha after:h-px after:flex-1 after:bg-linha">{sameDay(m.createdAt, Date.now()) ? 'Hoje' : dayName.format(m.createdAt)}</p>}
                {m.id === firstNew.current && <p className="flex items-center gap-3 pt-3 text-xs font-bold text-perigo before:h-px before:flex-1 before:bg-perigo">Novas</p>}
                {m.system ? <Joined message={m} server={server} /> : <Message {...props} message={m} joined={joined} me={me} names={names} low={i > 2} zoom={setZoom} compact={density === 'compact'} />}
              </div>
            );
          })}
          {outgoing.map((o) => <Pending key={o.clientId} item={o} />)}
        </div>
      </div>
      {away && <button type="button" className="btn btn-sm surge absolute right-4 bottom-24 bg-s2 [box-shadow:var(--shadow-alto)]" onClick={toEnd}>Ir para o fim</button>}
      {jailed > Date.now() ? <p className="m-4 mt-1 flex items-center gap-3 rounded-lg bg-campo p-3 text-sm"><Clock className="text-perigo" />Você está de castigo aqui até {full(jailed)}. Dá para ler, mas não para escrever nem entrar na voz.</p>
        : <Composer key={roomId} roomId={roomId} people={people} placeholder={placeholder} server={server} />}
      <Typing roomId={roomId} server={server} slowmode={slowmode} />
      {zoom && <Lightbox file={zoom} close={() => setZoom(null)} />}
    </div>
  );
}

function Lightbox({ file, close }: { file: ChatFile; close: () => void }) {
  return (
    <Dialog title={file.name} wide onClose={close}>
      <img src={`/api/files/${file.id}`} alt={file.name} className="mx-auto max-h-[70vh] rounded-md object-contain" />
      <DownloadLink file={file} className="btn mt-4" />
    </Dialog>
  );
}

/** Aviso de quem chegou no servidor. */
function Joined({ message: m, server }: { message: ChatMessage; server?: ServerInfo }) {
  return (
    <p data-aviso className="group -mx-2 mt-1 flex items-center gap-4 rounded-md px-3 py-1.5 text-suave hover:bg-[color-mix(in_srgb,var(--color-trilho)_24%,transparent)]" {...onMenu(m.author.name, () => personMenu(m.author, server))}>
      <Wave className="size-5 text-verde" /><span><button type="button" className="font-semibold text-papel hover:underline" onClick={() => openPanel({ name: 'profile', userId: m.author.id })}>{nameIn(server?.id, m.author)}</button> entrou no servidor. <time className="font-mono text-xs text-fraco" title={full(m.createdAt)}>{clock(m.createdAt)}</time></span>
    </p>
  );
}

const span = (s: number) => (s < 60 ? `${s} s` : s < 3600 ? `${s / 60} min` : `${s / 3600} h`);
function Typing({ roomId, server, slowmode }: { roomId: string; server?: ServerInfo; slowmode: number }) {
  const names = useStore(app, (s) => (s.typing[roomId] ?? []).map((t) => nameIn(server?.id, t.user)));
  const text = names.length === 0 ? '' : names.length > 3 ? 'Várias pessoas estão escrevendo' : `${new Intl.ListFormat('pt-BR').format(names)} ${names.length > 1 ? 'estão' : 'está'} escrevendo`;
  return <div className="flex h-6 shrink-0 items-start justify-between gap-4 px-5 text-xs text-suave"><p role="status" className="truncate">{text && <>{text}<span className="cursor-pisca ml-1 inline-block h-[0.8em] w-[0.45em] bg-suave" /></>}</p>{slowmode > 0 && <p className="flex shrink-0 items-center gap-1" title="Cada pessoa espera esse tempo entre uma mensagem e outra"><Clock className="size-3" />Modo lento, {span(slowmode)}</p>}</div>;
}

const DownloadLink = ({ file, className = 'btn btn-sm' }: { file: ChatFile; className?: string }) =>
  <a className={className} href={`/api/files/${file.id}?baixar`} download={file.name}><Download className="size-4" />Baixar</a>;

function Message({ message: m, joined, me, names, low, zoom, compact, moderator = false, canPin = true, tint, server, narrow = false }: ChatProps & {
  message: ChatMessage; joined: boolean; me: PublicUser; names: string[]; low: boolean; zoom: (file: ChatFile) => void; compact: boolean;
}) {
  const mine = m.author.id === me.id;
  const editing = useStore(chat, (s) => s.editing === m.id);
  const blocked = useStore(app, (s) => s.friends.blocked.some((u) => u.id === m.author.id));
  const { nameColors, hideBlocked } = useStore(settings, (s) => s);
  const [shown, setShown] = useState(false);
  const name = nameIn(server?.id, m.author);
  const color = tint?.(m.author.id);
  const calls = [me.name, nameIn(server?.id, me)];
  const cited = !mine && m.text.includes('@') && new RegExp(`@(${calls.map((n) => nameKey(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')}|todos)(?![\\p{L}\\p{N}_])`, 'u').test(nameKey(m.text));
  const profile = () => openPanel({ name: 'profile', userId: m.author.id });
  if (blocked && hideBlocked && !shown) return <p className="-mx-2 px-3 py-1.5 text-sm text-fraco">Mensagem de alguém que você bloqueou. <button type="button" className="link" onClick={() => setShown(true)}>Mostrar</button></p>;
  const entries = () => messageEntries({ m, mine, moderator, canPin });
  const quick = 'grid size-8 place-items-center rounded-sm text-suave transition-colors hover:bg-s2 hover:text-papel';
  const side = compact ? 'grid-cols-[44px_minmax(0,1fr)]' : 'grid-cols-[40px_minmax(0,1fr)]';
  return (
    <article id={`m${m.id}`} {...(m.deleted ? {} : onMenu(`Mensagem de ${name}`, entries))} className={`group relative -mx-2 grid gap-x-4 rounded-md px-2 text-[length:var(--chat)] pointer-coarse:pr-9 ${side} ${cited ? 'bg-[color-mix(in_srgb,var(--color-coral)_11%,transparent)] shadow-[inset_2px_0_0_var(--color-coral)]' : 'hover:bg-[color-mix(in_srgb,var(--color-trilho)_24%,transparent)]'} ${compact ? 'py-0.5' : joined ? 'py-0.5' : 'mt-3 py-1'}`}>
      {compact ? <time className="pt-0.5 text-right font-mono text-xs text-fraco" title={full(m.createdAt)}>{clock(m.createdAt)}</time>
        : joined ? <time className="pt-1 text-center font-mono text-[11px] text-fraco opacity-0 group-hover:opacity-100">{clock(m.createdAt)}</time>
        : <button type="button" onClick={profile} aria-label={`Perfil de ${m.author.name}`} className="self-start pt-0.5" {...onMenu(name, () => personMenu(m.author, server))}><Avatar user={m.author} /></button>}
      <div className={`min-w-0 ${compact ? 'flex flex-wrap items-baseline gap-x-2 [&>div]:w-full' : ''}`}>
        {(compact || !joined) && (
          <p className="flex items-baseline gap-2">
            <button type="button" onClick={profile} className="flex min-w-0 items-center gap-1.5 font-semibold hover:underline" style={{ color: nameColors === 'name' ? color : undefined }} {...onMenu(name, () => personMenu(m.author, server))}>{nameColors === 'dot' && color && <i className="size-2.5 shrink-0 rounded-full" style={{ background: color }} />}<span className="truncate">{name}</span></button>
            {!compact && <time className="font-mono text-xs text-fraco" title={full(m.createdAt)}>{clock(m.createdAt)}</time>}
            {m.pinned && <span className="inline-flex items-center gap-1 text-xs text-suave"><Pin className="size-3" />fixada</span>}
          </p>
        )}
        {m.deleted ? <p className="font-mono text-[13px] text-fraco">mensagem apagada</p> : (
          <div>
            {m.replyTo && (
              <button type="button" className="my-1 block w-full truncate border-l-2 border-borda pl-2 text-left text-sm text-suave hover:text-papel" onClick={() => document.getElementById(`m${m.replyTo!.id}`)?.scrollIntoView({ block: 'center' })}>
                <b>{m.replyTo.author}</b> {m.replyTo.excerpt}
              </button>
            )}
            {editing ? <EditBox message={m} /> : m.text && <Markup text={m.text} names={names} me={calls} emojis={server?.emojis} />}
            {m.editedAt && !editing && <span className="font-mono text-[11px] text-fraco" title={full(m.editedAt)}>editada</span>}
            {m.file && <Attachment file={m.file} zoom={zoom} />}
            {m.reactions.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {m.reactions.map((r) => (
                  <button key={r.emoji} type="button" aria-pressed={r.users.includes(me.id)} aria-label={`${r.emoji}, ${r.users.length}`} onClick={() => attempt(chatActions.react(m, r.emoji))}
                    className={`flex min-h-8 items-center gap-1.5 rounded-md border px-2 text-sm transition-colors ${r.users.includes(me.id) ? 'border-coral bg-[color-mix(in_srgb,var(--color-coral)_16%,transparent)]' : 'border-transparent bg-s1 hover:border-borda'}`}>
                    {r.emoji}<span className="font-mono text-xs">{r.users.length}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      {!m.deleted && (
        <div className={`absolute flex items-center focus-within:opacity-100 group-hover:opacity-100 has-[[aria-expanded=true]]:z-10 has-[[aria-expanded=true]]:opacity-100 pointer-coarse:top-0 pointer-coarse:right-0 pointer-fine:-top-4 pointer-fine:right-3 pointer-fine:rounded-md pointer-fine:bg-lado pointer-fine:p-0.5 pointer-fine:opacity-0 pointer-fine:[box-shadow:0_2px_10px_rgb(0_0_0/0.22),0_0_0_1px_var(--color-linha)]`}>
          <span className="hidden pointer-fine:flex">
            {!narrow && favorites().slice(0, 3).map((e) => <button key={e} type="button" className={`${quick} text-lg`} aria-label={`Reação rápida ${e}`} title={`Reagir com ${e}`} onClick={() => (noteEmoji(e), attempt(chatActions.react(m, e)))}>{e}</button>)}
            <button type="button" className={quick} aria-label="Resposta rápida" title="Responder" onClick={() => reply(m)}><Reply className="size-[18px]" /></button>
          </span>
          <Menu label={`Opções da mensagem de ${m.author.name}`} trigger={<More className="size-[18px]" />} triggerClass="btn-icon size-11 pointer-fine:size-8 pointer-fine:rounded-sm" up={low}>
            {(close) => <MessageMenu close={close} m={m} entries={entries()} />}
          </Menu>
        </div>
      )}
    </article>
  );
}

const reply = (m: ChatMessage) => (chat.set({ replyTo: m }), document.getElementById('message')?.focus());

function messageEntries({ m, mine, moderator, canPin }: { m: ChatMessage; mine: boolean; moderator: boolean; canPin: boolean }): MenuItem[] {
  const list: (MenuItem | false)[] = [
    { label: 'Responder', icon: <Reply />, run: () => reply(m) },
    mine && Boolean(m.text) && { label: 'Editar', icon: <Pencil />, run: () => chat.set({ editing: m.id }) },
    canPin && { label: m.pinned ? 'Desafixar' : 'Fixar', icon: <Pin />, run: () => attempt(chatActions.pin(m, !m.pinned)) },
    Boolean(m.text) && { label: 'Copiar texto', icon: <Copy />, run: () => copyText(m.text, 'Texto copiado.') },
    Boolean(m.text) && canSpeak && { label: 'Ouvir mensagem', icon: <Sound />, run: () => say(m.text) },
    settings.get().developer && { label: 'Copiar ID', icon: <Copy />, run: () => copyText(String(m.id), 'ID copiado.') },
    (mine || moderator) && {
      label: 'Apagar', icon: <Trash />, danger: true, run: async () => {
        if (await confirmAction(m.file ? 'A mensagem e o arquivo somem para todo mundo.' : 'A mensagem some para todo mundo.', 'Apagar')) attempt(chatActions.remove(m));
      },
    },
  ];
  return list.filter((e) => e !== false);
}

function MessageMenu({ close, m, entries }: { close: () => void; m: ChatMessage; entries: MenuItem[] }) {
  const [all, setAll] = useState(false);
  const react = (emoji: string) => (close(), attempt(chatActions.react(m, emoji)));
  if (all) return <EmojiPicker pick={react} />;
  return (
    <>
      <div className="mb-1 flex justify-between border-b border-linha pb-1.5">
        {favorites().slice(0, 5).map((emoji) => <button key={emoji} type="button" aria-label={`Reagir com ${emoji}`} className="grid h-11 flex-1 place-items-center rounded-sm text-xl transition-colors hover:bg-s2 md:h-9" onClick={() => (noteEmoji(emoji), react(emoji))}>{emoji}</button>)}
        <button type="button" aria-label="Outros emojis" className="grid h-11 flex-1 place-items-center rounded-sm text-suave transition-colors hover:bg-s2 md:h-9" onClick={() => setAll(true)}><Smile /></button>
      </div>
      {entries.map((e) => <button key={e.label} type="button" className={`item ${e.danger ? 'item-danger' : ''}`} onClick={() => (close(), void e.run?.())}><span className="flex-1">{e.label}</span><span className="[&_svg]:size-[18px]">{e.icon}</span></button>)}
    </>
  );
}

function EditBox({ message }: { message: ChatMessage }) {
  const [text, setText] = useState(message.text);
  const stop = () => chat.set({ editing: null });
  const save = async () => {
    if (text.trim() === message.text) return stop();
    try {
      await chatActions.edit(message.id, text);
      stop();
    } catch (error) {
      toast(errorText(error));
    }
  };
  return (
    <div className="py-1">
      <textarea autoFocus aria-label="Editar mensagem" className="field min-h-20 resize-y py-2.5" maxLength={MAX_MESSAGE_CHARS} value={text} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') stop();
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), void save());
        }} />
      <div className="mt-2 flex gap-2"><button type="button" className="btn btn-main btn-sm" onClick={save}>Salvar</button><button type="button" className="btn btn-sm" onClick={stop}>Cancelar</button></div>
    </div>
  );
}

function Attachment({ file, zoom }: { file: ChatFile; zoom: (file: ChatFile) => void }) {
  const [unplayable, setUnplayable] = useState(false);
  const preview = useStore(settings, (s) => s.mediaPreview);
  const [wanted, setWanted] = useState(false);
  const src = `/api/files/${file.id}`;
  const media = file.kind !== 'file' && !unplayable && (preview || wanted);
  if (media && file.kind === 'image') {
    return (
      <button type="button" className="mt-1 block max-w-full overflow-hidden rounded-md border border-linha" aria-label={`Ampliar ${file.name}`} onClick={() => zoom(file)}>
        <img src={src} alt={file.name} loading="lazy" className="max-h-96 min-h-16 max-w-full object-contain" onError={() => setUnplayable(true)} />
      </button>
    );
  }
  if (media && file.kind === 'audio') {
    return (
      <figure className="mt-1 max-w-md rounded-md bg-lado p-3">
        <figcaption className="mb-2 flex items-baseline justify-between gap-3 text-sm"><span className="truncate font-semibold">{file.name}</span><span className="shrink-0 font-mono text-xs text-suave">{sizeText(file.size)}</span></figcaption>
        <audio src={src} controls preload="metadata" className="h-10 w-full" onError={() => setUnplayable(true)} />
        <div className="mt-2 flex flex-wrap gap-2"><PlayForAll fileId={file.id} /><DownloadLink file={file} /></div>
      </figure>
    );
  }
  if (media) {
    return (
      <figure className="mt-1 max-w-xl">
        <video
          src={src} controls playsInline preload="metadata" className="aspect-video w-full rounded-md bg-lado"
          onError={() => setUnplayable(true)}
          // HEVC em alguns navegadores abre só o som, com largura zero.
          onLoadedMetadata={(e) => e.currentTarget.videoWidth === 0 && setUnplayable(true)}
        />
        <figcaption className="mt-1 flex items-center justify-between gap-3 text-xs text-suave">
          <span className="truncate">{file.name}</span><span className="shrink-0 font-mono">{sizeText(file.size)}</span>
        </figcaption>
      </figure>
    );
  }
  return (
    <div className="mt-1 max-w-xl rounded-md bg-lado p-3">
      <div className="flex items-center gap-3">
        <FileIcon className="size-6 text-suave" />
        <p className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{file.name}</span><span className="font-mono text-xs text-suave">{sizeText(file.size)}</span></p>
        {file.kind !== 'file' && !unplayable && <button type="button" className="btn btn-sm" onClick={() => setWanted(true)}>Mostrar</button>}
        <DownloadLink file={file} />
      </div>
      {unplayable && <p className="mt-2 text-sm text-suave">Este navegador não abre esse formato. Baixe para ver.</p>}
    </div>
  );
}

function Pending({ item: o }: { item: Outgoing }) {
  const percent = o.file ? Math.min(100, Math.floor((o.sent / o.file.size) * 100)) : 0;
  const status = o.status === 'failed' ? o.error
    : o.status === 'offline' ? 'Sem internet. Continuo de onde parou.'
    : o.status === 'queued' ? 'Na fila' : null;
  return (
    <div className="grid grid-cols-[40px_minmax(0,1fr)] gap-x-3 pt-3 pr-7">
      <span />
      {o.file ? (
        <div className="max-w-xl rounded-md border border-borda p-3">
          <div className="flex items-center gap-2">
            <p className="min-w-0 flex-1 truncate text-sm font-semibold">{o.file.name}</p>
            <button type="button" className="btn-icon -my-2 -mr-2" aria-label={`Cancelar envio de ${o.file.name}`} onClick={() => cancel(o.clientId)}><Close className="size-4" /></button>
          </div>
          <div role="progressbar" aria-label="Envio" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="my-2 h-1 bg-s2"><div className="h-full bg-papel" style={{ width: `${percent}%` }} /></div>
          <p className="font-mono text-xs text-suave">{percent}% de {sizeText(o.file.size)}</p>
        </div>
      ) : <p className="[overflow-wrap:anywhere] whitespace-pre-wrap text-suave">{o.text}</p>}
      {status && (
        <p className="col-start-2 mt-1 flex items-center gap-2 text-sm text-suave">
          {status}
          {o.status === 'failed' && <button type="button" className="btn btn-sm" onClick={() => chatActions.retry(o.clientId)}>Tentar de novo</button>}
          {o.status === 'failed' && !o.file && <button type="button" className="btn btn-sm" onClick={() => cancel(o.clientId)}>Descartar</button>}
        </p>
      )}
    </div>
  );
}

/** O que a pessoa estava escrevendo em cada sala, para não perder ao trocar de canal. */
const drafts = new Map<string, string>();

function Composer({ roomId, people, placeholder, server }: { roomId: string; people: PublicUser[]; placeholder: string; server?: ServerInfo }) {
  const [text, setText] = useState(() => drafts.get(roomId) ?? '');
  const [caret, setCaret] = useState(0);
  const [picked, setPicked] = useState(0);
  const replyTo = useStore(chat, (s) => (s.replyTo?.callId === roomId ? s.replyTo : null));
  const { enterSends, spellcheck } = useStore(settings, (s) => s);
  const area = useRef<HTMLTextAreaElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const lastTyping = useRef(0);
  useEffect(() => {
    drafts.set(roomId, text);
  }, [roomId, text]);
  useLayoutEffect(() => {
    const el = area.current!;
    el.style.height = '0';
    el.style.height = `${Math.max(44, Math.min(180, el.scrollHeight))}px`;
  }, [text]);

  const asking = /(?:^|\s)@([^\s@]{0,20})$/.exec(text.slice(0, caret))?.[1];
  const drawing = asking === undefined ? /(?:^|\s):([a-z0-9_]{1,24})$/.exec(text.slice(0, caret))?.[1] : undefined;
  const options = asking !== undefined ? [...people.map((p) => p.name), 'todos'].filter((n) => nameKey(n).startsWith(nameKey(asking))).slice(0, 6)
    : drawing ? (server?.emojis ?? []).filter((e) => e.name.includes(drawing)).map((e) => `${e.name}:`).slice(0, 6) : [];
  const typed = /^\/(\w*)$/.exec(text)?.[1]?.toLowerCase();
  const commands = typed === undefined ? [] : COMMANDS.filter((c) => c.name.startsWith(typed));
  const command = (c: (typeof COMMANDS)[number]) => {
    if (!c.arg) return void (runCommand(`/${c.name}`), setText(''));
    setText(`/${c.name} `);
    area.current?.focus();
  };
  const complete = (name: string) => {
    const start = caret - (asking ?? drawing!).length;
    setText(`${text.slice(0, start)}${name} ${text.slice(caret)}`);
    setCaret(start + name.length + 1);
    requestAnimationFrame(() => (area.current?.focus(), area.current?.setSelectionRange(start + name.length + 1, start + name.length + 1)));
  };
  const insert = (piece: string) => {
    const at = area.current?.selectionStart ?? text.length;
    setText(text.slice(0, at) + piece + text.slice(area.current?.selectionEnd ?? at));
    requestAnimationFrame(() => (area.current?.focus(), area.current?.setSelectionRange(at + piece.length, at + piece.length)));
  };
  const clearReply = () => chat.set({ replyTo: null });
  const send = () => {
    if (!text.trim()) return;
    if (runCommand(text)) return setText('');
    chatActions.sendText(roomId, text.trim(), replyTo?.id);
    setText('');
    clearReply();
    area.current?.focus();
  };
  return (
    <div className="relative shrink-0 px-2 pb-1 sm:px-4">
      {commands.length > 0 && (
        <ul role="listbox" aria-label="Comandos do bot de música" className="popup surge absolute inset-x-4 bottom-full mb-1">
          {commands.map((c, i) => <li key={c.name}><button type="button" role="option" aria-selected={i === picked % commands.length} className={`item ${i === picked % commands.length ? 'bg-s2' : ''}`} onPointerDown={(e) => (e.preventDefault(), command(c))}><span className="font-mono">/{c.name}{c.arg && <span className="text-fraco"> {c.arg}</span>}</span><span className="ml-auto truncate text-suave">{c.about}</span></button></li>)}
        </ul>
      )}
      {options.length > 0 && (
        <ul role="listbox" aria-label="Citar alguém" className="popup surge absolute inset-x-4 bottom-full mb-1">
          {options.map((name, i) => <li key={name}><button type="button" role="option" aria-selected={i === picked % options.length} className={`item ${i === picked % options.length ? 'bg-s2' : ''}`} onPointerDown={(e) => (e.preventDefault(), complete(name))}>{drawing ? <><img src={server!.emojis.find((x) => `${x.name}:` === name)?.url} alt="" className="size-6 object-contain" />:{name}</> : <>@{name}</>}{name === 'todos' && <span className="text-suave">chama todo mundo daqui</span>}</button></li>)}
        </ul>
      )}
      <div className="rounded-lg bg-campo [box-shadow:inset_0_0_0_1px_var(--color-linha)] transition-[box-shadow] focus-within:[box-shadow:inset_0_0_0_1px_var(--color-borda)]">
        {replyTo && (
          <p className="flex items-center gap-2 border-b border-linha pl-4 text-sm text-suave">
            <span className="min-w-0 flex-1 truncate">Respondendo a <b className="text-papel">{nameIn(server?.id, replyTo.author)}</b>: {replyTo.text || replyTo.file?.name}</span>
            <button type="button" className="btn-icon" aria-label="Não responder" onClick={clearReply}><Close className="size-4" /></button>
          </p>
        )}
        <div className="flex items-end p-1 [&_.btn-icon]:size-11">
          <input ref={input} type="file" multiple hidden onChange={(e) => {
            chatActions.sendFiles(roomId, [...(e.target.files ?? [])], replyTo?.id);
            e.target.value = '';
            clearReply();
          }} />
          <button type="button" className="btn-icon" aria-label="Mandar vídeo, imagem ou arquivo" title="Mandar arquivo" onClick={() => input.current?.click()}><span className="grid size-6 place-items-center rounded-full bg-suave text-tinta"><Plus className="size-4 [stroke-width:2.6]" /></span></button>
          <textarea
            id="message" ref={area} rows={1} spellCheck={spellcheck} lang="pt-BR" value={text} maxLength={MAX_MESSAGE_CHARS} placeholder={placeholder} aria-label="Mensagem" enterKeyHint={enterSends ? 'send' : 'enter'}
            className="block w-full min-w-0 resize-none overflow-y-auto bg-transparent px-2 py-[11px] leading-[22px] outline-none placeholder:text-fraco"
            onChange={(e) => {
              setText(e.target.value);
              setCaret(e.target.selectionStart);
              setPicked(0);
              if (settings.get().showTyping && e.target.value && Date.now() - lastTyping.current > 2500) {
                lastTyping.current = Date.now();
                socket.volatile.emit('typing', { callId: roomId });
              }
            }}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (commands.length > 0) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') return e.preventDefault(), setPicked((picked + (e.key === 'ArrowDown' ? 1 : commands.length - 1)) % commands.length);
                if (e.key === 'Tab' || e.key === 'Enter') return e.preventDefault(), command(commands[picked % commands.length]!);
              }
              if (options.length > 0) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') return e.preventDefault(), setPicked((picked + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
                if (e.key === 'Tab' || (e.key === 'Enter' && (asking || drawing))) return e.preventDefault(), complete(options[picked % options.length]!);
              }
              if (e.key === 'ArrowUp' && !text) {
                const mine = roomOf(roomId).messages.filter((m) => m.author.id === app.get().me!.id && m.text && !m.deleted).at(-1);
                if (mine) return e.preventDefault(), chat.set({ editing: mine.id });
              }
              if (e.key === 'Escape' && replyTo) return clearReply();
              if (e.key !== 'Enter' || (enterSends ? e.shiftKey : !(e.ctrlKey || e.metaKey))) return;
              e.preventDefault();
              send();
            }}
          />
          <Menu label="Emojis" up wide trigger={<Smile />}>{() => <EmojiPicker pick={insert} custom={server?.emojis} place={server?.name} />}</Menu>
          <button type="button" className="btn-icon text-papel disabled:text-fraco" aria-label="Enviar" disabled={!text.trim()} onPointerDown={(e) => e.preventDefault()} onClick={send}><Send /></button>
        </div>
      </div>
    </div>
  );
}

/** Botões de busca e mensagens fixadas, para o cabeçalho de qualquer sala. */
export function ChatTools({ roomId }: { roomId: string }) {
  const [open, setOpen] = useState<'search' | 'pins' | null>(null);
  return (
    <>
      <button type="button" className="btn-icon" aria-label="Buscar mensagens" title="Buscar mensagens" onClick={() => setOpen('search')}><Search /></button>
      <button type="button" className="btn-icon" aria-label="Mensagens fixadas" title="Mensagens fixadas" onClick={() => setOpen('pins')}><Pin /></button>
      {open && <Finder roomId={roomId} kind={open} close={() => setOpen(null)} />}
    </>
  );
}

function Finder({ roomId, kind, close }: { roomId: string; kind: 'search' | 'pins'; close: () => void }) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<ChatMessage[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (kind === 'search' && text.trim().length < 2) return setFound(null);
    let live = true;
    const timer = setTimeout(() => {
      api<{ messages: ChatMessage[] }>('GET', `/api/calls/${roomId}/${kind === 'pins' ? 'pins' : `search?q=${encodeURIComponent(text.trim())}`}`)
        .then((r) => live && (setFound(r.messages), setError('')), (e: unknown) => live && setError(errorText(e)));
    }, kind === 'pins' ? 0 : 250);
    return () => ((live = false), clearTimeout(timer));
  }, [kind, roomId, text]);
  return (
    <Dialog title={kind === 'pins' ? 'Mensagens fixadas' : 'Buscar mensagens'} onClose={close}>
      {kind === 'search' && <input className="field mb-4" autoFocus aria-label="Buscar" placeholder="Palavra ou nome do arquivo" value={text} onChange={(e) => setText(e.target.value)} />}
      {error && <p className="text-sm">{error}</p>}
      {found?.length === 0 && <Terminal>{kind === 'pins' ? 'nada fixado aqui' : 'nada encontrado'}</Terminal>}
      <ul className="max-h-[50vh] overflow-y-auto">
        {found?.map((m) => (
          <li key={m.id} className="flex gap-3 border-b border-linha py-3">
            <Avatar user={m.author} className="size-9 text-xs" />
            <div className="min-w-0"><p className="text-sm"><b>{m.author.name}</b> <span className="font-mono text-xs text-fraco">{full(m.createdAt)}</span></p><p className="line-clamp-4 [overflow-wrap:anywhere] whitespace-pre-wrap">{m.text}</p>{m.file && <DownloadLink file={m.file} className="link text-sm [&_svg]:hidden" />}</div>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
