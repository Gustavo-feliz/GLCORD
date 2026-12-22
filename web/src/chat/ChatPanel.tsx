import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MAX_MESSAGE_CHARS, REACTIONS } from '../../../shared/constants.ts';
import type { ChatFile, ChatMessage } from '../../../shared/types.ts';
import { errorText } from '../lib/api.ts';
import { app, confirmAction, toast } from '../lib/app.ts';
import { useStore } from '../lib/store.ts';
import { Clip, Close, Download, FileIcon, More, Reply, Send, Trash } from '../ui/icons.tsx';
import { Avatar, Dialog, Menu, Terminal } from '../ui/parts.tsx';
import { cancel, chat, chatActions, sizeText, type Outgoing } from './store.ts';

const clock = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const dayName = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long' });
const attempt = (task: Promise<unknown>) => void task.catch((e: unknown) => toast(errorText(e)));

export function ChatPanel() {
  const { messages, more, loading, error, outgoing } = useStore(chat, (s) => s);
  const me = useStore(app, (s) => s.me)!;
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [zoom, setZoom] = useState<ChatFile | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const height = useRef(0);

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
  const sentCount = outgoing.length;
  useEffect(() => {
    if (sentCount === 0) return;
    atBottom.current = true;
    list.current!.scrollTop = list.current!.scrollHeight;
  }, [sentCount]);

  const onScroll = () => {
    const el = list.current!;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    if (el.scrollTop < 120 && more && !loading && !error) chatActions.loadOlder();
  };
  return (
    <aside aria-label="Chat da chamada" className="flex min-h-0 w-full flex-col bg-tinta max-lg:absolute max-lg:inset-0 max-lg:z-20 lg:w-[380px] lg:border-l lg:border-linha">
      <header className="flex h-12 shrink-0 items-center justify-between pr-2 pl-4">
        <h2 className="font-bold">Chat</h2>
        <button type="button" className="btn-icon" aria-label="Fechar chat" onClick={() => chatActions.setOpen(false)}><Close /></button>
      </header>
      <div ref={list} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain [overflow-anchor:none]">
        <div ref={content} className="flex min-h-full flex-col justify-end px-4 pb-2">
          {loading && <p className="py-2 text-center font-mono text-[13px] text-fraco">carregando</p>}
          {error && <p className="flex items-center justify-between gap-3 py-2 text-sm">{error}<button type="button" className="btn btn-sm" onClick={messages.length ? chatActions.loadOlder : chatActions.reload}>Tentar de novo</button></p>}
          {messages.length + outgoing.length === 0 && !loading && !error && <Terminal>nenhuma mensagem ainda</Terminal>}
          {messages.map((m, i) => {
            const before = messages[i - 1];
            const newDay = new Date(m.createdAt).toDateString() !== (before && new Date(before.createdAt).toDateString());
            const joined = !newDay && before?.author.id === m.author.id && m.createdAt - before.createdAt < 5 * 60_000 && !m.replyTo;
            return (
              <div key={m.id}>
                {newDay && <p className="pt-5 pb-1 font-mono text-[13px] text-fraco">{new Date(m.createdAt).toDateString() === new Date().toDateString() ? 'hoje' : dayName.format(m.createdAt)}</p>}
                <Message message={m} joined={joined} myId={me.id} low={i > 2} reply={() => setReplyTo(m)} zoom={setZoom} />
              </div>
            );
          })}
          {outgoing.map((o) => <Pending key={o.clientId} item={o} />)}
        </div>
      </div>
      <Composer replyTo={replyTo} clearReply={() => setReplyTo(null)} />
      {zoom && (
        <Dialog title={zoom.name} wide onClose={() => setZoom(null)}>
          <img src={`/api/files/${zoom.id}`} alt={zoom.name} className="mx-auto max-h-[70vh] rounded-md object-contain" />
          <DownloadLink file={zoom} className="btn mt-4" />
        </Dialog>
      )}
    </aside>
  );
}

const DownloadLink = ({ file, className = 'btn btn-sm' }: { file: ChatFile; className?: string }) =>
  <a className={className} href={`/api/files/${file.id}?baixar`} download={file.name}><Download className="size-4" />Baixar</a>;

/** Links viram links; o resto é sempre texto puro (o React escapa). */
function Text({ text }: { text: string }) {
  return (
    <p className="break-words whitespace-pre-wrap">
      {text.split(/(https?:\/\/[^\s<>"]+)/g).map((part, i) => {
        if (i % 2 === 0) return part;
        const url = part.replace(/[.,;:!?)\]}'*]+$/, '');
        return <span key={i}><a className="link [overflow-wrap:anywhere]" href={url} target="_blank" rel="noopener noreferrer nofollow">{url}</a>{part.slice(url.length)}</span>;
      })}
    </p>
  );
}

function Message({ message: m, joined, myId, low, reply, zoom }: {
  message: ChatMessage; joined: boolean; myId: string; low: boolean; reply: () => void; zoom: (file: ChatFile) => void;
}) {
  return (
    <article id={`m${m.id}`} className={`group relative grid grid-cols-[32px_minmax(0,1fr)] gap-x-3 pr-7 ${joined ? 'pt-1' : 'pt-4'}`}>
      {joined ? <span /> : <Avatar user={m.author} className="size-8 text-xs" />}
      <div className="min-w-0">
        {!joined && <p className="mb-0.5 flex items-baseline gap-2"><b className="truncate text-sm">{m.author.name}</b><time className="font-mono text-xs text-fraco">{clock.format(m.createdAt)}</time></p>}
        {m.deleted ? <p className="font-mono text-[13px] text-fraco">mensagem apagada</p> : (
          <>
            {m.replyTo && (
              <button type="button" className="mb-1 block w-full truncate border-l-2 border-borda pl-2 text-left text-sm text-suave hover:text-papel" onClick={() => document.getElementById(`m${m.replyTo!.id}`)?.scrollIntoView({ block: 'center' })}>
                <b>{m.replyTo.author}</b> {m.replyTo.excerpt}
              </button>
            )}
            {m.text && <Text text={m.text} />}
            {m.file && <Attachment file={m.file} zoom={zoom} />}
            {m.reactions.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {m.reactions.map((r) => (
                  <button key={r.emoji} type="button" aria-pressed={r.users.includes(myId)} aria-label={`${r.emoji}, ${r.users.length}`} onClick={() => attempt(chatActions.react(m, r.emoji))}
                    className={`flex min-h-8 items-center gap-1.5 rounded-sm border px-2 text-sm transition-colors ${r.users.includes(myId) ? 'border-papel' : 'border-linha hover:border-borda'}`}>
                    {r.emoji}<span className="font-mono text-xs">{r.users.length}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      {!m.deleted && (
        <div className={`absolute right-[-12px] transition-opacity focus-within:opacity-100 group-hover:opacity-100 has-[[aria-expanded=true]]:z-10 has-[[aria-expanded=true]]:opacity-100 pointer-fine:opacity-0 ${joined ? '-top-1.5' : 'top-1.5'}`}>
          <Menu label={`Opções da mensagem de ${m.author.name}`} trigger={<More className="size-[18px]" />} triggerClass="btn-icon size-11 pointer-fine:size-9" up={low}>
            {(close) => (
              <>
                <div className="flex justify-between border-b border-linha pb-1.5">
                  {REACTIONS.map((emoji) => <button key={emoji} type="button" aria-label={`Reagir com ${emoji}`} className="grid h-11 flex-1 place-items-center rounded-sm text-xl transition-colors hover:bg-s2" onClick={() => (close(), attempt(chatActions.react(m, emoji)))}>{emoji}</button>)}
                </div>
                <button type="button" className="item mt-1.5" onClick={() => (close(), reply(), document.getElementById('message')?.focus())}><Reply className="size-4" />Responder</button>
                {m.author.id === myId && (
                  <button type="button" className="item" onClick={async () => {
                    close();
                    if (await confirmAction(m.file ? 'A mensagem e o arquivo somem para todo mundo.' : 'A mensagem some para todo mundo.', 'Apagar')) attempt(chatActions.remove(m));
                  }}><Trash className="size-4" />Apagar</button>
                )}
              </>
            )}
          </Menu>
        </div>
      )}
    </article>
  );
}

function Attachment({ file, zoom }: { file: ChatFile; zoom: (file: ChatFile) => void }) {
  const [unplayable, setUnplayable] = useState(false);
  const src = `/api/files/${file.id}`;
  if (file.kind === 'image' && !unplayable) {
    return (
      <button type="button" className="mt-1 block max-w-full overflow-hidden rounded-md border border-linha" aria-label={`Ampliar ${file.name}`} onClick={() => zoom(file)}>
        <img src={src} alt={file.name} loading="lazy" className="max-h-80 min-h-16 max-w-full object-contain" onError={() => setUnplayable(true)} />
      </button>
    );
  }
  if (file.kind === 'video' && !unplayable) {
    return (
      <figure className="mt-1">
        <video
          src={src} controls playsInline preload="metadata" className="aspect-video w-full rounded-md border border-linha bg-s1"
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
    <div className="mt-1 rounded-md border border-linha bg-s1 p-3">
      <div className="flex items-center gap-3">
        <FileIcon className="size-6 text-suave" />
        <p className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{file.name}</span><span className="font-mono text-xs text-suave">{sizeText(file.size)}</span></p>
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
    <div className="grid grid-cols-[32px_minmax(0,1fr)] gap-x-3 pt-3 pr-7">
      <span />
      {o.file ? (
        <div className="rounded-md border border-borda p-3">
          <div className="flex items-center gap-2">
            <p className="min-w-0 flex-1 truncate text-sm font-semibold">{o.file.name}</p>
            <button type="button" className="btn-icon -my-2 -mr-2" aria-label={`Cancelar envio de ${o.file.name}`} onClick={() => cancel(o.clientId)}><Close className="size-4" /></button>
          </div>
          <div role="progressbar" aria-label="Envio" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="my-2 h-1 bg-s2"><div className="h-full bg-papel" style={{ width: `${percent}%` }} /></div>
          <p className="font-mono text-xs text-suave">{percent}% de {sizeText(o.file.size)}</p>
        </div>
      ) : <div className="text-suave"><Text text={o.text} /></div>}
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

function Composer({ replyTo, clearReply }: { replyTo: ChatMessage | null; clearReply: () => void }) {
  const [text, setText] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const el = area.current!;
    el.style.height = '0';
    el.style.height = `${Math.min(140, el.scrollHeight + 2)}px`;
  }, [text]);
  const send = () => {
    if (!text.trim()) return;
    chatActions.sendText(text.trim(), replyTo?.id);
    setText('');
    clearReply();
    area.current?.focus();
  };
  return (
    <div className="shrink-0 border-t border-linha p-2">
      {replyTo && (
        <p className="flex items-center gap-2 pl-2 text-sm text-suave">
          <span className="min-w-0 flex-1 truncate">Respondendo a <b className="text-papel">{replyTo.author.name}</b>: {replyTo.text || replyTo.file?.name}</span>
          <button type="button" className="btn-icon" aria-label="Não responder" onClick={clearReply}><Close className="size-4" /></button>
        </p>
      )}
      <div className="flex items-end gap-1">
        <input ref={input} type="file" multiple hidden onChange={(e) => {
          chatActions.sendFiles([...(e.target.files ?? [])], replyTo?.id);
          e.target.value = '';
          clearReply();
        }} />
        <button type="button" className="btn-icon" aria-label="Mandar vídeo, imagem ou arquivo" title="Mandar arquivo" onClick={() => input.current?.click()}><Clip /></button>
        <textarea
          id="message" ref={area} rows={1} value={text} maxLength={MAX_MESSAGE_CHARS} placeholder="Mensagem" aria-label="Mensagem" enterKeyHint="send"
          className="field resize-none overflow-y-auto py-2.5 leading-snug" onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            send();
          }}
        />
        <button type="button" className="btn-icon text-papel disabled:text-fraco" aria-label="Enviar" disabled={!text.trim()} onPointerDown={(e) => e.preventDefault()} onClick={send}><Send /></button>
      </div>
    </div>
  );
}
