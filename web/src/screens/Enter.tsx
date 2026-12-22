import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { PublicUser } from '../../../shared/types.ts';
import { api, errorText } from '../lib/api.ts';
import { app, signedIn } from '../lib/app.ts';
import { reducesMotion } from '../lib/settings.ts';
import { readLocal, useStore, writeLocal } from '../lib/store.ts';
import { Logo } from '../ui/Logo.tsx';
import { PinWall, type PinWallHandle } from '../ui/PinWall.tsx';

const phone = matchMedia('(max-width: 1023px)');

/** A abertura: a parede escreve o nome da pessoa enquanto ela digita. */
export function Enter({ code }: { code: string | null }) {
  const needsCode = useStore(app, (s) => s.config.signupCodeRequired);
  const [isNew, setIsNew] = useState(() => !readLocal('hasAccount', false));
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [signupCode, setSignupCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [small, setSmall] = useState(phone.matches);
  const wall = useRef<PinWallHandle>(null);

  useEffect(() => {
    const change = () => setSmall(phone.matches);
    phone.addEventListener('change', change);
    return () => phone.removeEventListener('change', change);
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { user } = await api<{ user: PublicUser }>('POST', `/api/auth/${isNew ? 'signup' : 'login'}`, { name, password, ...(isNew ? { signupCode } : {}) });
      writeLocal('hasAccount', true);
      if (!reducesMotion()) {
        wall.current?.release();
        setLeaving(true);
        await new Promise((r) => setTimeout(r, 620));
      }
      signedIn(user);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
      wall.current?.tap(2);
    }
  };
  const shown = name.trim() || code || '';

  return (
    <main className="relative min-h-(--tela) overflow-hidden lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(400px,30rem)]">
      <PinWall ref={wall} text={shown.slice(0, 20)} mono={!name.trim() && code !== null} pin={small ? 6.5 : 10} className="h-[32dvh] min-h-48 w-full lg:h-(--tela)" />
      <section className={`relative flex flex-col bg-tinta px-6 pt-6 pb-8 transition-opacity duration-300 sm:px-12 lg:min-h-(--tela) lg:border-l lg:border-linha lg:pt-10 ${leaving ? 'opacity-0' : ''}`}>
        <Logo />
        <form onSubmit={submit} className="my-auto grid w-full gap-5 pt-7 lg:pt-6">
          <div className="mb-2">
            <h1 className="font-title text-[clamp(2.75rem,8vw,4.25rem)] leading-[0.98]">{isNew ? 'Como te chamam?' : 'Bom te ver de volta.'}</h1>
            {code && <p className="mt-4 text-suave">Depois você vai direto para <span className="font-mono whitespace-nowrap text-papel">{code}</span></p>}
          </div>
          <label className="grid gap-2 text-sm text-suave">
            Nome
            <input className="field field-big" name="username" autoComplete="username" autoCapitalize="words" spellCheck={false} maxLength={20} required autoFocus={!small} value={name}
              onChange={(e) => (setName(e.target.value), wall.current?.tap(0.7))} />
            {isNew && <span className="text-fraco">É por ele que os amigos te acham. Dá para trocar depois.</span>}
          </label>
          <label className="grid gap-2 text-sm text-suave">
            Senha
            <input className="field field-big" type="password" name="password" autoComplete={isNew ? 'new-password' : 'current-password'} minLength={isNew ? 8 : undefined} maxLength={200} required value={password}
              onChange={(e) => (setPassword(e.target.value), wall.current?.tap(1))} />
            {isNew && <span className="text-fraco">Pelo menos 8 caracteres. Anote: não há como recuperar por e-mail.</span>}
          </label>
          {isNew && needsCode && (
            <label className="grid gap-2 text-sm text-suave">
              Código de convite
              <input className="field field-big font-mono" autoComplete="off" required value={signupCode} onChange={(e) => setSignupCode(e.target.value)} />
            </label>
          )}
          <p role="alert" className="text-sm empty:hidden">{error}</p>
          <button className="btn btn-main min-h-14 text-lg" disabled={busy}>{isNew ? 'Criar conta' : 'Entrar'}</button>
          <button type="button" className="min-h-11 justify-self-start text-sm text-suave" onClick={() => (setIsNew(!isNew), setError(''), wall.current?.tap(2))}>
            <span className="link">{isNew ? 'Já tenho conta' : 'Criar conta nova'}</span>
          </button>
        </form>
      </section>
    </main>
  );
}
