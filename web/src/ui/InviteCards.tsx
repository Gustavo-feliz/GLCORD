import type { CallDetails } from '../../../shared/types.ts';
import { api } from '../lib/api.ts';
import { app } from '../lib/app.ts';
import { callPath, navigate, usePath } from '../lib/router.ts';
import { ring } from '../lib/sound.ts';
import { useStore } from '../lib/store.ts';
import { ActionButton, Avatar } from './parts.tsx';

/** Convites (e pedidos de amizade novos) aparecem aqui, em qualquer tela, até a pessoa responder. */
export function InviteCards() {
  const invites = useStore(app, (s) => s.invites);
  const home = usePath() === '/';
  const requests = useStore(app, (s) => (home ? [] : s.friends.incoming.filter((u) => s.freshRequests.includes(u.id))));
  if (invites.length + requests.length === 0) return null;
  return (
    <section aria-label="Convites" className="fixed inset-x-3 top-3 z-40 ml-auto grid max-w-sm gap-2 sm:right-5 sm:left-auto sm:w-96" role="alert">
      {invites.slice(0, 3).map((i) => (
        <div key={i.id} className="surge rounded-lg border-2 border-coral bg-s1 p-4">
          <div className="flex items-center gap-3">
            <Avatar user={i.from} />
            <p className="min-w-0 flex-1"><b className="break-words">{i.from.name}</b> te chamou<span className="block truncate font-mono text-[13px] text-suave">{i.label ?? i.code}</span></p>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <ActionButton className="btn btn-main" run={async () => {
              ring.stop();
              navigate(callPath((await api<CallDetails>('POST', `/api/invites/${i.id}/accept`)).code));
            }}>Entrar</ActionButton>
            <ActionButton className="btn" run={() => (ring.stop(), api('POST', `/api/invites/${i.id}/decline`))}>Agora não</ActionButton>
          </div>
        </div>
      ))}
      {invites.length > 3 && <p className="justify-self-end font-mono text-[13px] text-suave">+{invites.length - 3} convites</p>}
      {requests.map((u) => (
        <div key={u.id} className="surge rounded-lg border border-coral bg-s1 p-4">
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
