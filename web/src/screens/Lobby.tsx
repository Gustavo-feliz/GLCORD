import { useEffect, useRef, useState } from 'react';
import type { CallDetails, PeerInfo } from '../../../shared/types.ts';
import { call, engine } from '../call/engine.ts';
import { devices, media, onLevel } from '../call/media.ts';
import { api, errorText } from '../lib/api.ts';
import { app, confirmAction, socket, toast } from '../lib/app.ts';
import { callLink, callPath, navigate } from '../lib/router.ts';
import { settings } from '../lib/settings.ts';
import { audioContext } from '../lib/sound.ts';
import { useStore } from '../lib/store.ts';
import { useCode } from '../lib/streamer.ts';
import { DevicePicker } from '../ui/DevicePicker.tsx';
import { Back, Cam, CamOff, Mic, MicOff } from '../ui/icons.tsx';
import { InvitePanel } from '../ui/InvitePanel.tsx';
import { ActionButton, Avatar, CopyButton, Terminal } from '../ui/parts.tsx';
import { LiveVideo } from '../ui/video.tsx';

/** Entrada da chamada: ver quem está lá, testar câmera e microfone, convidar. */
export function Lobby({ code }: { code: string }) {
  const [details, setDetails] = useState<CallDetails | null>(null);
  const [peers, setPeers] = useState<PeerInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const shown = useCode(details?.code ?? code);
  const [attempt, setAttempt] = useState(0);
  const connected = useStore(app, (s) => s.connected);
  const joining = useStore(call, (s) => s.phase === 'joining');
  const elsewhere = useStore(call, (s) => s.phase === 'in');

  useEffect(() => {
    let live = true;
    setError(null);
    api<CallDetails>('POST', '/api/calls/enter', { code }).then((d) => live && setDetails(d), (e: unknown) => live && setError(errorText(e)));
    return () => void (live = false);
  }, [code, attempt]);

  useEffect(() => {
    devices.prepare();
    // Saiu da entrada sem entrar na chamada: desliga câmera e microfone.
    return () => {
      if (call.get().phase === 'idle') devices.stopAll();
    };
  }, []);

  const callId = details?.id;
  useEffect(() => {
    if (!callId || !connected) return;
    socket.emit('call:subscribe', { callId }, (reply) => reply.ok && setPeers(reply.peers));
    const roster = (r: { callId: string; peers: PeerInfo[] }) => r.callId === callId && setPeers(r.peers);
    const newCode = (r: { callId: string; code: string }) => {
      if (r.callId !== callId) return;
      setDetails((d) => d && { ...d, code: r.code });
      navigate(callPath(r.code), true);
    };
    const out = (r: { callId: string; reason: string }) => {
      if (r.callId !== callId || call.get().call?.id === callId || r.reason === 'replaced') return;
      toast(r.reason === 'removed' ? 'Você foi removido desta chamada.' : 'A chamada foi apagada por quem criou.');
      navigate('/');
    };
    socket.on('call:roster', roster).on('call:code', newCode).on('call:out', out);
    return () => {
      socket.off('call:roster', roster).off('call:code', newCode).off('call:out', out);
      if (call.get().call?.id !== callId) socket.emit('call:unsubscribe', { callId });
    };
  }, [callId, connected]);

  if (error) {
    return (
      <Shell>
        <div className="max-w-lg pt-10">
          <p className="font-mono text-4xl font-medium tracking-[-0.02em] sm:text-5xl">{code}</p>
          <p className="mt-6 mb-6 text-lg">{error}</p>
          <div className="flex gap-2">
            <button type="button" className="btn" onClick={() => navigate('/')}>Voltar</button>
            <button type="button" className="btn" onClick={() => setAttempt(attempt + 1)}>Tentar de novo</button>
          </div>
        </div>
      </Shell>
    );
  }
  if (!details) return <Shell><Terminal>procurando {code}</Terminal></Shell>;

  const join = () => {
    audioContext();
    engine.join(details, (e) => e && toast(e));
  };
  return (
    <Shell>
      <div className="grid gap-x-14 gap-y-8 lg:grid-cols-[minmax(0,1.35fr)_minmax(340px,1fr)] lg:grid-rows-[auto_1fr]">
        <div className="min-w-0 max-lg:order-2 lg:row-span-2">
          <Preview />
          <div className="mt-5"><DevicePicker /></div>
        </div>
        <div className="flex min-w-0 flex-col gap-8 max-lg:order-1">
          <section>
            {details.nickname && <h1 className="mb-1 truncate text-xl font-bold">{details.nickname}</h1>}
            <p className="font-mono text-[clamp(2.5rem,11.5vw,3.5rem)] leading-tight font-medium tracking-[-0.03em] whitespace-nowrap select-all">{shown}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <CopyButton text={details.code} label="Copiar código" />
              <CopyButton text={callLink(details.code)} label="Copiar link" />
            </div>
          </section>
          <section>
            <h2 className="sr-only">Quem está na chamada</h2>
            {peers.length === 0 ? <Terminal>ninguém na chamada ainda</Terminal> : (
              <ul className="flex flex-wrap gap-x-5 gap-y-3">
                {peers.map((p) => <li key={p.peerId} className="flex max-w-full items-center gap-2.5"><Avatar user={p.user} className="size-9 text-xs" /><span className="truncate font-semibold">{p.user.name}</span></li>)}
              </ul>
            )}
            <div className="max-lg:fixed max-lg:right-0 max-lg:left-0 md:max-lg:left-82 max-lg:bottom-0 max-lg:z-20 max-lg:border-t max-lg:border-linha max-lg:bg-tinta max-lg:p-3 max-lg:pb-[max(12px,env(safe-area-inset-bottom))] lg:mt-5">
              <button type="button" className="btn btn-main min-h-14 w-full text-lg" disabled={joining || !connected} onClick={join}>
                {!connected ? 'Reconectando' : joining ? 'Entrando' : 'Entrar na chamada'}
              </button>
              {elsewhere && <p className="mt-2 text-center text-sm text-suave">Você sai da outra chamada ao entrar nesta.</p>}
            </div>
          </section>
        </div>
        <div className="flex min-w-0 flex-col gap-8 max-lg:order-3">
          <section className="border-t border-linha pt-6">
            <h2 className="mb-4 text-lg font-bold">Chamar amigos</h2>
            <InvitePanel call={details} peers={peers} />
          </section>
          <Options details={details} change={setDetails} />
        </div>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-6xl px-5 pb-32 sm:px-8 lg:pb-12">
        <header className="flex h-16 items-center md:h-10"><button type="button" className="btn-icon -ml-3 md:hidden" aria-label="Voltar para o início" onClick={() => navigate('/')}><Back /></button></header>
        {children}
      </div>
    </div>
  );
}

function Preview() {
  const s = useStore(media, (m) => m);
  const me = useStore(app, (a) => a.me)!;
  const mirror = useStore(settings, (x) => x.mirror);
  const [stream, setStream] = useState<MediaStream | null>(null);
  useEffect(() => setStream(s.cam ? new MediaStream([s.cam]) : null), [s.cam]);
  const problems = [s.micError, s.camError].filter((e) => e !== null);
  return (
    <div>
      <div className="relative aspect-video overflow-hidden rounded-lg bg-lado">
        {s.camOn && stream ? <LiveVideo stream={stream} mirrored={mirror} waiting="abrindo a câmera" /> : (
          <div className="grid size-full place-items-center">
            {s.camBusy ? <p className="font-mono text-[13px] text-suave">abrindo a câmera</p> : <Avatar user={me} className="size-16 text-xl max-sm:-translate-y-5 sm:size-24 sm:text-3xl" />}
          </div>
        )}
        <div className="absolute inset-x-3 bottom-3 flex justify-between gap-2">
          <Toggle on={s.micOn && !!s.mic} busy={s.micBusy} press={devices.toggleMic} name="Microfone" state={s.micOn && s.mic ? 'ligado' : 'desligado'} icons={[<Mic key="on" />, <MicOff key="off" />]} />
          <Toggle on={s.camOn} busy={s.camBusy} press={devices.toggleCam} name="Câmera" state={s.camOn ? 'ligada' : 'desligada'} icons={[<Cam key="on" />, <CamOff key="off" />]} />
        </div>
      </div>
      <Level active={s.micOn && !!s.mic} />
      {problems.map((p) => <p key={p} role="alert" className="mt-3 text-sm">{p} <span className="text-suave">Dá para entrar assim mesmo.</span></p>)}
    </div>
  );
}

function Toggle({ on, busy, press, name, state, icons }: { on: boolean; busy: boolean; press: () => void; name: string; state: string; icons: [React.ReactNode, React.ReactNode] }) {
  return (
    <button type="button" className={`btn ${on ? 'bg-black/60 text-white hover:bg-black/75!' : 'bg-papel text-tinta hover:bg-suave!'}`} aria-pressed={on} aria-busy={busy} aria-label={`${name} ${state}`} onClick={press}>
      {icons[on ? 0 : 1]}<span className="text-sm">{name}<span className="max-sm:hidden"> {state}</span></span>
    </button>
  );
}

/** Nível do microfone, para a pessoa ver que o som está chegando antes de entrar. */
function Level({ active }: { active: boolean }) {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => onLevel((level) => {
    if (bar.current) bar.current.style.transform = `scaleX(${Math.min(1, level * 6)})`;
  }), []);
  return (
    <div className="mt-4 flex items-center gap-3">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-s2"><div ref={bar} className={`h-full origin-left bg-verde transition-transform duration-75 ${active ? '' : 'invisible'}`} style={{ transform: 'scaleX(0)' }} /></div>
      <span className="font-mono text-[13px] text-suave">{active ? 'fale para testar' : 'sem som'}</span>
    </div>
  );
}

function Options({ details, change }: { details: CallDetails; change: (d: CallDetails) => void }) {
  const me = useStore(app, (s) => s.me)!;
  const base = `/api/calls/${details.id}`;
  const others = details.members.filter((m) => m.id !== me.id);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open) api<CallDetails>('GET', base).then(change, (e: unknown) => toast(errorText(e)));
    // Só ao abrir: a lista de quem já entrou pode ter mudado.
  }, [open, base]);
  return (
    <details className="border-t border-linha pt-3" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="flex min-h-11 items-center text-suave"><span className="link">Opções da chamada</span></summary>
      <div className="grid gap-6 pt-3">
        <form onSubmit={async (e) => {
          e.preventDefault();
          try {
            const { nickname } = await api<{ nickname: string | null }>('PATCH', base, { nickname: new FormData(e.currentTarget).get('nick') });
            change({ ...details, nickname });
            toast(nickname ? 'Apelido salvo.' : 'Apelido removido.');
          } catch (error) {
            toast(errorText(error));
          }
        }}>
          <label htmlFor="nick" className="mb-2 block text-sm text-suave">Apelido, só para você</label>
          <div className="flex gap-2"><input id="nick" name="nick" className="field" maxLength={40} defaultValue={details.nickname ?? ''} placeholder="Jogatina" /><button className="btn">Salvar</button></div>
        </form>
        {details.isOwner && others.length > 0 && (
          <div>
            <p className="mb-1 text-sm text-suave">Quem já entrou aqui</p>
            <ul>{others.map((m) => (
              <li key={m.id} className="flex min-h-12 items-center justify-between gap-3">
                <span className="truncate">{m.name}</span>
                <ActionButton aria-label={`Remover ${m.name}`} run={async () => {
                  if (!(await confirmAction(`${m.name} sai da chamada e perde o acesso ao chat. O código deixa de funcionar para essa pessoa.`, 'Remover'))) return;
                  await api('DELETE', `${base}/members/${m.id}`);
                  change({ ...details, members: details.members.filter((x) => x.id !== m.id) });
                }}>Remover</ActionButton>
              </li>
            ))}</ul>
          </div>
        )}
        {details.isOwner && (
          <div className="flex flex-wrap gap-2">
            <ActionButton run={async () => {
              if (await confirmAction('O código atual para de funcionar para quem ainda não entrou. O chat continua o mesmo.', 'Gerar código novo')) await api('POST', `${base}/code`);
            }}>Gerar código novo</ActionButton>
            <ActionButton run={async () => {
              if (await confirmAction('A chamada some para todo mundo, com o chat e os arquivos. Não tem volta.', 'Apagar chamada')) await api('DELETE', base);
            }}>Apagar chamada</ActionButton>
          </div>
        )}
      </div>
    </details>
  );
}
