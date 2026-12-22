import { useState } from 'react';
import type { CallDetails, PeerInfo, PublicUser } from '../../../shared/types.ts';
import { api } from '../lib/api.ts';
import { app } from '../lib/app.ts';
import { callLink } from '../lib/router.ts';
import { useStore } from '../lib/store.ts';
import { PresenceMark } from '../screens/Home.tsx';
import { ActionButton, Avatar, CopyButton, NameForm, Terminal } from './parts.tsx';

/** Os três caminhos para chamar alguém: amigo da lista, nome ou código/link. */
export function InvitePanel({ call, peers, showCode = false }: { call: CallDetails; peers: PeerInfo[]; showCode?: boolean }) {
  const friends = useStore(app, (s) => s.friends.friends);
  const [invited, setInvited] = useState<string[]>([]);
  const inside = new Set(peers.map((p) => p.user.id));
  const rank = { online: 0, 'in-call': 1, offline: 2 };
  const sorted = [...friends].sort((a, b) => rank[a.presence] - rank[b.presence]);
  const byName = async (name: string) => {
    const { friendRequested, user } = await api<{ friendRequested: boolean; user: PublicUser }>('POST', `/api/calls/${call.id}/invites`, { name });
    setInvited((l) => [...l, user.id]);
    return friendRequested ? `Convite e pedido de amizade enviados para ${user.name}.` : `Convite enviado para ${user.name}.`;
  };
  return (
    <div className="grid gap-6">
      {showCode && (
        <div>
          <p className="font-mono text-3xl font-medium tracking-[-0.02em] select-all">{call.code}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <CopyButton text={call.code} label="Copiar código" />
            <CopyButton text={callLink(call.code)} label="Copiar link" />
          </div>
        </div>
      )}
      <NameForm label="Convidar por nome" button="Convidar" submit={byName} />
      {friends.length === 0 ? <Terminal>sua lista de amigos está vazia</Terminal> : (
        <ul className="max-h-72 overflow-y-auto border-t border-linha">
          {sorted.map((f) => (
            <li key={f.id} className="flex min-h-14 items-center gap-3 border-b border-linha">
              <Avatar user={f} className="size-9 text-xs" />
              <span className="min-w-0 flex-1 truncate font-semibold">{f.name}</span>
              {inside.has(f.id) ? <span className="font-mono text-[13px] text-suave">na chamada</span> : (
                <>
                  <span className="hidden min-[360px]:block"><PresenceMark presence={f.presence} /></span>
                  <ActionButton aria-label={`Convidar ${f.name}`} run={async () => {
                    await api('POST', `/api/calls/${call.id}/invites`, { userId: f.id });
                    setInvited((l) => [...l, f.id]);
                  }}>{invited.includes(f.id) ? 'Chamar de novo' : 'Convidar'}</ActionButton>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
