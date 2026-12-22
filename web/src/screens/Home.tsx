import { useRef, useState, type FormEvent } from 'react';
import { normalizeCode } from '../../../shared/constants.ts';
import type { CallDetails, CallSummary, Friend, Presence, PublicUser } from '../../../shared/types.ts';
import { call } from '../call/engine.ts';
import { api, errorText } from '../lib/api.ts';
import { app, confirmAction, signedOut, toast } from '../lib/app.ts';
import { callPath, navigate } from '../lib/router.ts';
import { useStore } from '../lib/store.ts';
import { Close, More, Pencil, Phone } from '../ui/icons.tsx';
import { Logo } from '../ui/Logo.tsx';
import { ActionButton, Avatar, Menu, NameForm, Terminal } from '../ui/parts.tsx';

export function Home() {
  const active = useStore(call, (s) => (s.phase === 'in' ? s.call : null));
  const inside = useStore(call, (s) => s.peers.length);
  return (
    <div className="mx-auto flex min-h-(--tela) max-w-6xl flex-col px-5 sm:px-10">
      <header className="flex h-20 items-center justify-between"><Logo /><Account /></header>
      {active && (
        <button type="button" onClick={() => navigate(callPath(active.code))} className="mb-6 flex min-h-14 w-full items-center justify-between gap-4 rounded-md border border-papel px-4 text-left transition-colors hover:bg-s2">
          <span className="min-w-0 truncate"><b>Voltar para a chamada</b> <span className="ml-2 font-mono text-sm text-suave">{active.nickname ?? active.code}</span></span>
          <span className="shrink-0 font-mono text-sm text-suave">{people(inside)}</span>
        </button>
      )}
      <main className="grid flex-1 content-start gap-y-14 pt-4 pb-16 lg:content-stretch lg:grid-cols-[minmax(0,1.6fr)_minmax(320px,1fr)] lg:pt-12">
        <div className="lg:border-r lg:border-linha lg:pr-14">
          <CodeEntry />
          <Recents />
        </div>
        <Friends />
      </main>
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
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const whole = normalizeCode(code);
    if (whole) navigate(callPath(whole));
    else setError('Esse código não está completo. Ele é assim: GL-7K4M-Q2.');
  };
  return (
    <section>
      <form onSubmit={submit}>
        <label htmlFor="code" className="text-xl font-bold">Entrar com código</label>
        <div className="mt-4 flex flex-col gap-4 border-b-2 border-borda pb-4 transition-colors focus-within:border-papel sm:flex-row sm:items-center">
          <input
            id="code" value={code} placeholder="GL-7K4M-Q2" autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} enterKeyHint="go"
            className="w-full min-w-0 bg-transparent font-mono text-[clamp(2.4rem,11.5vw,4rem)] leading-tight font-medium tracking-[-0.03em] outline-none placeholder:text-borda"
            onChange={(e) => {
              const erasing = e.target.value.length < code.length;
              setCode(erasing ? e.target.value : formatTyping(e.target.value));
              setError('');
            }}
          />
          <button className="btn btn-main min-h-14 px-8 text-lg">Entrar</button>
        </div>
        <p role="alert" className="mt-3 text-sm empty:hidden">{error}</p>
      </form>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <ActionButton className="btn w-full sm:w-auto" run={async () => navigate(callPath((await api<CallDetails>('POST', '/api/calls', {})).code))}>Criar chamada</ActionButton>
        <span className="text-sm text-suave">Gera um código novo para mandar aos amigos.</span>
      </div>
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
    <section className="mt-14">
      <h2 className="text-xl font-bold">Chamadas recentes</h2>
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

const presenceText: Record<Presence, string> = { online: 'online', 'in-call': 'em chamada', offline: 'offline' };
const order: Record<Presence, number> = { 'in-call': 0, online: 1, offline: 2 };

export function PresenceMark({ presence }: { presence: Presence }) {
  if (presence === 'in-call') {
    return <span className="flex h-2.5 shrink-0 items-end gap-[2px]" aria-hidden="true"><i className="h-1.5 w-[2px] bg-papel" /><i className="h-2.5 w-[2px] bg-papel" /><i className="h-1 w-[2px] bg-papel" /></span>;
  }
  return <span className={`size-2 shrink-0 rounded-[2px] ${presence === 'online' ? 'bg-papel' : 'border border-fraco'}`} aria-hidden="true" />;
}

export const addFriend = async (name: string) => {
  const { user, relation } = await api<{ user: PublicUser; relation: string }>('POST', '/api/friends', { name });
  return relation === 'friends' ? `Você e ${user.name} são amigos.` : `Pedido enviado para ${user.name}.`;
};

function Friends() {
  const { friends, incoming, outgoing, blocked } = useStore(app, (s) => s.friends);
  const synced = useStore(app, (s) => s.synced);
  const sorted = [...friends].sort((a, b) => order[a.presence] - order[b.presence]);
  const nobody = !friends.some((f) => f.presence !== 'offline');
  return (
    <section className="lg:pl-14">
      <h2 className="mb-4 text-xl font-bold">Amigos</h2>
      <NameForm label="Adicionar por nome" button="Adicionar" submit={addFriend} />
      <div className="mt-6">
        {incoming.map((u) => (
          <div key={u.id} className="mb-2 rounded-md border border-coral p-3">
            <p className="flex min-w-0 items-center gap-3"><Avatar user={u} className="size-9 text-xs" /><span className="min-w-0"><b className="break-words">{u.name}</b> quer ser seu amigo</span></p>
            <div className="mt-3 flex gap-2">
              <ActionButton className="btn btn-main btn-sm flex-1" run={() => api('POST', '/api/friends', { userId: u.id })}>Aceitar</ActionButton>
              <ActionButton className="btn btn-sm flex-1" run={() => api('DELETE', `/api/friends/${u.id}`)}>Recusar</ActionButton>
            </div>
          </div>
        ))}
        {synced && nobody && <Terminal>nenhum amigo online</Terminal>}
        <ul>{sorted.map((f) => <FriendRow key={f.id} friend={f} />)}</ul>
        {outgoing.map((u) => (
          <div key={u.id} className="flex min-h-14 items-center gap-3 border-b border-linha">
            <Avatar user={u} className="size-9 text-xs" />
            <span className="min-w-0 flex-1 truncate text-suave">{u.name} <span className="block font-mono text-[13px] text-fraco">pedido enviado</span></span>
            <ActionButton run={() => api('DELETE', `/api/friends/${u.id}`)}>Cancelar</ActionButton>
          </div>
        ))}
        {blocked.length > 0 && (
          <details className="mt-6 text-sm">
            <summary className="flex min-h-11 items-center text-suave"><span className="link">Bloqueados ({blocked.length})</span></summary>
            {blocked.map((u) => (
              <div key={u.id} className="flex min-h-12 items-center justify-between gap-3">
                <span className="truncate">{u.name}</span>
                <ActionButton run={() => api('DELETE', `/api/blocks/${u.id}`)}>Desbloquear</ActionButton>
              </div>
            ))}
          </details>
        )}
      </div>
    </section>
  );
}

function FriendRow({ friend }: { friend: Friend }) {
  const ring = async () => navigate(callPath((await api<CallDetails>('POST', '/api/calls', { inviteUserId: friend.id })).code));
  return (
    <li className="flex min-h-16 items-center gap-3 border-b border-linha">
      <Avatar user={friend} />
      <span className={`min-w-0 flex-1 ${friend.presence === 'offline' ? 'text-suave' : ''}`}>
        <span className="block truncate font-semibold">{friend.name}</span>
        <span className="flex items-center gap-2.5 pl-0.5 font-mono text-[13px] text-suave"><PresenceMark presence={friend.presence} />{presenceText[friend.presence]}</span>
      </span>
      <ActionButton aria-label={`Ligar para ${friend.name}`} run={ring}><Phone className="size-4" />Ligar</ActionButton>
      <Menu label={`Mais opções de ${friend.name}`} trigger={<More />} triggerClass="btn-icon -mr-3">
        {(close) => (
          <>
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

async function squareImage(file: File): Promise<Blob> {
  const image = await createImageBitmap(file).catch(() => null);
  if (!image) throw new Error('O navegador não abriu essa imagem. Tente JPG ou PNG.');
  const side = Math.min(image.width, image.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  canvas.getContext('2d')!.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 256, 256);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.88));
  if (!blob) throw new Error('Não consegui preparar essa imagem.');
  return blob;
}

function Account() {
  const me = useStore(app, (s) => s.me);
  const input = useRef<HTMLInputElement>(null);
  if (!me) return null;
  const upload = async (file: File | undefined) => {
    if (!file) return;
    try {
      app.set({ me: (await api<{ user: PublicUser }>('PUT', '/api/me/avatar', await squareImage(file))).user });
    } catch (error) {
      toast(errorText(error));
    }
  };
  return (
    <>
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => (void upload(e.target.files?.[0]), (e.target.value = ''))} />
      <Menu label="Sua conta" triggerClass="flex min-h-11 items-center gap-3 rounded-md" trigger={<><span className="max-w-40 truncate font-semibold">{me.name}</span><Avatar user={me} /></>}>
        {(close) => (
          <>
            <button type="button" className="item" onClick={() => (close(), input.current?.click())}>{me.avatar ? 'Trocar foto' : 'Colocar foto'}</button>
            {me.avatar && <button type="button" className="item" onClick={async () => (close(), app.set({ me: (await api<{ user: PublicUser }>('DELETE', '/api/me/avatar')).user }))}>Tirar foto</button>}
            <button type="button" className="item" onClick={async () => {
              close();
              try {
                await api('POST', '/api/auth/logout');
                signedOut();
                navigate('/', true);
              } catch (error) {
                toast(errorText(error));
              }
            }}>Sair da conta</button>
          </>
        )}
      </Menu>
    </>
  );
}
