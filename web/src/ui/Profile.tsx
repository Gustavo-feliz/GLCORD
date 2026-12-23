import { useEffect, useState } from 'react';
import type { Profile, PublicUser, ServerInfo } from '../../../shared/types.ts';
import { api, errorText } from '../lib/api.ts';
import { app, confirmAction, openDm, openPanel, toast } from '../lib/app.ts';
import { can, isOwner, nameIn, ringPerson } from '../lib/rooms.ts';
import { navigate, parseRoute, usePath } from '../lib/router.ts';
import { useStore } from '../lib/store.ts';
import { full } from '../lib/time.ts';
import { changeNickname, removeMember, TIMEOUTS } from '../shell/menus.tsx';
import { ActionButton, Avatar, Dialog, Menu, presenceText, ServerIcon } from './parts.tsx';

export function ProfileCard({ profile: p }: { profile: Profile }) {
  return (
    <div className="[--fundo:var(--color-lado)]">
      {p.banner ? <img src={p.banner} alt="" className="h-28 w-full object-cover" /> : <div className="h-28" style={{ background: p.color }} />}
      <div className="flow-root bg-lado px-5 pb-5">
        <span className="relative -mt-11 block w-fit rounded-full border-6 border-lado bg-lado"><Avatar user={p} presence={p.presence} big className="block! size-20 text-2xl" /></span>
        <h2 className="mt-2 text-2xl font-extrabold break-words">{p.name}</h2>
        <p className="text-sm text-suave">{p.statusText || presenceText[p.presence]}</p>
        {p.bio && <p className="mt-3 [overflow-wrap:anywhere] whitespace-pre-wrap">{p.bio}</p>}
      </div>
    </div>
  );
}

export function ProfileDialog({ userId }: { userId: string }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState('');
  const friends = useStore(app, (s) => s.friends);
  const route = parseRoute(usePath());
  const server = useStore(app, (s) => (route.page === 'server' ? s.servers.find((x) => x.id === route.id) : undefined));
  const close = () => openPanel(null);
  // Refaz ao mudar a amizade ou o bloqueio.
  useEffect(() => {
    let live = true;
    api<Profile>('GET', `/api/users/${userId}`).then((p) => live && setProfile(p), (e: unknown) => live && setError(errorText(e)));
    return () => void (live = false);
  }, [userId, friends]);
  if (error) return <Dialog title="Perfil" onClose={close}><p>{error}</p></Dialog>;
  if (!profile) return null;
  const p = profile;
  const act = (run: () => Promise<unknown>) => async () => {
    await run();
  };
  return (
    <Dialog title="Perfil" onClose={close} bare>
      <ProfileCard profile={p} />
      <div className="grid gap-5 p-5">
        {p.relation !== 'me' && (
          <div className="flex flex-wrap gap-2">
            {!p.blocked && <ActionButton className="btn btn-main" run={async () => {
              const path = await openDm(p.id);
              close();
              navigate(path);
            }}>Mandar mensagem</ActionButton>}
            {p.relation === 'friends' && <ActionButton className="btn" run={async () => (close(), await ringPerson(p.id))}>Ligar</ActionButton>}
            {!p.blocked && p.relation === 'none' && <ActionButton className="btn" run={act(() => api('POST', '/api/friends', { userId: p.id }))}>Adicionar amigo</ActionButton>}
            {p.relation === 'incoming' && <ActionButton className="btn" run={act(() => api('POST', '/api/friends', { userId: p.id }))}>Aceitar amizade</ActionButton>}
            {p.relation === 'outgoing' && <ActionButton className="btn" run={act(() => api('DELETE', `/api/friends/${p.id}`))}>Cancelar pedido</ActionButton>}
            {p.blocked ? <ActionButton className="btn" run={act(() => api('DELETE', `/api/blocks/${p.id}`))}>Desbloquear</ActionButton>
              : <ActionButton className="btn" run={async () => (await confirmAction(`${p.name} não vai mais te achar, te chamar nem falar com você no particular.`, 'Bloquear')) && api('PUT', `/api/blocks/${p.id}`)}>Bloquear</ActionButton>}
          </div>
        )}
        {server && <InServer server={server} user={p} />}
        {p.servers.length > 0 && (
          <section>
            <h3 className="mb-2 text-sm font-semibold text-suave">Servidores em comum</h3>
            <ul className="flex flex-wrap gap-2">{p.servers.map((s) => <li key={s.id}><button type="button" className="flex min-h-11 items-center gap-2.5 rounded-md bg-s1 py-1 pr-3 pl-1.5 text-sm font-semibold transition-colors hover:bg-s2" onClick={() => (close(), navigate(`/s/${s.id}`))}><ServerIcon server={s} className="size-8 text-xs" />{s.name}</button></li>)}</ul>
          </section>
        )}
        {p.createdAt > 0 && <p className="text-sm text-fraco">No GLCORD desde {new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long' }).format(p.createdAt)}</p>}
      </div>
    </Dialog>
  );
}

/** Apelido, cargos e moderação, quando o perfil é aberto dentro de um servidor. */
export function InServer({ server, user }: { server: ServerInfo; user: PublicUser }) {
  const member = useStore(app, (s) => s.members[server.id]?.find((m) => m.user.id === user.id));
  const me = useStore(app, (s) => s.me)!;
  if (!member) return null;
  const owner = isOwner(server);
  const mine = user.id === me.id;
  const has = server.roles.filter((r) => member.roleIds.includes(r.id));
  const manage = can(server, 'members') && !mine && user.id !== server.ownerId;
  if (has.length === 0 && !member.nickname && !mine && !manage && !(owner && server.roles.length > 0)) return null;
  const set = async (roleIds: string[]) => api('PUT', `/api/servers/${server.id}/members/${user.id}/roles`, { roleIds }).catch((e: unknown) => toast(errorText(e)));
  const jail = (timeoutMinutes: number) => api('PATCH', `/api/servers/${server.id}/members/${user.id}`, { timeoutMinutes }).catch((e: unknown) => toast(errorText(e)));
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold text-suave">Em {server.name}</h3>
      {(member.nickname || mine || manage) && (
        <p className="mb-3 flex items-center gap-2"><span className="min-w-0 flex-1 truncate">{member.nickname ? <>Apelido: <b>{nameIn(server.id, user)}</b></> : <span className="text-suave">Sem apelido aqui</span>}</span>{(mine || manage) && <button type="button" className="btn btn-sm" onClick={() => void changeNickname(server, user)}>{member.nickname ? 'Mudar apelido' : 'Dar apelido'}</button>}</p>
      )}
      <div className="flex flex-wrap gap-2">
        {(owner ? server.roles : has).map((r) => {
          const on = member.roleIds.includes(r.id);
          return (
            <button key={r.id} type="button" disabled={!owner} aria-pressed={on} onClick={() => void set(on ? member.roleIds.filter((x) => x !== r.id) : [...member.roleIds, r.id])}
              className={`flex min-h-11 items-center gap-2 rounded-md border px-3 text-sm font-semibold transition-colors md:min-h-9 ${on ? 'border-transparent bg-s2' : 'border-linha text-suave hover:border-borda'}`}>
              <span className={`size-3 rounded-full ${on ? '' : 'opacity-40'}`} style={{ background: r.color }} />{r.name}
            </button>
          );
        })}
      </div>
      {member.timeoutUntil > 0 && <p className="mt-3 text-sm text-suave">De castigo até {full(member.timeoutUntil)}.</p>}
      {manage && (
        <div className="mt-3 flex flex-wrap gap-2">
          {member.timeoutUntil > 0 ? <ActionButton run={() => jail(0)}>Tirar do castigo</ActionButton>
            : <Menu label="Colocar de castigo" align="left" triggerClass="btn btn-sm" trigger="Castigo">{(close) => TIMEOUTS.map(([minutes, label]) => <button key={minutes} type="button" className="item" onClick={() => (close(), void jail(minutes))}>{label}</button>)}</Menu>}
          <ActionButton run={() => removeMember(server, user, false)}>Expulsar</ActionButton>
          <ActionButton className="btn btn-sm btn-danger" run={() => removeMember(server, user, true)}>Banir</ActionButton>
        </div>
      )}
    </section>
  );
}
