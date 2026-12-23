import { useEffect } from 'react';
import type { CSSProperties } from 'react';
import { call, canSetVolume, engine, isMe } from '../call/engine.ts';
import { api } from '../lib/api.ts';
import { app, confirmAction, openPanel } from '../lib/app.ts';
import { useStore } from '../lib/store.ts';
import { DevicePicker } from '../ui/DevicePicker.tsx';
import { ActionButton, Dialog } from '../ui/parts.tsx';

export function PersonDialog({ peerId, onClose }: { peerId: string; onClose: () => void }) {
  const peer = useStore(call, (s) => s.peers.find((p) => p.peerId === peerId));
  const details = useStore(call, (s) => s.call);
  const { friends, incoming, outgoing } = useStore(app, (s) => s.friends);
  const gone = !peer || !details;
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  if (gone) return null;
  const { user } = peer;
  if (isMe(peer)) return <Dialog title="Seus dispositivos" onClose={onClose}><DevicePicker /></Dialog>;

  const has = (list: { id: string }[]) => list.some((u) => u.id === user.id);
  const add = () => api('POST', '/api/friends', { userId: user.id });
  return (
    <Dialog title={user.name} onClose={onClose}>
      <div className="grid gap-5">
        <Volume id={user.id} label="Volume da voz" />
        {peer.screen && <Volume id={`${user.id}:tela`} label="Volume da tela" />}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" onClick={() => (onClose(), openPanel({ name: 'profile', userId: user.id }))}>Ver perfil</button>
          {has(friends) ? null
            : has(outgoing) ? <button type="button" className="btn" disabled>Pedido enviado</button>
            : <ActionButton className="btn" run={add}>{has(incoming) ? 'Aceitar amizade' : 'Adicionar amigo'}</ActionButton>}
          {details.isOwner && (
            <ActionButton className="btn" run={async () => {
              onClose();
              if (await confirmAction(`${user.name} sai da chamada e perde o acesso ao chat.`, 'Remover')) await api('DELETE', `/api/calls/${details.id}/members/${user.id}`);
            }}>Remover da chamada</ActionButton>
          )}
        </div>
      </div>
    </Dialog>
  );
}

export function Volume({ id, label, value: fixed }: { id: string; label: string; value?: number }) {
  const saved = useStore(call, (s) => s.volumes[id] ?? 1);
  const value = fixed ?? saved;
  if (!canSetVolume) {
    return <button type="button" className="btn" aria-pressed={value === 0} onClick={() => engine.setVolume(id, value === 0 ? 1 : 0)}>{value === 0 ? 'Voltar a ouvir' : 'Silenciar para mim'}</button>;
  }
  return (
    <label className="block text-sm text-suave">
      <span className="flex justify-between">{label}<span className="font-mono text-papel">{Math.round(value * 100)}%</span></span>
      <input type="range" min={0} max={1} step={0.05} value={value} style={{ '--cheio': `${value * 100}%` } as CSSProperties} onChange={(e) => engine.setVolume(id, Number(e.target.value))} />
    </label>
  );
}
