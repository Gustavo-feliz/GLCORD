import type { CallDetails } from '../../../shared/types.ts';
import { api } from '../lib/api.ts';
import { app } from '../lib/app.ts';
import { enterVoice } from '../lib/rooms.ts';
import { navigate, roomPath, usePath } from '../lib/router.ts';
import { ring } from '../lib/sound.ts';
import { useStore } from '../lib/store.ts';
import { ActionButton, Avatar, ServerIcon } from './parts.tsx';

/** Convites (e pedidos de amizade novos) aparecem aqui, em qualquer tela, até a pessoa responder. */
export function InviteCards() {
  const invites = useStore(app, (s) => s.invites);
  const home = usePath() === '/';
  const requests = useStore(app, (s) => (home ? [] : s.friends.incoming.filter((u) => s.freshRequests.includes(u.id))));
  const servers = useStore(app, (s) => s.serverInvites);
  if (invites.length + requests.length + servers.length === 0) return null;
  return (
    <section aria-label="Convites" className="fixed inset-x-3 top-3 z-40 ml-auto grid max-w-sm gap-2 sm:right-5 sm:left-auto sm:w-96" role="alert">
      {invites.slice(0, 3).map((i) => (
        <div key={i.id} className="surge rounded-lg bg-trilho p-4 [--fundo:var(--color-trilho)] [box-shadow:var(--shadow-alto),0_0_0_2px_var(--color-coral)]">
          <div className="flex items-center gap-3">
            <Avatar user={i.from} />
            <p className="min-w-0 flex-1"><b className="break-words">{i.from.name}</b> te chamou<span className="block truncate font-mono text-[13px] text-suave">{i.kind === 'dm' ? 'na conversa de vocês' : (i.label ?? i.code)}</span></p>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <ActionButton className="btn btn-main" run={async () => {
              ring.stop();
              const room = await api<CallDetails>('POST', `/api/invites/${i.id}/accept`);
              // Ligação direta: atender já entra na voz. Chamada por código passa pela tela de teste.
              if (room.kind === 'dm') await enterVoice(room.id);
              else navigate(roomPath(room));
            }}>Entrar</ActionButton>
            <ActionButton className="btn" run={() => (ring.stop(), api('POST', `/api/invites/${i.id}/decline`))}>Agora não</ActionButton>
          </div>
        </div>
      ))}
      {invites.length > 3 && <p className="justify-self-end font-mono text-[13px] text-suave">+{invites.length - 3} convites</p>}
      {servers.slice(0, 2).map((i) => (
        <div key={i.id} className="surge rounded-lg bg-trilho p-4 [--fundo:var(--color-trilho)] [box-shadow:var(--shadow-alto),0_0_0_2px_var(--color-coral)]">
          <div className="flex items-center gap-3"><ServerIcon server={i.server} /><p className="min-w-0"><b className="break-words">{i.from.name}</b> te convidou para <b className="break-words">{i.server.name}</b><span className="block text-sm text-suave">{i.server.members === 1 ? '1 pessoa' : `${i.server.members} pessoas`}</span></p></div>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <ActionButton className="btn btn-main" run={async () => navigate(`/s/${(await api<{ id: string }>('POST', `/api/server-invites/${i.id}/accept`)).id}`)}>Entrar no servidor</ActionButton>
            <ActionButton className="btn" run={() => api('POST', `/api/server-invites/${i.id}/decline`)}>Recusar</ActionButton>
          </div>
        </div>
      ))}
      {requests.map((u) => (
        <div key={u.id} className="surge rounded-lg bg-trilho p-4 [box-shadow:var(--shadow-alto),0_0_0_1px_var(--color-linha)]">
          <div className="flex items-center gap-3"><Avatar user={u} /><p className="min-w-0"><b className="break-words">{u.name}</b> quer ser seu amigo</p></div>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <ActionButton className="btn btn-main" run={() => api('POST', '/api/friends', { userId: u.id })}>Aceitar</ActionButton>
            <ActionButton className="btn" run={() => api('DELETE', `/api/friends/${u.id}`)}>Recusar</ActionButton>
          </div>
        </div>
      ))}
    </section>
  );
}
