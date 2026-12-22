import { lazy, Suspense, useEffect } from 'react';
import { normalizeCode } from '../../shared/constants.ts';
import { call } from './call/engine.ts';
import './chat/store.ts';
import { app, start } from './lib/app.ts';
import { navigate, usePath } from './lib/router.ts';
import { useStore } from './lib/store.ts';
import { Enter } from './screens/Enter.tsx';
import { Home } from './screens/Home.tsx';
import { Lobby } from './screens/Lobby.tsx';
import { InviteCards } from './ui/InviteCards.tsx';
import { Logo } from './ui/Logo.tsx';
import { ConfirmDialog, Terminal, Toasts } from './ui/parts.tsx';

const CallRoom = lazy(() => import('./screens/CallRoom.tsx'));

export function App() {
  const path = usePath();
  const status = useStore(app, (s) => s.status);
  const inCode = useStore(call, (s) => (s.phase === 'in' ? s.call!.code : null));
  const code = path.startsWith('/c/') ? normalizeCode(path) : null;
  const unknown = path !== '/' && !code;
  useEffect(() => {
    if (unknown) navigate('/', true);
  }, [unknown]);

  if (!window.isSecureContext) {
    return <Notice>Abra este site pelo endereço que começa com https://. Sem isso o navegador não libera microfone, câmera e tela.</Notice>;
  }
  if (status === 'loading') return <Notice>conectando</Notice>;
  if (status === 'offline') return <Notice action={start}>o servidor não respondeu. Ele está ligado?</Notice>;
  return (
    <>
      {status === 'out' ? <Enter code={code} />
        : !code ? <Home />
        : code === inCode ? <Suspense fallback={<Notice>abrindo a chamada</Notice>}><CallRoom /></Suspense>
        : <Lobby key={code} code={code} />}
      {status === 'in' && <InviteCards />}
      <Toasts />
      <ConfirmDialog />
    </>
  );
}

function Notice({ children, action }: { children: string; action?: () => void }) {
  return (
    <main className="mx-auto flex min-h-(--tela) max-w-lg flex-col items-start justify-center gap-4 p-6">
      <Logo />
      <Terminal>{children}</Terminal>
      {action && <button type="button" className="btn" onClick={action}>Tentar de novo</button>}
    </main>
  );
}

