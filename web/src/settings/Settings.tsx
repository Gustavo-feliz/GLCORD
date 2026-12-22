import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Me, SessionInfo } from '../../../shared/types.ts';
import { call, canChooseSpeaker } from '../call/engine.ts';
import { devices, media, onLevel } from '../call/media.ts';
import { api, errorText } from '../lib/api.ts';
import { app, confirmAction, signedOut, toast } from '../lib/app.ts';
import { pauseKeys } from '../lib/keys.ts';
import { navigate } from '../lib/router.ts';
import { ACTIONS, comboOf, comboText, device, resetKeys, setDevice, setSettings, settings, THEMES, type Action, type Settings as Prefs } from '../lib/settings.ts';
import { audioContext, ring } from '../lib/sound.ts';
import { useStore } from '../lib/store.ts';
import { DevicePicker } from '../ui/DevicePicker.tsx';
import { Bell, Brush, Eye, Keyboard, Mic, Shield, User } from '../ui/icons.tsx';
import { ActionButton, Avatar, Choice, ImageField, Range, SaveField, Swatches, Switch, Terminal } from '../ui/parts.tsx';
import { LiveVideo } from '../ui/video.tsx';
import { ProfileCard } from '../ui/Profile.tsx';
import { Frame, Part } from './Frame.tsx';

const saveMe = async (patch: Partial<Me>) => app.set({ me: (await api<{ user: Me }>('PATCH', '/api/me', patch)).user });
const quietly = (task: Promise<unknown>) => void task.catch((e: unknown) => toast(errorText(e)));
const percent = (v: number) => `${Math.round(v * 100)}%`;

export function Settings({ page }: { page?: string }) {
  return (
    <Frame title="Configurações" first={page} footer="GLCORD 2.0" groups={[
      ['Você', [
        { id: 'conta', name: 'Conta', icon: <Shield />, body: <Account /> },
        { id: 'perfil', name: 'Perfil', icon: <User />, body: <ProfilePage /> },
        { id: 'privacidade', name: 'Privacidade', icon: <Eye />, body: <Privacy /> },
      ]],
      ['Site', [
        { id: 'aparencia', name: 'Aparência', icon: <Brush />, body: <Look /> },
        { id: 'voz', name: 'Voz e vídeo', icon: <Mic />, body: <Voice /> },
        { id: 'avisos', name: 'Avisos e sons', icon: <Bell />, body: <Alerts /> },
        { id: 'atalhos', name: 'Atalhos', icon: <Keyboard />, body: <Keys /> },
      ]],
    ]} />
  );
}

function Account() {
  const me = useStore(app, (s) => s.me)!;
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const load = () => quietly(api<{ sessions: SessionInfo[] }>('GET', '/api/me/sessions').then((r) => setSessions(r.sessions)));
  useEffect(load, []);
  const [answer, setAnswer] = useState('');
  const [removing, setRemoving] = useState(false);
  const change = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    try {
      await api('POST', '/api/me/password', { current: data.get('current'), next: data.get('next') });
      form.reset();
      setAnswer('Senha trocada. Os outros aparelhos saíram da conta.');
      load();
    } catch (error) {
      setAnswer(errorText(error));
    }
  };
  const out = async () => {
    await api('POST', '/api/auth/logout');
    signedOut();
    navigate('/', true);
  };
  return (
    <>
      <SaveField label="Nome" value={me.name} max={20} save={(name) => saveMe({ name })} about="É por ele que te acham e te citam com @." />
      <Part title="Trocar senha">
        <form onSubmit={change} className="grid gap-3 py-3 sm:grid-cols-2">
          <input type="text" name="username" autoComplete="username" value={me.name} readOnly hidden />
          <label className="text-sm text-suave">Senha atual<input className="field mt-2 text-base" type="password" name="current" autoComplete="current-password" required /></label>
          <label className="text-sm text-suave">Senha nova<input className="field mt-2 text-base" type="password" name="next" autoComplete="new-password" minLength={8} required /></label>
          <div className="flex flex-wrap items-center gap-4 sm:col-span-2"><button className="btn">Trocar senha</button><p role="status" className="text-sm text-suave">{answer}</p></div>
        </form>
      </Part>
      <Part title="Aparelhos conectados" about="Se não reconhecer algum, tire e troque a senha.">
        <ul>
          {sessions?.map((s) => (
            <li key={s.id} className="flex min-h-16 items-center justify-between gap-4 border-b border-linha">
              <span><b>{s.label}</b><span className="block text-sm text-suave">{s.current ? 'Este aparelho' : s.lastSeen ? `Usado em ${new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeStyle: 'short' }).format(s.lastSeen)}` : 'Sem data'}</span></span>
              {!s.current && <ActionButton run={async () => (await api('DELETE', `/api/me/sessions/${s.id}`), load())}>Tirar</ActionButton>}
            </li>
          ))}
        </ul>
      </Part>
      <Part title="Sair">
        <div className="flex flex-wrap gap-2 py-3">
          <ActionButton className="btn" run={out}>Sair da conta</ActionButton>
          <button type="button" className="btn" onClick={() => setRemoving(!removing)}>Apagar conta</button>
        </div>
        {removing && (
          <form className="rounded-lg border border-borda p-4" onSubmit={async (e) => {
            e.preventDefault();
            const password = new FormData(e.currentTarget).get('password');
            try {
              await api('POST', '/api/me/delete', { password });
              signedOut();
              navigate('/', true);
            } catch (error) {
              toast(errorText(error));
            }
          }}>
            <p className="text-sm text-suave">Suas mensagens, arquivos, conversas e as chamadas que você criou somem para sempre.</p>
            <label className="mt-3 block text-sm text-suave">Confirme com a sua senha<input className="field mt-2 text-base" type="password" name="password" autoComplete="current-password" required /></label>
            <button className="btn mt-3">Apagar de vez</button>
          </form>
        )}
      </Part>
    </>
  );
}

function ProfilePage() {
  const me = useStore(app, (s) => s.me)!;
  const upload = (field: 'avatar' | 'banner') => async (image: Blob) => app.set({ me: (await api<{ user: Me }>('PUT', `/api/me/${field}`, image)).user });
  const remove = (field: 'avatar' | 'banner') => async () => app.set({ me: (await api<{ user: Me }>('DELETE', `/api/me/${field}`)).user });
  return (
    <>
      <div className="mb-4 overflow-hidden rounded-lg border border-borda"><ProfileCard profile={{ ...me, presence: me.status === 'invisible' ? 'offline' : me.status, createdAt: 0, relation: 'me', blocked: false, servers: [] }} /></div>
      <SaveField label="Recado" value={me.statusText} max={80} placeholder="no trabalho até as 18h" save={(statusText) => saveMe({ statusText })} about="Aparece embaixo do seu nome." />
      <SaveField label="Bio" area value={me.bio} max={300} save={(bio) => saveMe({ bio })} />
      <ImageField label="Foto" shape="square" current={<Avatar user={me} className="size-16 text-xl" />} upload={upload('avatar')} remove={me.avatar ? remove('avatar') : null} />
      <ImageField label="Capa" shape="wide" current={me.banner ? <img src={me.banner} alt="" className="h-16 w-48 rounded-md object-cover" /> : <span className="h-16 w-48 rounded-md" style={{ background: me.color }} />} upload={upload('banner')} remove={me.banner ? remove('banner') : null} />
      <Swatches label="Sua cor" value={me.color} change={(color) => quietly(saveMe({ color }))} />
    </>
  );
}

function Privacy() {
  const me = useStore(app, (s) => s.me)!;
  const blocked = useStore(app, (s) => s.friends.blocked);
  return (
    <>
      <Switch label="Receber pedidos de amizade" about="Desligado, ninguém novo consegue te adicionar pelo nome." on={me.privacyRequests === 'all'} change={(on) => quietly(saveMe({ privacyRequests: on ? 'all' : 'none' }))} />
      <Switch label="Mensagens de quem divide um servidor comigo" about="Desligado, só amigos falam com você no particular." on={me.privacyDm === 'servers'} change={(on) => quietly(saveMe({ privacyDm: on ? 'servers' : 'friends' }))} />
      <Switch label="Mostrar quando estou online" about="Desligado, você aparece offline e continua usando tudo." on={me.status !== 'invisible'} change={(on) => quietly(saveMe({ status: on ? 'online' : 'invisible' }))} />
      <Toggle name="showTyping" label="Mostrar quando estou escrevendo" />
      <Part title="Bloqueados">
        {blocked.length === 0 ? <Terminal>ninguém bloqueado</Terminal> : (
          <ul>{blocked.map((u) => <li key={u.id} className="flex min-h-14 items-center gap-3 border-b border-linha"><Avatar user={u} className="size-9 text-xs" /><span className="flex-1 truncate font-semibold">{u.name}</span><ActionButton run={() => api('DELETE', `/api/blocks/${u.id}`)}>Desbloquear</ActionButton></li>)}</ul>
        )}
      </Part>
    </>
  );
}

type Flags = { [K in keyof Prefs]: Prefs[K] extends boolean ? K : never }[keyof Prefs];
function Toggle({ name, label, about }: { name: Flags; label: string; about?: string }) {
  const on = useStore(settings, (s) => s[name]);
  return <Switch label={label} about={about} on={on} change={(value) => setSettings({ [name]: value })} />;
}

function Look() {
  const s = useStore(settings, (x) => x);
  return (
    <>
      <fieldset className="py-3">
        <legend className="mb-3 font-semibold">Tema</legend>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {THEMES.map((t) => (
            <label key={t.id} className="relative cursor-pointer rounded-lg border-2 border-linha p-1 transition-colors hover:border-borda has-checked:border-papel has-focus-visible:outline-2">
              <input type="radio" className="absolute inset-0 opacity-0" checked={s.theme === t.id} onChange={() => setSettings({ theme: t.id })} />
              <span aria-hidden="true" className="flex h-20 gap-2 overflow-hidden rounded-md p-2" style={{ background: t.bg, color: t.ink }}>
                <span className="grid w-4 content-start gap-1.5">{[0, 1, 2].map((i) => <i key={i} className="size-4 rounded-[3px]" style={{ background: i === 0 ? s.accent : t.ink, opacity: i === 0 ? 1 : 0.25 }} />)}</span>
                <span className="grid flex-1 content-end gap-1.5"><i className="h-1.5 w-1/2 rounded-sm bg-current" /><i className="h-1.5 w-4/5 rounded-sm bg-current opacity-50" /><i className="h-4 rounded-[3px] border border-current opacity-30" /></span>
              </span>
              <span className="block px-1.5 py-2 text-sm font-semibold">{t.name}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <Swatches label="Cor de destaque" value={s.accent} change={(accent) => setSettings({ accent })} />
      <Range label="Tamanho de tudo" value={s.scale} min={85} max={130} step={5} text={`${s.scale}%`} change={(scale) => setSettings({ scale })} />
      <Choice label="Mensagens" value={s.density} options={[['normal', 'Confortável'], ['compact', 'Compacto']]} change={(density) => setSettings({ density })} />
      <Choice label="Movimento" value={s.motion} options={[['system', 'Igual ao sistema'], ['full', 'Completo'], ['reduce', 'Reduzido']]} change={(motion) => setSettings({ motion })} />
      <Toggle name="contrast" label="Mais contraste" about="Textos e bordas mais fortes." />
      <Toggle name="underline" label="Sempre sublinhar links" />
      <Toggle name="mediaPreview" label="Mostrar imagens e vídeos no chat" about="Desligado, eles viram um cartão e só abrem quando você pedir." />
      <Toggle name="enterSends" label="Enter envia a mensagem" about="Desligado, Enter pula linha e Ctrl + Enter envia." />
    </>
  );
}

function Voice() {
  const d = useStore(device, (s) => s);
  const s = useStore(settings, (x) => x);
  const m = useStore(media, (x) => x);
  const inCall = useStore(call, (x) => x.phase !== 'idle');
  const [testing, setTesting] = useState(false);
  const [looking, setLooking] = useState(false);
  const speakers = m.devices.filter((x) => x.kind === 'audiooutput');
  const bar = useRef<HTMLSpanElement>(null);
  const echo = useRef<HTMLAudioElement>(null);
  const [own, setOwn] = useState<MediaStream | null>(null);

  useEffect(() => {
    audioContext();
    devices.prepare();
    return () => {
      if (call.get().phase === 'idle') devices.stopAll();
    };
  }, []);
  useEffect(() => onLevel((level) => {
    if (bar.current) bar.current.style.width = `${Math.min(100, level * 500)}%`;
  }), []);
  useEffect(() => {
    if (echo.current) echo.current.srcObject = testing && m.send ? new MediaStream([m.send]) : null;
  }, [testing, m.send]);
  useEffect(() => setOwn(looking && m.cam ? new MediaStream([m.cam]) : null), [looking, m.cam]);
  const camera = () => {
    const next = !looking;
    setLooking(next);
    if (next !== m.camOn && !inCall) devices.toggleCam();
  };
  return (
    <>
      <DevicePicker />
      {canChooseSpeaker && speakers.length > 0 && (
        <label className="mt-3 grid gap-1.5 text-sm text-suave">Caixa de som
          <select className="field text-base" value={speakers.some((x) => x.deviceId === d.speakerId) ? d.speakerId : ''} onChange={(e) => setDevice({ speakerId: e.target.value })}>
            <option value="">Padrão do sistema</option>
            {speakers.filter((x) => x.deviceId !== 'default').map((x) => <option key={x.deviceId} value={x.deviceId}>{x.label}</option>)}
          </select>
        </label>
      )}
      {[m.micError, m.camError].filter(Boolean).map((e) => <p key={e} role="alert" className="mt-3 text-sm">{e}</p>)}
      <Part title="Microfone">
        <Range label="Volume do microfone" value={d.inputVolume} min={0} max={2} step={0.05} text={percent(d.inputVolume)} change={(inputVolume) => setDevice({ inputVolume })} />
        <Range label="Volume do que você ouve" value={d.outputVolume} min={0} max={1} step={0.05} text={percent(d.outputVolume)} change={(outputVolume) => setDevice({ outputVolume })} />
        <div className="flex items-center gap-4 py-3">
          <button type="button" className="btn" aria-pressed={testing} onClick={() => setTesting(!testing)}>{testing ? 'Parar teste' : 'Ouvir meu microfone'}</button>
          <span className="h-2 flex-1 overflow-hidden rounded-[2px] bg-s2"><span ref={bar} className="block h-full bg-papel transition-[width] duration-75" /></span>
          <audio ref={echo} autoPlay />
        </div>
        {testing && <p className="text-sm text-suave">Use fone, senão a sua voz volta em eco.</p>}
        <Choice label="Quando o som abre" value={d.inputMode} options={[['voice', 'Quando eu falo'], ['talk', 'Apertar para falar']]} change={(inputMode) => setDevice({ inputMode })} />
        {d.inputMode === 'talk'
          ? <p className="text-sm text-suave">Segure <kbd className="rounded-sm border border-borda px-1.5 font-mono text-papel">{comboText(s.keys.talk) || 'uma tecla (escolha em Atalhos)'}</kbd> para falar. Só funciona com o GLCORD na frente: o navegador não enxerga teclas quando outro programa está aberto.</p>
          : <>
            <Switch label="Sensibilidade automática" about="Desligado, você escolhe a partir de que altura o microfone abre." on={d.autoSensitivity} change={(autoSensitivity) => setDevice({ autoSensitivity })} />
            {!d.autoSensitivity && <Range label="Abrir a partir de" value={d.sensitivity} min={0.005} max={0.2} step={0.005} text={percent(d.sensitivity * 5)} change={(sensitivity) => setDevice({ sensitivity })} />}
          </>}
        <Switch label="Cancelar eco" on={d.echo} change={(echoOn) => setDevice({ echo: echoOn })} />
        <Switch label="Reduzir ruído" about="Corta ventilador, teclado e rua. Desligue para tocar instrumento." on={d.noise} change={(noise) => setDevice({ noise })} />
        <Switch label="Ajustar volume sozinho" on={d.gain} change={(gain) => setDevice({ gain })} />
        <Toggle name="joinMuted" label="Entrar nas chamadas com o microfone desligado" />
      </Part>
      <Part title="Câmera">
        {looking && <div className="relative my-3 aspect-video overflow-hidden rounded-lg border border-linha bg-s1">{own ? <LiveVideo stream={own} mirrored={s.mirror} waiting="abrindo a câmera" /> : <p className="grid h-full place-items-center font-mono text-[13px] text-suave">{m.camError ?? 'abrindo a câmera'}</p>}</div>}
        <button type="button" className="btn my-3" onClick={camera}>{looking ? 'Parar teste' : 'Testar câmera'}</button>
        <Toggle name="mirror" label="Me ver como em um espelho" about="Só muda para você. Os outros veem normal." />
        <Choice label="Qualidade da câmera" value={s.camQuality} options={[['economy', 'Economizar internet'], ['auto', 'Automática'], ['high', 'Máxima']]} change={(camQuality) => (setSettings({ camQuality }), devices.reopenCam())} />
      </Part>
    </>
  );
}

function Alerts() {
  const s = useStore(settings, (x) => x);
  const supported = 'Notification' in window;
  const [permission, setPermission] = useState(supported ? Notification.permission : 'denied');
  const desktop = async (on: boolean) => {
    if (on && permission !== 'granted') {
      const next = await Notification.requestPermission();
      setPermission(next);
      if (next !== 'granted') return toast('O navegador bloqueou os avisos. Libere no cadeado ao lado do endereço.');
    }
    setSettings({ desktopNotify: on });
  };
  return (
    <>
      <Switch label="Avisos no computador" about={supported ? 'Aparecem quando o GLCORD está aberto em outra aba ou atrás de outra janela.' : 'Este navegador não mostra avisos de sites.'} disabled={!supported} on={s.desktopNotify && permission === 'granted'} change={(on) => void desktop(on)} />
      <Toggle name="notifyPreview" label="Mostrar o texto da mensagem no aviso" />
      <Part title="Sons">
        <Range label="Volume dos sons" value={s.soundVolume} min={0} max={1} step={0.05} text={percent(s.soundVolume)} change={(soundVolume) => setSettings({ soundVolume })} />
        <button type="button" className="btn my-2" onClick={ring.test}>Tocar um exemplo</button>
        <Toggle name="soundRing" label="Chamadas e convites" />
        <Toggle name="soundMessage" label="Mensagens novas" />
        <Toggle name="soundJoin" label="Alguém entrou ou saiu da chamada" />
        <Toggle name="soundToggle" label="Ligar e desligar o microfone" />
      </Part>
      <p className="mt-6 text-sm text-suave">Cada servidor tem os próprios avisos: abra o servidor, clique no nome dele e em "Avisos deste servidor".</p>
    </>
  );
}

function Keys() {
  const keys = useStore(settings, (s) => s.keys);
  const [recording, setRecording] = useState<Action | null>(null);
  useEffect(() => {
    if (!recording) return;
    pauseKeys(true);
    const listen = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') return setRecording(null);
      const combo = comboOf(e);
      if (!combo) return;
      const owner = (Object.keys(keys) as Action[]).find((a) => a !== recording && keys[a] === combo);
      setSettings({ keys: { ...keys, ...(owner ? { [owner]: '' } : {}), [recording]: combo } });
      if (owner) toast(`Esse atalho era de "${ACTIONS[owner]}", que ficou sem.`);
      setRecording(null);
    };
    addEventListener('keydown', listen, true);
    return () => {
      removeEventListener('keydown', listen, true);
      pauseKeys(false);
    };
  }, [recording, keys]);
  return (
    <>
      <p className="text-sm text-suave">Clique em um atalho e aperte a tecla nova. Esc cancela. Letras sozinhas não disparam enquanto você escreve.</p>
      <ul className="mt-3">
        {(Object.entries(ACTIONS) as [Action, string][]).map(([action, name]) => (
          <li key={action} className="flex min-h-16 items-center justify-between gap-4 border-b border-linha">
            <span className="font-semibold">{name}</span>
            <span className="flex items-center gap-1">
              <button type="button" aria-label={`Mudar atalho: ${name}`} onClick={() => setRecording(action)} className={`min-h-11 min-w-28 rounded-md border px-3 font-mono text-sm transition-colors md:min-h-9 ${recording === action ? 'border-papel bg-s2' : 'border-borda hover:border-papel'} ${keys[action] ? '' : 'text-fraco'}`}>{recording === action ? 'aperte a tecla' : comboText(keys[action]) || 'nenhum'}</button>
              {keys[action] && <button type="button" className="btn-icon md:size-9" aria-label={`Tirar atalho: ${name}`} onClick={() => setSettings({ keys: { ...keys, [action]: '' } })}>×</button>}
            </span>
          </li>
        ))}
      </ul>
      <button type="button" className="btn mt-5" onClick={async () => (await confirmAction('Todos os atalhos voltam a ser como eram no começo.', 'Voltar ao padrão')) && resetKeys()}>Voltar ao padrão</button>
    </>
  );
}
