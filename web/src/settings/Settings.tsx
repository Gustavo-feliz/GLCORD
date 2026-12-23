import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Me, SessionInfo } from '../../../shared/types.ts';
import { call, canChooseSpeaker } from '../call/engine.ts';
import { devices, media, onLevel } from '../call/media.ts';
import { api, errorText } from '../lib/api.ts';
import { app, confirmAction, signedOut, toast } from '../lib/app.ts';
import { pauseKeys } from '../lib/keys.ts';
import { navigate } from '../lib/router.ts';
import { ACTIONS, comboOf, comboText, device, exportSettings, importSettings, resetAll, resetKeys, setDevice, setSettings, settings, THEMES, type Action, type Settings as Prefs } from '../lib/settings.ts';
import { audioContext, playBoard, ring } from '../lib/sound.ts';
import { canSpeak, hush, say } from '../lib/speech.ts';
import { useStore } from '../lib/store.ts';
import { useStreaming } from '../lib/streamer.ts';
import { full } from '../lib/time.ts';
import { Markup } from '../chat/markup.tsx';
import { DevicePicker } from '../ui/DevicePicker.tsx';
import { Access, Bell, Brush, Code, Eye, Keyboard, Laptop, Leave, Live, Mic, Shield, TextIcon, User } from '../ui/icons.tsx';
import { ActionButton, Avatar, Choice, ImageField, Range, SaveField, Swatches, Switch, Terminal } from '../ui/parts.tsx';
import { LiveVideo } from '../ui/video.tsx';
import { ProfileCard } from '../ui/Profile.tsx';
import { Frame, Part } from './Frame.tsx';

const saveMe = async (patch: Partial<Me>) => app.set({ me: (await api<{ user: Me }>('PATCH', '/api/me', patch)).user });
const quietly = (task: Promise<unknown>) => void task.catch((e: unknown) => toast(errorText(e)));
const percent = (v: number) => `${Math.round(v * 100)}%`;

const signOut = async () => {
  await api('POST', '/api/auth/logout');
  signedOut();
  navigate('/', true);
};

function Card() {
  const me = useStore(app, (s) => s.me)!;
  return <div className="flex items-center gap-3 px-2.5 pb-2 max-md:pt-2"><Avatar user={me} className="size-10 text-sm" /><p className="min-w-0"><b className="block truncate">{me.name}</b><span className="block truncate text-xs text-fraco">{me.statusText || 'sem recado'}</span></p></div>;
}

export function Settings({ page }: { page?: string }) {
  return (
    <Frame title="Configurações" first={page} search header={<Card />} footer={<>
      <ActionButton className="flex min-h-11 w-full items-center gap-3 rounded-md px-2.5 text-left text-[15px] font-medium text-perigo transition-colors hover:bg-perigo hover:text-white md:min-h-8.5" run={signOut}><Leave className="size-[18px]" />Sair da conta</ActionButton>
      <p className="px-2.5 pt-4 text-xs">GLCORD 3.1.1</p>
    </>} groups={[
      ['Você', [
        { id: 'conta', name: 'Conta', icon: <Shield />, body: <Account />, words: 'nome, trocar senha, apagar conta' },
        { id: 'perfil', name: 'Perfil', icon: <User />, body: <ProfilePage />, words: 'foto, avatar, capa, bio, recado, sua cor' },
        { id: 'privacidade', name: 'Privacidade', icon: <Eye />, body: <Privacy />, words: 'pedidos de amizade, bloqueados, mensagens de quem divide servidor, aparecer offline' },
        { id: 'aparelhos', name: 'Aparelhos', icon: <Laptop />, body: <Sessions />, words: 'sessões, onde estou conectado, sair de todos' },
      ]],
      ['Aplicativo', [
        { id: 'aparencia', name: 'Aparência', icon: <Brush />, body: <Look />, words: 'tema, cor de destaque, tamanho de tudo, tamanho do texto, cantos, compacto, claro e escuro' },
        { id: 'acessibilidade', name: 'Acessibilidade', icon: <Access />, body: <Accessibility />, words: 'movimento, contraste, sublinhar links, ler mensagens em voz alta, cor dos cargos' },
        { id: 'voz', name: 'Voz e vídeo', icon: <Mic />, body: <Voice />, words: 'microfone, caixa de som, câmera, apertar para falar, ruído, eco, volume, repetidor, qualidade' },
        { id: 'texto', name: 'Texto e mídia', icon: <TextIcon />, body: <TextPage />, words: 'imagens e vídeos, spoiler, emoji grande, enter envia, corretor, relógio de 24 horas' },
        { id: 'avisos', name: 'Avisos e sons', icon: <Bell />, body: <Alerts />, words: 'notificações, som de mensagem, painel de sons, título da aba' },
        { id: 'atalhos', name: 'Atalhos', icon: <Keyboard />, body: <Keys />, words: 'teclado, teclas' },
        { id: 'streamer', name: 'Modo streamer', icon: <Live />, body: <Streamer />, words: 'esconder códigos, transmissão, live' },
        { id: 'avancado', name: 'Avançado', icon: <Code />, body: <Advanced />, words: 'modo desenvolvedor, copiar id, exportar, importar, voltar ao padrão' },
      ]],
    ]} />
  );
}

function Account() {
  const me = useStore(app, (s) => s.me)!;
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
    } catch (error) {
      setAnswer(errorText(error));
    }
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
      <Part title="Apagar conta" about="Suas mensagens, arquivos, conversas e as chamadas que você criou somem para sempre.">
        <button type="button" className="btn btn-danger mt-3" aria-expanded={removing} onClick={() => setRemoving(!removing)}>Apagar conta</button>
        {removing && (
          <form className="cartao mt-3 p-4" onSubmit={async (e) => {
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
            <label className="block text-sm text-suave">Confirme com a sua senha<input className="field mt-2 text-base" type="password" name="password" autoComplete="current-password" required /></label>
            <button className="btn btn-danger mt-3">Apagar de vez</button>
          </form>
        )}
      </Part>
    </>
  );
}

function Sessions() {
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const load = () => quietly(api<{ sessions: SessionInfo[] }>('GET', '/api/me/sessions').then((r) => setSessions(r.sessions)));
  useEffect(load, []);
  const others = sessions?.filter((s) => !s.current) ?? [];
  const remove = (list: SessionInfo[]) => async () => {
    for (const s of list) await api('DELETE', `/api/me/sessions/${s.id}`);
    load();
  };
  return (
    <>
      <p className="text-suave">Onde a sua conta está aberta. Se não reconhecer algum, tire e troque a senha.</p>
      <ul className="mt-4 grid gap-2">
        {[...(sessions ?? [])].sort((a, b) => Number(b.current) - Number(a.current)).map((s) => (
          <li key={s.id} className="cartao flex min-h-17 items-center gap-4 px-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-s1 text-suave"><Laptop /></span>
            <span className="min-w-0 flex-1"><b>{s.label}</b><span className={`block text-sm ${s.current ? 'text-verde' : 'text-suave'}`}>{s.current ? 'Este aparelho' : s.lastSeen ? `Usado em ${full(s.lastSeen)}` : 'Sem data'}</span></span>
            {!s.current && <ActionButton run={remove([s])}>Tirar</ActionButton>}
          </li>
        ))}
      </ul>
      {others.length > 1 && <ActionButton className="btn btn-danger mt-4" run={remove(others)}>Tirar todos os outros</ActionButton>}
    </>
  );
}

function ProfilePage() {
  const me = useStore(app, (s) => s.me)!;
  const upload = (field: 'avatar' | 'banner') => async (image: Blob) => app.set({ me: (await api<{ user: Me }>('PUT', `/api/me/${field}`, image)).user });
  const remove = (field: 'avatar' | 'banner') => async () => app.set({ me: (await api<{ user: Me }>('DELETE', `/api/me/${field}`)).user });
  return (
    <>
      <div className="mb-4 max-w-sm overflow-hidden rounded-lg [box-shadow:var(--shadow-alto)]"><ProfileCard profile={{ ...me, presence: me.status === 'invisible' ? 'offline' : me.status, createdAt: 0, relation: 'me', blocked: false, servers: [] }} /></div>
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
      <Toggle name="hideBlocked" label="Esconder mensagens de quem bloqueei" about="Nos servidores em comum elas viram uma linha, e você decide se abre." />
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

/** Um pedaço de conversa com o visual escolhido, para ver antes de fechar. */
function Sample() {
  const me = useStore(app, (s) => s.me)!;
  const { density, nameColors } = useStore(settings, (s) => s);
  const compact = density === 'compact';
  const lines: [string, string, string, string][] = [['Rafa', '#5aa9d6', '20:47', 'Alguém animado pra hoje?'], [me.name, me.color, '20:48', 'Bora. Entro às **21h** no `Lobby`'], ['Rafa', '#5aa9d6', '20:48', 'fechou 🔥']];
  return (
    <div aria-hidden="true" className={`cartao mb-4 grid bg-tinta p-4 text-[length:var(--chat)] [box-shadow:0_0_0_1px_var(--color-linha)] ${compact ? 'gap-1' : 'gap-4'}`}>
      {lines.map(([name, color, time, text], i) => {
        const tint = nameColors === 'name' ? color : undefined;
        const title = <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: tint }}>{nameColors === 'dot' && <i className="size-2.5 rounded-full" style={{ background: color }} />}{name}</span>;
        return compact
          ? <div key={i} className="flex items-baseline gap-2"><span className="font-mono text-xs text-fraco">{time}</span>{title}<Markup text={text} names={[]} me={[]} /></div>
          : <div key={i} className="flex gap-4"><Avatar user={{ id: name, name, color, avatar: i === 1 ? me.avatar : null, statusText: '' }} /><div><p className="flex items-baseline gap-2">{title}<span className="font-mono text-xs text-fraco">{time}</span></p><Markup text={text} names={[]} me={[]} /></div></div>;
      })}
    </div>
  );
}

function Look() {
  const s = useStore(settings, (x) => x);
  return (
    <>
      <Sample />
      <fieldset className="mt-3 py-3">
        <legend className="mb-3 font-semibold">Tema</legend>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {THEMES.map((t) => (
            <label key={t.id} className="relative cursor-pointer has-focus-visible:outline-2">
              <input type="radio" className="peer absolute inset-0 opacity-0" checked={s.theme === t.id} onChange={() => setSettings({ theme: t.id })} />
              <span aria-hidden="true" className="flex h-19 overflow-hidden rounded-lg border-2 border-linha transition-colors peer-checked:border-coral" style={{ background: t.bg, color: t.ink }}>
                <span className="grid w-5 content-start justify-center gap-1 bg-black/25 pt-1.5">{[0, 1, 2].map((i) => <i key={i} className="size-2.5 rounded-full" style={{ background: i === 0 ? s.accent : 'currentColor', opacity: i === 0 ? 1 : 0.3 }} />)}</span>
                <span className="grid w-7 content-start gap-1 bg-black/12 px-1 pt-2">{[0.8, 1, 0.6].map((w) => <i key={w} className="h-1 rounded-full bg-current opacity-40" style={{ width: `${w * 100}%` }} />)}</span>
                <span className="grid flex-1 content-end gap-1.5 p-2"><i className="h-1 w-1/2 rounded-full bg-current" /><i className="h-1 w-4/5 rounded-full bg-current opacity-50" /><i className="h-2.5 rounded-sm bg-current opacity-15" /></span>
              </span>
              <span className="block pt-1.5 text-center text-sm font-medium text-suave peer-checked:text-papel">{t.name}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <Toggle name="followSystem" label="Seguir o sistema" about="Com o computador no modo claro, o GLCORD usa o tema Claro." />
      <Swatches label="Cor de destaque" value={s.accent} change={(accent) => setSettings({ accent })} />
      <Range label="Tamanho de tudo" value={s.scale} min={85} max={130} step={5} text={`${s.scale}%`} change={(scale) => setSettings({ scale })} />
      <Range label="Tamanho do texto do chat" value={s.chatSize} min={80} max={150} step={5} text={`${s.chatSize}%`} change={(chatSize) => setSettings({ chatSize })} />
      <Choice label="Mensagens" value={s.density} options={[['normal', 'Confortável'], ['compact', 'Compacto']]} change={(density) => setSettings({ density })} />
      <Choice label="Cantos" value={s.corners} options={[['square', 'Retos'], ['soft', 'Suaves'], ['round', 'Redondos']]} change={(corners) => setSettings({ corners })} />
    </>
  );
}

function Accessibility() {
  const s = useStore(settings, (x) => x);
  return (
    <>
      <Choice label="Movimento" value={s.motion} options={[['system', 'Igual ao sistema'], ['full', 'Completo'], ['reduce', 'Reduzido']]} change={(motion) => setSettings({ motion })} />
      <Toggle name="contrast" label="Mais contraste" about="Textos e bordas mais fortes." />
      <Toggle name="underline" label="Sempre sublinhar links" />
      <Choice label="Cor dos cargos" value={s.nameColors} options={[['name', 'No nome'], ['dot', 'Em uma bolinha'], ['none', 'Não mostrar']]} change={(nameColors) => setSettings({ nameColors })} />
      <Part title="Ler mensagens em voz alta" about={canSpeak ? 'Usa a voz do próprio computador ou celular. Nada sai daqui.' : 'Este navegador não tem voz.'}>
        <Choice label="Ler" value={s.speak} options={[['off', 'Nenhuma'], ['current', 'Da conversa aberta'], ['all', 'De todas']]} change={(speak) => (hush(), setSettings({ speak }))} />
        <Range label="Velocidade" value={s.speakRate} min={0.6} max={2} step={0.1} text={`${s.speakRate.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}x`} change={(speakRate) => setSettings({ speakRate })} />
        <button type="button" className="btn" disabled={!canSpeak} onClick={() => (hush(), say('Rafa: alguém animado para hoje?'))}>Ouvir um exemplo</button>
      </Part>
    </>
  );
}

function TextPage() {
  const s = useStore(settings, (x) => x);
  return (
    <>
      <Toggle name="mediaPreview" label="Mostrar imagens e vídeos no chat" about="Desligado, eles viram um cartão e só abrem quando você pedir." />
      <Toggle name="bigEmoji" label="Emoji sozinho fica grande" />
      <Toggle name="faces" label="Transformar :) em 🙂" about="Vale para :) ;) :D :( <3 e outros." />
      <Choice label="Trechos escondidos com ||barras||" value={s.spoilers} options={[['click', 'Mostrar quando eu clicar'], ['always', 'Mostrar sempre']]} change={(spoilers) => setSettings({ spoilers })} />
      <Part title="Escrever">
        <Toggle name="enterSends" label="Enter envia a mensagem" about="Desligado, Enter pula linha e Ctrl + Enter envia." />
        <Toggle name="spellcheck" label="Corretor ortográfico" about="Usa o corretor do seu navegador." />
      </Part>
      <Part title="Horário">
        <Toggle name="hour24" label="Relógio de 24 horas" about="Desligado, aparece 9:30 PM em vez de 21:30." />
      </Part>
    </>
  );
}

function Streamer() {
  const on = useStreaming();
  return (
    <>
      <p className="text-suave">Para quando muita gente está vendo a sua tela. {on && <b className="text-verde">Está valendo agora.</b>}</p>
      <Toggle name="streamer" label="Modo streamer" />
      <Toggle name="streamerAuto" label="Ligar sozinho quando eu compartilhar a tela" />
      <Part title="O que ele faz">
        <Toggle name="streamerCodes" label="Esconder códigos e convites" about="Ninguém entra na sua chamada copiando o código do vídeo. O botão de copiar continua funcionando." />
        <Toggle name="streamerSounds" label="Calar os sons do site" />
        <Toggle name="streamerNotify" label="Segurar os avisos no computador" />
      </Part>
    </>
  );
}

function Advanced() {
  const input = useRef<HTMLInputElement>(null);
  const save = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([exportSettings()], { type: 'application/json' }));
    link.download = 'glcord-configuracoes.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  };
  return (
    <>
      <Toggle name="developer" label="Modo desenvolvedor" about="O botão direito ganha Copiar ID em servidores, canais, pessoas e mensagens." />
      <Part title="Levar minhas configurações" about="Elas já acompanham a sua conta. O arquivo serve para guardar uma cópia ou passar para outra pessoa.">
        <div className="flex flex-wrap gap-2 pt-3">
          <button type="button" className="btn" onClick={save}>Baixar arquivo</button>
          <input ref={input} type="file" accept="application/json,.json" hidden aria-label="Arquivo de configurações" onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            try {
              importSettings(await file.text());
              toast('Configurações aplicadas.');
            } catch (error) {
              toast(errorText(error));
            }
          }} />
          <button type="button" className="btn" onClick={() => input.current?.click()}>Usar um arquivo</button>
        </div>
      </Part>
      <Part title="Recomeçar" about="Tema, sons, atalhos e o resto voltam a ser como eram no começo. Conta, amigos e mensagens não mudam.">
        <button type="button" className="btn btn-danger mt-3" onClick={async () => (await confirmAction('Todas as suas configurações voltam ao começo.', 'Voltar tudo ao padrão')) && resetAll()}>Voltar tudo ao padrão</button>
      </Part>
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
        <Range label="Abaixar a música e o som da tela quando alguém fala" value={d.duck} min={0} max={0.9} step={0.1} text={d.duck ? percent(d.duck) : 'não abaixa'} change={(duck) => setDevice({ duck })} />
        <div className="flex items-center gap-4 py-3">
          <button type="button" className="btn" aria-pressed={testing} onClick={() => setTesting(!testing)}>{testing ? 'Parar teste' : 'Ouvir meu microfone'}</button>
          <span className="h-2 flex-1 overflow-hidden rounded-full bg-s2"><span ref={bar} className="block h-full bg-verde transition-[width] duration-75" /></span>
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
      <Part title="Conexão">
        <Switch label="Passar sempre pelo repetidor" about="Normalmente a chamada vai direto de um computador para o outro, e o repetidor do site só entra quando a rede bloqueia. Ligue se as chamadas demoram para conectar ou para não mostrar seu endereço de internet aos outros." on={d.alwaysRelay} change={(alwaysRelay) => setDevice({ alwaysRelay })} />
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
      <Toggle name="titleBadge" label="Número de novidades no título da aba" />
      <Part title="Sons">
        <Range label="Volume dos sons" value={s.soundVolume} min={0} max={1} step={0.05} text={percent(s.soundVolume)} change={(soundVolume) => setSettings({ soundVolume })} />
        <button type="button" className="btn my-2" onClick={ring.test}>Tocar um exemplo</button>
        <Toggle name="soundRing" label="Chamadas e convites" />
        <Toggle name="soundMessage" label="Mensagens novas" />
        <Toggle name="soundJoin" label="Alguém entrou ou saiu da chamada" />
        <Toggle name="soundToggle" label="Ligar e desligar o microfone" />
      </Part>
      <Part title="Reações e sons da chamada">
        <Toggle name="floatEmoji" label="Mostrar emojis subindo na tela" />
        <Toggle name="board" label="Ouvir o painel de sons" about="Palmas, buzina e os outros que as pessoas tocam para todos." />
        <Range label="Volume do painel de sons" value={s.boardVolume} min={0} max={1} step={0.05} text={percent(s.boardVolume)} change={(boardVolume) => setSettings({ boardVolume })} />
        <button type="button" className="btn my-2" onClick={() => (audioContext(), playBoard('tambor'))}>Tocar um exemplo</button>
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
