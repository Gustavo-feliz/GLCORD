import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { normalizeCode, normalizeServerCode } from '../../shared/constants.ts';
import { call } from './call/engine.ts';
import './chat/store.ts';
import { app, start } from './lib/app.ts';
import './lib/keys.ts';
import './lib/version.ts';
import { navigate, parseRoute, usePath, type Route } from './lib/router.ts';
import { useStore } from './lib/store.ts';
import { CallRoom } from './screens/CallRoom.tsx';
import { Enter } from './screens/Enter.tsx';
import { Home } from './screens/Home.tsx';
import { Lobby } from './screens/Lobby.tsx';
import { MusicPanel } from './screens/Music.tsx';
import { DmView, InvitePage, ServerView } from './screens/Rooms.tsx';
import { Shell } from './shell/Shell.tsx';
import { ContextMenu } from './ui/ContextMenu.tsx';
import { InviteCards } from './ui/InviteCards.tsx';
import { Logo } from './ui/Logo.tsx';
import { AskDialog, ConfirmDialog, Terminal, Toasts } from './ui/parts.tsx';
import { ProfileDialog } from './ui/Profile.tsx';
import { QuickSwitch } from './ui/QuickSwitch.tsx';

const Settings = lazy(() => import('./settings/Settings.tsx').then((m) => ({ default: m.Settings })));
const ServerSettings = lazy(() => import('./settings/Servers.tsx').then((m) => ({ default: m.ServerSettings })));
const NewServer = lazy(() => import('./settings/Servers.tsx').then((m) => ({ default: m.NewServer })));

export function App() {
  const route = clean(parseRoute(usePath()));
  const status = useStore(app, (s) => s.status);
  const unknown = route.page === 'unknown';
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
      {status === 'out' ? <Enter code={route.page === 'call' || route.page === 'invite' ? route.code : null} />
        : <Shell route={route}><Content route={route} /></Shell>}
      {status === 'in' && <><InviteCards /><Panels /></>}
      <Toasts />
      <ConfirmDialog />
      <AskDialog />
      <ContextMenu />
    </>
  );
}

/** Códigos digitados errado no endereço levam ao início. */
function clean(route: Route): Route {
  if (route.page !== 'call' && route.page !== 'invite') return route;
  const code = route.page === 'call' ? normalizeCode(route.code) : normalizeServerCode(route.code);
  return code ? { ...route, code } : { page: 'unknown' };
}

function Content({ route }: { route: Route }): ReactNode {
  const inCode = useStore(call, (s) => (s.phase === 'in' && s.call!.kind === 'call' ? s.call!.code : null));
  switch (route.page) {
    case 'call': return route.code === inCode ? <CallRoom /> : <Lobby key={route.code} code={route.code} />;
    case 'dm': return <DmView key={route.id} id={route.id} />;
    case 'server': return <ServerView key={route.id} id={route.id} channel={route.channel} />;
    case 'invite': return <InvitePage key={route.code} code={route.code} />;
    default: return <Home />;
  }
}

function Panels() {
  const panel = useStore(app, (s) => s.panel);
  if (!panel) return null;
  return (
    <Suspense>
      {panel.name === 'settings' ? <Settings page={panel.page} />
        : panel.name === 'server' ? <ServerSettings key={panel.page} id={panel.id} page={panel.page} />
        : panel.name === 'new-server' ? <NewServer />
        : panel.name === 'search' ? <QuickSwitch />
        : panel.name === 'music' ? <MusicPanel />
        : <ProfileDialog key={panel.userId} userId={panel.userId} />}
    </Suspense>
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
