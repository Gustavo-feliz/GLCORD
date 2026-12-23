import { useEffect, useState, type FormEvent } from 'react';
import { COLORS, EMOJI_NAME, MAX_EMOJIS, MAX_PEERS, normalizeServerCode, PERMS } from '../../../shared/constants.ts';
import type { AuditEntry, Channel, NotifyLevel, PublicUser, Role, ServerInfo } from '../../../shared/types.ts';
import { api, errorText } from '../lib/api.ts';
import { app, confirmAction, openPanel, toast } from '../lib/app.ts';
import { can, isOwner, sectionsOf } from '../lib/rooms.ts';
import { navigate, serverLink } from '../lib/router.ts';
import { useStore } from '../lib/store.ts';
import { useCode } from '../lib/streamer.ts';
import { full } from '../lib/time.ts';
import { Bell, Crown, Down, Gear, Hash, Lock, People, Scroll, Shield, Smile, Sound, Trash, Up, AddPerson } from '../ui/icons.tsx';
import { ActionButton, Avatar, Choice, CopyButton, cropImage, Dialog, ImageField, NameForm, SaveField, ServerIcon, Swatches, Switch, Terminal } from '../ui/parts.tsx';
import { InServer } from '../ui/Profile.tsx';
import { Frame, Part, type Page } from './Frame.tsx';

const TEMPLATES = [
  ['amigos', 'Amigos', 'geral, vídeos, Sala e Cinema'],
  ['jogos', 'Jogos', 'clipes, marcar-partida, Lobby e dois times'],
  ['estudo', 'Estudo', 'materiais, dúvidas, Sala de estudo e Intervalo'],
  ['vazio', 'Do zero', 'um canal de texto e um de voz'],
] as const;

export function NewServer() {
  const me = useStore(app, (s) => s.me)!;
  const [tab, setTab] = useState<'create' | 'join'>('create');
  const [name, setName] = useState('');
  const [color, setColor] = useState(() => COLORS[Math.floor(Math.random() * COLORS.length)]!);
  const [template, setTemplate] = useState<(typeof TEMPLATES)[number][0]>('amigos');
  const [icon, setIcon] = useState<{ blob: Blob; url: string } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const shown = name.trim() || `Servidor de ${me.name}`;
  const create = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const { id } = await api<{ id: string }>('POST', '/api/servers', { name: shown.slice(0, 40), color, template });
      if (icon) await api('PUT', `/api/servers/${id}/icon`, icon.blob).catch((e: unknown) => toast(errorText(e)));
      openPanel(null);
      navigate(`/s/${id}`);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  const join = (event: FormEvent) => {
    event.preventDefault();
    const whole = normalizeServerCode(code);
    if (!whole) return setError('Esse convite não está completo. Ele é assim: SV-7K4M-Q2.');
    openPanel(null);
    navigate(`/convite/${whole}`);
  };
  return (
    <Dialog title={tab === 'create' ? 'Criar servidor' : 'Entrar em um servidor'} onClose={() => openPanel(null)}>
      <Choice label="" value={tab} options={[['create', 'Criar o meu'], ['join', 'Tenho um convite']]} change={(t) => (setTab(t), setError(''))} />
      {tab === 'create' ? (
        <form onSubmit={create}>
          <div className="flex items-center gap-4 py-3">
            <label className="relative cursor-pointer rounded-lg has-focus-visible:outline-2" title="Escolher ícone">
              <ServerIcon server={{ name: shown, color, icon: icon?.url ?? null }} className="size-20 text-2xl" />
              <input type="file" accept="image/*" aria-label="Ícone do servidor" className="absolute inset-0 cursor-pointer opacity-0" onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  const blob = await cropImage(file, 256, 256);
                  setIcon({ blob, url: URL.createObjectURL(blob) });
                } catch (problem) {
                  setError(errorText(problem));
                }
              }} />
            </label>
            <label className="min-w-0 flex-1 text-sm text-suave">Nome do servidor<input className="field field-big mt-2" autoFocus maxLength={40} placeholder={`Servidor de ${me.name}`} value={name} onChange={(e) => setName(e.target.value)} /></label>
          </div>
          {!icon && <Swatches label="Cor" value={color} change={setColor} />}
          <fieldset className="py-3">
            <legend className="mb-2 font-semibold">Começar com</legend>
            <div className="grid grid-cols-2 gap-2">
              {TEMPLATES.map(([id, title, about]) => (
                <label key={id} className="relative cursor-pointer rounded-md border-2 border-transparent bg-lado p-3 transition-colors hover:bg-s1 has-checked:border-coral has-focus-visible:outline-2">
                  <input type="radio" name="template" className="absolute inset-0 opacity-0" checked={template === id} onChange={() => setTemplate(id)} />
                  <b>{title}</b><span className="block text-xs text-suave">{about}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <p role="alert" className="pb-2 text-sm empty:hidden">{error}</p>
          <button className="btn btn-main min-h-13 w-full text-lg" disabled={busy}>Criar servidor</button>
        </form>
      ) : (
        <form onSubmit={join}>
          <label className="block py-3 text-sm text-suave">Convite ou link<input className="field field-big mt-2 font-mono" autoFocus placeholder="SV-7K4M-Q2" autoCapitalize="characters" autoComplete="off" spellCheck={false} value={code} onChange={(e) => (setCode(e.target.value), setError(''))} /></label>
          <p role="alert" className="pb-3 text-sm empty:hidden">{error}</p>
          <button className="btn btn-main min-h-13 w-full text-lg">Continuar</button>
        </form>
      )}
    </Dialog>
  );
}

export function ServerSettings({ id, page }: { id: string; page?: string }) {
  const server = useStore(app, (s) => s.servers.find((x) => x.id === id));
  useEffect(() => {
    if (!server) openPanel(null);
  }, [server]);
  if (!server) return null;
  const [first, channel] = (page ?? '').split(':');
  const pages: (Page & { show: boolean })[] = [
    { id: 'geral', name: 'Visão geral', icon: <Gear />, show: true, body: <Overview id={id} /> },
    { id: 'canais', name: 'Canais', icon: <Hash />, show: can(server, 'channels'), body: <Channels id={id} first={channel} /> },
    { id: 'cargos', name: 'Cargos', icon: <Shield />, show: isOwner(server), body: <Roles id={id} /> },
    { id: 'pessoas', name: 'Pessoas', icon: <People />, show: true, body: <PeoplePage id={id} /> },
    { id: 'emojis', name: 'Emojis', icon: <Smile />, show: true, body: <Emojis id={id} /> },
    { id: 'convites', name: 'Convites', icon: <AddPerson />, show: can(server, 'invite'), body: <Invites id={id} /> },
    { id: 'avisos', name: 'Avisos para mim', icon: <Bell />, show: true, body: <Notices id={id} /> },
    { id: 'registro', name: 'Registro', icon: <Scroll />, show: can(server, 'server'), body: <Audit id={id} /> },
  ];
  return <Frame title={server.name} first={first} groups={[['', pages.filter((p) => p.show)]]} />;
}

const useServer = (id: string): ServerInfo | undefined => useStore(app, (s) => s.servers.find((x) => x.id === id));

function Overview({ id }: { id: string }) {
  const server = useServer(id);
  const members = useStore(app, (s) => s.members[id]);
  const me = useStore(app, (s) => s.me)!;
  const [heir, setHeir] = useState('');
  if (!server) return null;
  const edit = (patch: object) => api('PATCH', `/api/servers/${id}`, patch);
  const allowed = can(server, 'server');
  const cover = server.banner ? <img src={server.banner} alt="" className="h-16 w-48 rounded-md object-cover" /> : <span className="h-16 w-48 rounded-md" style={{ background: server.color }} />;
  if (!allowed) {
    return (
      <div className="flex items-center gap-5 py-3"><ServerIcon server={server} className="size-20 text-2xl" /><div><p className="text-xl font-extrabold">{server.name}</p><p className="text-suave">{server.description || 'Sem descrição.'}</p></div></div>
    );
  }
  return (
    <>
      <SaveField label="Nome" value={server.name} max={40} save={(name) => edit({ name })} />
      <SaveField label="Descrição" area value={server.description} max={300} save={(description) => edit({ description })} about="Aparece no convite." />
      <ImageField label="Ícone" shape="square" current={<ServerIcon server={server} className="size-16 text-xl" />} upload={(image) => api('PUT', `/api/servers/${id}/icon`, image)} remove={server.icon ? () => api('DELETE', `/api/servers/${id}/icon`) : null} />
      <ImageField label="Capa" shape="wide" current={cover} upload={(image) => api('PUT', `/api/servers/${id}/banner`, image)} remove={server.banner ? () => api('DELETE', `/api/servers/${id}/banner`) : null} />
      <Swatches label="Cor" value={server.color} change={(color) => void edit({ color }).catch((e: unknown) => toast(errorText(e)))} />
      <label className="block py-3"><span className="mb-2 block font-semibold">Canal de boas-vindas</span>
        <select className="field" value={server.welcome ?? ''} onChange={(e) => void edit({ welcome: e.target.value || null }).catch((error: unknown) => toast(errorText(error)))}>
          <option value="">Não avisar quando alguém entrar</option>
          {server.channels.filter((c) => c.kind === 'text').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <span className="mt-1.5 block text-sm text-suave">Cada pessoa nova aparece com uma mensagem ali.</span>
      </label>
      {isOwner(server) && (
        <Part title="Passar ou apagar">
          <div className="flex flex-wrap items-end gap-2 py-3">
            <label className="min-w-52 flex-1 text-sm text-suave">Novo dono
              <select className="field mt-2 text-base" value={heir} onChange={(e) => setHeir(e.target.value)}><option value="">Escolher pessoa</option>{members?.filter((m) => m.user.id !== me.id).map((m) => <option key={m.user.id} value={m.user.id}>{m.user.name}</option>)}</select>
            </label>
            <ActionButton className="btn" disabled={!heir} run={async () => {
              const name = members?.find((m) => m.user.id === heir)?.user.name;
              if (await confirmAction(`${name} vira dono de ${server.name} e só essa pessoa pode devolver.`, 'Passar o servidor')) await api('POST', `/api/servers/${id}/transfer`, { userId: heir });
            }}>Passar o servidor</ActionButton>
          </div>
          <ActionButton className="btn btn-danger" run={async () => {
            if (!(await confirmAction(`${server.name} some para todo mundo, com canais, mensagens e arquivos. Não tem volta.`, 'Apagar servidor'))) return;
            await api('DELETE', `/api/servers/${id}`);
            navigate('/');
          }}>Apagar servidor</ActionButton>
        </Part>
      )}
    </>
  );
}

function Channels({ id, first }: { id: string; first?: string }) {
  const server = useServer(id);
  const [kind, setKind] = useState<'text' | 'voice'>('text');
  const [name, setName] = useState('');
  const [section, setSection] = useState('');
  const [open, setOpen] = useState<string | null>(first ?? null);
  if (!server) return null;
  const sections = sectionsOf(server);
  const names = sections.map(([n]) => n).filter(Boolean);
  const create = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await api('POST', `/api/servers/${id}/channels`, { kind, name, section: section || (sections.find(([, list]) => list.some((c) => c.kind === kind))?.[0] ?? '') });
      setName('');
    } catch (error) {
      toast(errorText(error));
    }
  };
  // A ordem que vale é a da lista já agrupada por seção.
  const order = sections.flatMap(([, list]) => list);
  const move = async (channel: Channel, step: -1 | 1) => {
    const same = order.filter((c) => c.section === channel.section);
    const other = same[same.indexOf(channel) + step];
    if (!other) return;
    const ids = order.map((c) => (c === channel ? other.id : c === other ? channel.id : c.id));
    await api('PUT', `/api/servers/${id}/channels/order`, { ids });
  };
  return (
    <>
      <form onSubmit={create} className="cartao p-4 [&_.bg-lado]:bg-trilho">
        <Choice label="Canal novo" value={kind} options={[['text', 'Texto'], ['voice', 'Voz']]} change={setKind} />
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <label className="text-sm text-suave">Nome<input className="field mt-2 text-base" required maxLength={40} value={name} placeholder={kind === 'text' ? 'memes' : 'Sala 2'} onChange={(e) => setName(e.target.value)} /></label>
          <label className="text-sm text-suave">Seção<input className="field mt-2 text-base" list="sections" maxLength={30} value={section} placeholder={names[0] ?? 'Sem seção'} onChange={(e) => setSection(e.target.value)} /></label>
          <button className="btn btn-main">Criar canal</button>
        </div>
        <datalist id="sections">{names.map((n) => <option key={n} value={n} />)}</datalist>
      </form>
      {sections.map(([title, list]) => (
        <Part key={title} title={title || 'Sem seção'}>
          <ul>
            {list.map((c, i) => (
              <li key={c.id} className="border-b border-linha">
                <div className="flex min-h-14 items-center gap-1">
                  {c.kind === 'voice' ? <Sound className="size-5 text-fraco" /> : <Hash className="size-5 text-fraco" />}
                  <button type="button" aria-expanded={open === c.id} className="min-h-11 min-w-0 flex-1 truncate px-2 text-left font-semibold" onClick={() => setOpen(open === c.id ? null : c.id)}>{c.name}{c.locked && <Lock aria-label="privado" className="ml-2 inline size-3.5 text-fraco" />}</button>
                  <ActionButton className="btn-icon disabled:opacity-30" aria-label={`Subir ${c.name}`} disabled={i === 0} run={() => move(c, -1)}><Up /></ActionButton>
                  <ActionButton className="btn-icon disabled:opacity-30" aria-label={`Descer ${c.name}`} disabled={i === list.length - 1} run={() => move(c, 1)}><Down /></ActionButton>
                  <ActionButton className="btn-icon" aria-label={`Apagar ${c.name}`} run={async () => {
                    if (await confirmAction(`O canal ${c.name} some com todas as mensagens e arquivos.`, 'Apagar canal')) await api('DELETE', `/api/channels/${c.id}`);
                  }}><Trash className="size-[18px]" /></ActionButton>
                </div>
                {open === c.id && (
                  <div className="pb-4 pl-8">
                    <SaveField label="Nome" value={c.name} max={40} save={(value) => api('PATCH', `/api/channels/${c.id}`, { name: value })} />
                    <SaveField label="Assunto" value={c.topic} max={200} save={(topic) => api('PATCH', `/api/channels/${c.id}`, { topic })} about="Aparece no topo do canal." />
                    <SaveField label="Seção" value={c.section} max={30} save={(value) => api('PATCH', `/api/channels/${c.id}`, { section: value })} />
                    <Rules server={server} channel={c} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Part>
      ))}
    </>
  );
}

const WAITS: [number, string][] = [[0, 'Desligado'], [5, '5 segundos'], [10, '10 segundos'], [30, '30 segundos'], [60, '1 minuto'], [300, '5 minutos'], [900, '15 minutos'], [3600, '1 hora'], [21600, '6 horas']];

/** Quem entra no canal e o ritmo dele. */
function Rules({ server, channel: c }: { server: ServerInfo; channel: Channel }) {
  const save = (patch: Partial<Channel>) => void api('PATCH', `/api/channels/${c.id}`, patch).catch((e: unknown) => toast(errorText(e)));
  return (
    <>
      {c.kind === 'text' ? (
        <label className="block py-3"><span className="mb-2 block font-semibold">Modo lento</span>
          <select className="field" value={c.slowmode} onChange={(e) => save({ slowmode: Number(e.target.value) })}>{WAITS.map(([s, name]) => <option key={s} value={s}>{name}</option>)}</select>
          <span className="mt-1.5 block text-sm text-suave">Quanto cada pessoa espera entre uma mensagem e outra. Quem cuida das mensagens não espera.</span>
        </label>
      ) : (
        <label className="block py-3"><span className="mb-2 block font-semibold">Quantas pessoas cabem</span>
          <select className="field" value={c.userLimit} onChange={(e) => save({ userLimit: Number(e.target.value) })}><option value={0}>Sem limite próprio, até {MAX_PEERS}</option>{Array.from({ length: MAX_PEERS - 1 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n === 1 ? '1 pessoa' : `${n} pessoas`}</option>)}</select>
        </label>
      )}
      <Switch label="Canal privado" about="Só entra quem tem um dos cargos marcados, e quem cuida dos canais." on={c.locked} change={(locked) => save({ locked })} />
      {c.locked && (server.roles.length === 0 ? <p className="py-3 text-sm text-suave">Este servidor ainda não tem cargos. Crie um em Cargos e volte aqui.</p> : (
        <fieldset className="py-3"><legend className="mb-2 font-semibold">Quem entra</legend>
          <div className="flex flex-wrap gap-2">{server.roles.map((r) => {
            const on = c.roleIds.includes(r.id);
            return <button key={r.id} type="button" aria-pressed={on} onClick={() => save({ roleIds: on ? c.roleIds.filter((x) => x !== r.id) : [...c.roleIds, r.id] })} className={`flex min-h-11 items-center gap-2 rounded-md border px-3 text-sm font-semibold transition-colors md:min-h-9 ${on ? 'border-transparent bg-s2' : 'border-linha text-suave hover:border-borda'}`}><span className={`size-3 rounded-full ${on ? '' : 'opacity-40'}`} style={{ background: r.color }} />{r.name}</button>;
          })}</div>
        </fieldset>
      ))}
    </>
  );
}

function Emojis({ id }: { id: string }) {
  const server = useServer(id);
  const [name, setName] = useState('');
  const [picture, setPicture] = useState<{ blob: Blob; url: string } | null>(null);
  if (!server) return null;
  const allowed = can(server, 'server');
  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (!picture) return;
    if (!EMOJI_NAME.test(name)) return toast('O nome usa de 2 a 24 letras minúsculas sem acento, números e _.');
    try {
      await api('PUT', `/api/servers/${id}/emojis/${name}`, picture.blob);
      setName('');
      setPicture(null);
    } catch (error) {
      toast(errorText(error));
    }
  };
  return (
    <>
      <p className="text-suave">Emojis só deste servidor. Para usar, escreva <code className="rounded-sm bg-lado px-1.5 py-0.5 font-mono text-sm text-papel">:nome:</code> ou escolha no botão de emojis.</p>
      {allowed && (
        <form onSubmit={add} className="cartao mt-4 flex flex-wrap items-end gap-3 p-4">
          <label className="relative grid size-16 cursor-pointer place-items-center overflow-hidden rounded-lg bg-s1 text-suave transition-colors hover:bg-s2 has-focus-visible:outline-2" title="Escolher imagem">
            {picture ? <img src={picture.url} alt="" className="size-12 object-contain" /> : <Smile />}
            <input type="file" accept="image/*" aria-label="Imagem do emoji" className="absolute inset-0 cursor-pointer opacity-0" onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              try {
                // GIF pequeno vai como está, para continuar mexendo.
                const blob = file.type === 'image/gif' && file.size <= 256 * 1024 ? file : await cropImage(file, 128, 128);
                setPicture({ blob, url: URL.createObjectURL(blob) });
                if (!name) setName(file.name.replace(/\.[^.]+$/, '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24));
              } catch (error) {
                toast(errorText(error));
              }
            }} />
          </label>
          <label className="min-w-40 flex-1 text-sm text-suave">Nome<input className="field mt-2 font-mono text-base" value={name} maxLength={24} placeholder="gato_bravo" autoCapitalize="none" autoComplete="off" spellCheck={false} onChange={(e) => setName(e.target.value.toLowerCase())} /></label>
          <button className="btn btn-main" disabled={!picture}>Adicionar</button>
        </form>
      )}
      <p className="mt-6 mb-2 text-sm font-semibold text-fraco">{server.emojis.length} de {MAX_EMOJIS}</p>
      {server.emojis.length === 0 && <Terminal>nenhum emoji ainda</Terminal>}
      <ul className="grid gap-2 sm:grid-cols-2">{server.emojis.map((e) => (
        <li key={e.id} className="cartao flex min-h-14 items-center gap-3 pr-1 pl-3"><img src={e.url} alt="" className="size-8 object-contain" /><span className="min-w-0 flex-1 truncate font-mono text-sm">:{e.name}:</span>
          {allowed && <ActionButton className="btn-icon" aria-label={`Apagar :${e.name}:`} run={async () => (await confirmAction(`:${e.name}: vira texto nas mensagens antigas.`, 'Apagar emoji')) && api('DELETE', `/api/emojis/${e.id}`)}><Trash className="size-[18px]" /></ActionButton>}</li>
      ))}</ul>
    </>
  );
}

function Audit({ id }: { id: string }) {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  useEffect(() => {
    api<{ entries: AuditEntry[] }>('GET', `/api/servers/${id}/audit`).then((r) => setEntries(r.entries), (e: unknown) => toast(errorText(e)));
  }, [id]);
  return (
    <>
      <p className="text-suave">O que quem cuida do servidor fez por aqui.</p>
      {entries?.length === 0 && <Terminal>nada mudou ainda</Terminal>}
      <ul className="mt-4">{entries?.map((e) => (
        <li key={e.id} className="flex min-h-15 items-center gap-3 border-b border-linha py-2">{e.user ? <Avatar user={e.user} className="size-9 text-xs" /> : <span className="size-9 shrink-0 rounded-full bg-s2" />}<p className="min-w-0"><b>{e.user?.name ?? 'Conta apagada'}</b> <span className="[overflow-wrap:anywhere] text-suave">{e.text}</span><time className="block font-mono text-xs text-fraco">{full(e.createdAt)}</time></p></li>
      ))}</ul>
    </>
  );
}

const PERM_NAMES: [keyof typeof PERMS, string, string][] = [
  ['server', 'Editar o servidor', 'Nome, ícone, capa, cor, emojis, convite e registro.'],
  ['channels', 'Cuidar dos canais', 'Criar, editar, ordenar e apagar.'],
  ['members', 'Cuidar das pessoas', 'Expulsar, banir, castigo, apelidos e voz. Menos o dono e quem também tem essa permissão.'],
  ['messages', 'Cuidar das mensagens', 'Apagar e fixar mensagens de qualquer pessoa, sem modo lento.'],
];

function Roles({ id }: { id: string }) {
  const server = useServer(id);
  const [open, setOpen] = useState<string | null>(null);
  if (!server) return null;
  const create = async () => {
    const role = await api<{ id: string }>('POST', `/api/servers/${id}/roles`, { name: 'Cargo novo', color: COLORS[server.roles.length % COLORS.length], perms: 0 });
    setOpen(role.id);
  };
  const edit = (role: Role, patch: Partial<Role>) => api('PATCH', `/api/roles/${role.id}`, patch);
  return (
    <>
      <p className="text-suave">O cargo dá cor ao nome, agrupa a pessoa na lista e libera o que ela pode fazer. Só você, que é dono, cria e entrega cargos.</p>
      <ActionButton className="btn btn-main my-4" run={create}>Criar cargo</ActionButton>
      {server.roles.length === 0 && <Terminal>nenhum cargo ainda</Terminal>}
      <ul>
        {server.roles.map((r) => (
          <li key={r.id} className="border-b border-linha">
            <button type="button" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)} className="flex min-h-14 w-full items-center gap-3 text-left font-semibold"><span className="size-4 rounded-full" style={{ background: r.color }} />{r.name}<Down className={`ml-auto size-4 text-suave transition-transform ${open === r.id ? 'rotate-180' : ''}`} /></button>
            {open === r.id && (
              <div className="pb-5 pl-7">
                <SaveField label="Nome" value={r.name} max={30} save={(name) => edit(r, { name })} />
                <Swatches label="Cor" value={r.color} change={(color) => void edit(r, { color }).catch((e: unknown) => toast(errorText(e)))} />
                {PERM_NAMES.map(([key, name, about]) => <Switch key={key} label={name} about={about} on={(r.perms & PERMS[key]) !== 0} change={(on) => void edit(r, { perms: on ? r.perms | PERMS[key] : r.perms & ~PERMS[key] }).catch((e: unknown) => toast(errorText(e)))} />)}
                <ActionButton className="btn btn-danger mt-4" run={async () => (await confirmAction(`Quem tem o cargo ${r.name} fica sem ele.`, 'Apagar cargo')) && api('DELETE', `/api/roles/${r.id}`)}>Apagar cargo</ActionButton>
              </div>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

function PeoplePage({ id }: { id: string }) {
  const server = useServer(id);
  const members = useStore(app, (s) => s.members[id]) ?? [];
  const [text, setText] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [banned, setBanned] = useState<PublicUser[]>([]);
  const allowed = server ? can(server, 'members') : false;
  const count = members.length;
  useEffect(() => {
    if (allowed) api<{ users: PublicUser[] }>('GET', `/api/servers/${id}/bans`).then((r) => setBanned(r.users), (e: unknown) => toast(errorText(e)));
  }, [id, allowed, count]);
  if (!server) return null;
  return (
    <>
      <input className="field" aria-label="Procurar pessoa" placeholder="Procurar pessoa" value={text} onChange={(e) => setText(e.target.value)} />
      <ul className="mt-3">
        {members.filter((m) => m.user.name.toLowerCase().includes(text.toLowerCase())).map((m) => (
          <li key={m.user.id} className="border-b border-linha">
            <button type="button" aria-expanded={open === m.user.id} className="flex min-h-16 w-full items-center gap-3 text-left" onClick={() => setOpen(open === m.user.id ? null : m.user.id)}>
              <Avatar user={m.user} presence={m.presence} /><span className="min-w-0 flex-1"><b className="flex items-center gap-2 truncate">{m.user.name}{server.ownerId === m.user.id && <Crown className="size-4 text-suave" />}</b><span className="block truncate text-sm text-suave">{server.ownerId === m.user.id ? 'Dono' : server.roles.filter((r) => m.roleIds.includes(r.id)).map((r) => r.name).join(', ') || `Entrou em ${new Intl.DateTimeFormat('pt-BR').format(m.joinedAt)}`}</span></span>
            </button>
            {open === m.user.id && <div className="pb-4 pl-13"><InServer server={server} user={m.user} /><button type="button" className="btn btn-sm mt-3" onClick={() => openPanel({ name: 'profile', userId: m.user.id })}>Ver perfil</button></div>}
          </li>
        ))}
      </ul>
      {banned.length > 0 && (
        <Part title="Banidos"><ul>{banned.map((u) => <li key={u.id} className="flex min-h-14 items-center gap-3 border-b border-linha"><Avatar user={u} className="size-9 text-xs" /><span className="flex-1 truncate font-semibold">{u.name}</span><ActionButton run={async () => {
          await api('DELETE', `/api/servers/${id}/bans/${u.id}`);
          setBanned((l) => l.filter((x) => x.id !== u.id));
        }}>Perdoar</ActionButton></li>)}</ul></Part>
      )}
    </>
  );
}

function Invites({ id }: { id: string }) {
  const server = useServer(id);
  const members = useStore(app, (s) => s.members[id]);
  const friends = useStore(app, (s) => s.friends.friends);
  const [sent, setSent] = useState<string[]>([]);
  const code = useCode(server?.code ?? '');
  if (!server) return null;
  const inside = new Set(members?.map((m) => m.user.id));
  const outside = friends.filter((f) => !inside.has(f.id));
  return (
    <>
      <div className="cartao p-5">
        <p className="font-mono text-4xl font-medium tracking-[-0.03em] select-all">{code}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <CopyButton className="btn btn-main" text={serverLink(server.code)} label="Copiar link" />
          <CopyButton className="btn" text={server.code} label="Copiar código" />
          {can(server, 'server') && <ActionButton className="btn" run={async () => (await confirmAction('O convite atual para de funcionar. Quem já entrou continua.', 'Gerar convite novo')) && api('POST', `/api/servers/${id}/code`)}>Gerar convite novo</ActionButton>}
        </div>
      </div>
      <div className="mt-6"><NameForm label="Convidar por nome" button="Convidar" submit={async (name) => {
        const { user, friendRequested } = await api<{ user: PublicUser; friendRequested: boolean }>('POST', `/api/servers/${id}/invites`, { name });
        return friendRequested ? `Convite e pedido de amizade enviados para ${user.name}.` : `Convite enviado para ${user.name}.`;
      }} /></div>
      {outside.length > 0 && <ul className="mt-4 border-t border-linha">{outside.map((f) => (
        <li key={f.id} className="flex min-h-14 items-center gap-3 border-b border-linha"><Avatar user={f} presence={f.presence} className="size-9 text-xs" /><span className="flex-1 truncate font-semibold">{f.name}</span>
          <ActionButton aria-label={`Convidar ${f.name}`} run={async () => {
            await api('POST', `/api/servers/${id}/invites`, { userId: f.id });
            setSent((l) => [...l, f.id]);
          }}>{sent.includes(f.id) ? 'Enviado' : 'Convidar'}</ActionButton></li>
      ))}</ul>}
    </>
  );
}

function Notices({ id }: { id: string }) {
  const server = useServer(id);
  if (!server) return null;
  const about: Record<NotifyLevel, string> = { all: 'Som e aviso a cada mensagem nova.', mentions: 'Só quando alguém citar @você ou @todos.', none: 'Nenhum som nem aviso. As novidades continuam marcadas na lista.' };
  return (
    <>
      <Choice label="Me avisar de" value={server.notify} options={[['all', 'Tudo'], ['mentions', 'Só quando me citarem'], ['none', 'Nada']]} change={(level) => void api('PUT', `/api/servers/${id}/notify`, { level }).catch((e: unknown) => toast(errorText(e)))} />
      <p className="text-suave">{about[server.notify]}</p>
      <p className="mt-6 text-sm text-suave">Para calar um canal só, clique nele com o botão direito e escolha Silenciar canal.</p>
    </>
  );
}
