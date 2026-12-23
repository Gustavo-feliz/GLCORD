import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { MusicFound, MusicState, Track } from '../../../shared/types.ts';
import { call } from '../call/engine.ts';
import { dj, isMusicFile, MUSIC, music, musicVolume } from '../call/music.ts';
import { errorText } from '../lib/api.ts';
import { app, openPanel, toast } from '../lib/app.ts';
import { device } from '../lib/settings.ts';
import { useStore } from '../lib/store.ts';
import { Close, Music as Note, Next, Pause, Play, Plus, Repeat, Shuffle, Sound, Stop } from '../ui/icons.tsx';
import { ActionButton, Dialog, Terminal } from '../ui/parts.tsx';
import { Volume } from './PersonDialog.tsx';

const clock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  const [h, m] = [Math.floor(s / 3600), Math.floor(s / 60) % 60];
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`;
};
const useMusic = () => useStore(music, (s) => s.state);

function Cover({ track, className }: { track: Pick<Track, 'thumb'>; className: string }) {
  return track.thumb
    ? <img src={track.thumb} alt="" className={`shrink-0 rounded-sm bg-black object-cover ${className}`} />
    : <span className={`grid shrink-0 place-items-center rounded-sm bg-coral text-sobre ${className}`}><Note /></span>;
}

function PlayButton({ state, className }: { state: MusicState; className: string }) {
  return <button type="button" className={className} aria-label={state.playing ? 'Pausar música' : 'Tocar música'} title={state.playing ? 'Pausar para todos' : 'Tocar para todos'} onClick={dj.toggle}>{state.playing ? <Pause className="size-[18px]" /> : <Play className="size-[18px]" />}</button>;
}
const NextButton = ({ className }: { className: string }) => <button type="button" className={className} aria-label="Pular música" title="Pular para todos" onClick={() => dj.act({ do: 'next' })}><Next className="size-[18px]" /></button>;

/** Aviso no alto da chamada. Um botão pequeno no quadro passava despercebido. */
export function MusicAlert({ className }: { className: string }) {
  const { state, off, blocked, stuck, time } = useStore(music, (s) => s);
  const track = state?.queue[0];
  if (!track || off || !(blocked || stuck)) return null;
  const again = stuck === 'again' && track.kind === 'youtube';
  return (
    <p className={`${className} flex-wrap`}>
      <span className="min-w-52 flex-1">{again ? 'O YouTube não abre neste navegador. Desligue o bloqueador de anúncios para este site e tente de novo, ou ouça direto no YouTube.' : `${track.by.name} colocou ${track.title}, mas a música não começou para você. Se aparecer um anúncio no vídeo, espere ele acabar.`}</span>
      <span className="flex gap-2">
        {again && <a className="btn btn-sm" target="_blank" rel="noreferrer" href={`https://youtu.be/${track.videoId}?t=${Math.floor(time)}`}>Abrir no YouTube</a>}
        <button type="button" className="btn btn-main btn-sm" onClick={dj.unblock}><Sound className="size-4" />{again ? 'Tentar de novo' : 'Ouvir a música'}</button>
      </span>
    </p>
  );
}

/** O navegador barrou o som, ou a própria pessoa desligou. */
function Silent() {
  const { off, blocked, stuck } = useStore(music, (s) => s);
  if (off) return <button type="button" className="btn btn-sm" onClick={() => dj.setOff(false)}><Sound className="size-4" />Voltar a ouvir</button>;
  if (blocked || stuck) return <button type="button" className="btn btn-main btn-sm" onClick={dj.unblock}><Sound className="size-4" />Ativar música</button>;
  return null;
}

/** O bot ocupa um quadro na chamada, como uma pessoa. */
export function MusicTile({ small = false }: { small?: boolean }) {
  const state = useMusic();
  const { place, off, time, duration } = useStore(music, (s) => s);
  if (!state) return null;
  const track = state.queue[0]!;
  const round = 'grid size-11 shrink-0 place-items-center rounded-full transition-colors hover:bg-s2 md:size-9';
  if (small) {
    return (
      <div data-musica className="relative flex size-full flex-col items-center justify-center gap-1 overflow-hidden rounded-lg bg-lado p-2">
        <button type="button" className="flex min-h-11 w-full items-center gap-2 text-left" aria-label="Abrir música" onClick={() => openPanel({ name: 'music' })}><Cover track={track} className="size-9" /><span className="line-clamp-2 min-w-0 text-xs font-semibold">{track.title}</span></button>
        <span className="flex max-sm:hidden"><PlayButton state={state} className={round} /><NextButton className={round} /></span>
      </div>
    );
  }
  const video = track.kind === 'youtube' && !off;
  return (
    <div data-musica className="flex size-full flex-col overflow-hidden rounded-lg bg-lado">
      <div data-musica-lugar={video ? 'stage' : undefined} className="relative grid min-h-0 flex-1 place-items-center bg-black/35">
        {(!video || place !== 'stage') && <Cover track={track} className={track.thumb ? 'absolute inset-0 size-full! rounded-none opacity-70' : 'size-20! rounded-full! [&_svg]:size-9'} />}
        {!video && <span className="relative"><Silent /></span>}
      </div>
      <div aria-hidden="true" className="h-1 shrink-0 bg-s2"><div className="h-full origin-left bg-coral" style={{ width: `${duration ? Math.min(100, (time / duration) * 100) : 0}%` }} /></div>
      <div className="flex shrink-0 items-center gap-1 p-1.5 pl-3">
        <button type="button" className="min-h-9 min-w-0 flex-1 text-left" aria-label="Abrir música" onClick={() => openPanel({ name: 'music' })}>
          <span className="block truncate text-sm leading-4.5 font-semibold">{track.title}</span>
          <span className="block truncate text-xs text-suave">Pedido por {track.by.name}{state.queue.length > 1 && `, mais ${state.queue.length - 1} na fila`}</span>
        </button>
        {video && <Silent />}
        <PlayButton state={state} className={round} /><NextButton className={round} />
      </div>
    </div>
  );
}

/** Na lateral: controles sempre à mão e o player, quando ele não cabe na chamada. */
export function MusicDock() {
  const state = useMusic();
  const { place, off } = useStore(music, (s) => s);
  if (!state) return null;
  const track = state.queue[0]!;
  const small = 'grid size-11 shrink-0 place-items-center rounded-md text-suave transition-colors hover:bg-s2 hover:text-papel md:size-8';
  const slot = track.kind === 'youtube' && !off && place === 'dock';
  return (
    <div className="border-b border-linha p-2">
      {slot && <div data-musica-lugar="dock" className="mb-2 h-50 w-full min-w-50 rounded-md bg-black" />}
      <div className="flex items-center gap-0.5">
        <button type="button" className="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-md px-1 text-left hover:bg-s2" aria-label="Fila de músicas" onClick={() => openPanel({ name: 'music' })}>
          <Note className="size-4 text-coral" /><span className="min-w-0 flex-1 truncate text-sm font-medium">{track.title}</span>
        </button>
        <PlayButton state={state} className={small} /><NextButton className={small} />
      </div>
      <div className="empty:hidden [&>*]:mt-2 [&>*]:w-full"><Silent /></div>
    </div>
  );
}

function Progress({ state }: { state: MusicState }) {
  const { time, duration } = useStore(music, (s) => s);
  const [drag, setDrag] = useState<number | null>(null);
  const at = drag ?? time;
  if (!duration) return <p className="font-mono text-xs text-suave">{clock(time)}</p>;
  const drop = () => {
    if (drag !== null) dj.act({ do: 'seek', to: drag });
    setTimeout(() => setDrag(null), 400);
  };
  return (
    <div>
      <input type="range" aria-label="Ponto da música" min={0} max={Math.floor(duration)} step={1} value={Math.floor(at)} disabled={!state} style={{ '--cheio': `${(at / duration) * 100}%` } as React.CSSProperties}
        onChange={(e) => setDrag(Number(e.target.value))} onPointerUp={drop} onKeyUp={drop} />
      <p className="-mt-2 flex justify-between font-mono text-xs text-suave"><span>{clock(at)}</span><span>{clock(duration)}</span></p>
    </div>
  );
}

function Adder() {
  const byName = useStore(app, (s) => s.config.musicSearch);
  const [text, setText] = useState('');
  const [found, setFound] = useState<MusicFound[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const attempt = async (task: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim() || busy) return;
    void attempt(async () => {
      const results = await dj.add(text.trim());
      setFound(results);
      if (!results) setText('');
    });
  };
  return (
    <>
      <form onSubmit={submit} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
        <label htmlFor="musica" className="col-span-2 text-sm text-suave">{byName ? 'Nome da música ou link do YouTube' : 'Link do YouTube'}</label>
        <input id="musica" className="field" autoComplete="off" spellCheck={false} enterKeyHint="go" value={text} placeholder={byName ? 'Artista e música' : 'https://youtu.be/…'} onChange={(e) => (setText(e.target.value), setError(''), setFound(null))} />
        <button className="btn btn-main" disabled={busy || !text.trim()} aria-busy={busy}>{byName ? 'Procurar' : 'Tocar'}</button>
      </form>
      <input ref={input} type="file" multiple hidden accept="audio/*,.mp3,.m4a,.ogg,.opus,.wav,.flac" aria-label="Arquivo de música" onChange={(e) => {
        const files = [...(e.target.files ?? [])];
        e.target.value = '';
        const songs = files.filter(isMusicFile);
        if (songs.length < files.length) setError('Só entram arquivos de música: MP3, M4A, OGG, WAV e FLAC.');
        if (songs.length) void attempt(async () => {
          for (const song of songs) await dj.addUpload(song);
        });
      }} />
      <button type="button" className="btn mt-2 w-full" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Um instante' : <><Plus className="size-4" />Mandar arquivo de música</>}</button>
      <p role="alert" className="mt-2 text-sm empty:hidden">{error}</p>
      {found && (
        <ul aria-label="Resultados" className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-1">
          {found.map((f) => (
            <li key={f.videoId}><button type="button" className="flex min-h-14 w-full items-center gap-3 rounded-md p-1.5 text-left transition-colors hover:bg-s2" onClick={() => void attempt(async () => {
              await dj.addFound(f);
              setFound(null);
              setText('');
            })}><Cover track={f} className="h-10 w-16" /><span className="min-w-0 flex-1"><span className="line-clamp-2 text-sm font-semibold">{f.title}</span><span className="block truncate text-xs text-suave">{f.author}</span></span></button></li>
          ))}
        </ul>
      )}
    </>
  );
}

export function MusicPanel() {
  const state = useMusic();
  const off = useStore(music, (s) => s.off);
  const volumes = useStore(call, (s) => s.volumes);
  const speaker = useStore(device, (s) => s.speakerId);
  const active = useStore(call, (s) => s.phase === 'in');
  useEffect(() => {
    if (!active) openPanel(null);
  }, [active]);
  if (!active) return null;
  const tool = 'btn-icon size-11!';
  const [track, ...next] = state?.queue ?? [];
  return (
    <Dialog title="Música" onClose={() => openPanel(null)}>
      {state && track ? (
        <div className="cartao mb-5 p-3">
          <div className="flex items-center gap-3"><Cover track={track} className={track.thumb ? 'h-12 w-20' : 'size-12'} /><div className="min-w-0"><p className="line-clamp-2 font-semibold">{track.title}</p><p className="truncate text-sm text-suave">{track.author ? `${track.author}, pedido` : 'Pedido'} por {track.by.name}</p></div></div>
          <Progress state={state} />
          <div className="flex items-center justify-center gap-1">
            <button type="button" className={tool} aria-label="Embaralhar a fila" title="Embaralhar a fila" disabled={next.length < 2} onClick={() => dj.act({ do: 'shuffle' })}><Shuffle /></button>
            <button type="button" className={tool} aria-label="Parar e limpar a fila" title="Parar e limpar a fila" onClick={() => dj.act({ do: 'stop' })}><Stop /></button>
            <PlayButton state={state} className="grid size-12 place-items-center rounded-full bg-papel text-tinta transition-colors hover:bg-suave" />
            <NextButton className={tool} />
            <button type="button" className={`${tool} relative ${state.loop !== 'off' ? 'text-coral!' : ''}`} aria-label={{ off: 'Repetir: desligado', all: 'Repetir: a fila', one: 'Repetir: esta música' }[state.loop]} title={{ off: 'Repetir a fila', all: 'Repetir só esta música', one: 'Parar de repetir' }[state.loop]} onClick={() => dj.act({ do: 'loop', mode: ({ off: 'all', all: 'one', one: 'off' } as const)[state.loop] })}><Repeat />{state.loop === 'one' && <span className="absolute right-1 bottom-1 text-[10px] font-bold">1</span>}</button>
          </div>
          <div className="mt-2 border-t border-linha pt-3">
            {off ? <button type="button" className="btn w-full" onClick={() => dj.setOff(false)}>Voltar a ouvir</button> : <>
              {track.kind === 'youtube' && speaker && <p className="mb-3 text-sm text-suave">A música do YouTube sai na caixa padrão do computador, não na que você escolheu em Voz e vídeo. Para ouvir no mesmo fone, deixe ele como padrão no sistema.</p>}
              <Volume id={MUSIC} label="Volume, só para você" value={musicVolume(volumes)} />
              <button type="button" className="link text-sm" onClick={() => dj.setOff(true)}>Parar só para mim</button>
            </>}
          </div>
        </div>
      ) : <Terminal>nada tocando</Terminal>}
      <Adder />
      {next.length > 0 && (
        <>
          <h3 className="mt-5 mb-1 text-sm font-semibold text-fraco">A seguir, {next.length}</h3>
          <ol className="-mx-2">
            {next.map((t) => (
              <li key={t.id} className="group flex items-center gap-1 rounded-md pr-1 hover:bg-s1">
                <button type="button" className="flex min-h-13 min-w-0 flex-1 items-center gap-3 px-2 text-left" title="Tocar esta agora" onClick={() => dj.act({ do: 'jump', id: t.id })}><Cover track={t} className={t.thumb ? 'h-9 w-15' : 'size-9'} /><span className="min-w-0"><span className="block truncate text-sm font-medium">{t.title}</span><span className="block truncate text-xs text-suave">{t.by.name}</span></span></button>
                <button type="button" className="btn-icon" aria-label={`Tirar ${t.title} da fila`} onClick={() => dj.act({ do: 'remove', id: t.id })}><Close className="size-4" /></button>
              </li>
            ))}
          </ol>
        </>
      )}
    </Dialog>
  );
}

/** Botão nas músicas do chat. */
export function PlayForAll({ fileId }: { fileId: string }) {
  const active = useStore(call, (s) => s.phase === 'in');
  if (!active) return null;
  return <ActionButton className="btn btn-sm" run={async () => (await dj.addFile(fileId), toast('Foi para a fila da chamada.'))}><Note className="size-4" />Tocar na chamada</ActionButton>;
}
