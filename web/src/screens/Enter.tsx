import { useState, type FormEvent } from 'react';
import type { PublicUser } from '../../../shared/types.ts';
import { api, errorText } from '../lib/api.ts';
import { app, signedIn } from '../lib/app.ts';
import { readLocal, useStore, writeLocal } from '../lib/store.ts';
import { Logo } from '../ui/Logo.tsx';

export function Enter({ code }: { code: string | null }) {
  const needsCode = useStore(app, (s) => s.config.signupCodeRequired);
  const [isNew, setIsNew] = useState(() => !readLocal('hasAccount', false));
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [signupCode, setSignupCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { user } = await api<{ user: PublicUser }>('POST', `/api/auth/${isNew ? 'signup' : 'login'}`, { name, password, ...(isNew ? { signupCode } : {}) });
      writeLocal('hasAccount', true);
      signedIn(user);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto grid min-h-(--tela) max-w-6xl content-between gap-10 px-5 py-6 sm:px-10 sm:py-9">
      <Logo />
      <div className="grid items-end gap-x-16 gap-y-9 pb-[8vh] lg:grid-cols-[1.25fr_1fr]">
        <div>
          <h1 className="font-title text-[clamp(3.25rem,10vw,7.5rem)] leading-[0.95] tracking-[-0.01em]">
            {isNew ? <>Como te<br />chamam?</> : <>Entra<br />aí.</>}
          </h1>
          {code && <p className="mt-6 text-lg text-suave">Você vai direto para a chamada <span className="font-mono whitespace-nowrap text-papel">{code}</span></p>}
        </div>
        <form onSubmit={submit} className="grid w-full max-w-md gap-4 lg:justify-self-end">
          <label className="grid gap-2 text-sm text-suave">
            Nome
            <input className="field text-base" name="username" autoComplete="username" autoCapitalize="words" spellCheck={false} maxLength={30} required autoFocus value={name} onChange={(e) => setName(e.target.value)} />
            {isNew && <span className="text-fraco">É por ele que os amigos te acham.</span>}
          </label>
          <label className="grid gap-2 text-sm text-suave">
            Senha
            <input className="field text-base" type="password" name="password" autoComplete={isNew ? 'new-password' : 'current-password'} minLength={isNew ? 8 : undefined} maxLength={200} required value={password} onChange={(e) => setPassword(e.target.value)} />
            {isNew && <span className="text-fraco">Pelo menos 8 caracteres. Anote: não há como recuperar por e-mail.</span>}
          </label>
          {isNew && needsCode && (
            <label className="grid gap-2 text-sm text-suave">
              Código de convite
              <input className="field font-mono text-base" autoComplete="off" required value={signupCode} onChange={(e) => setSignupCode(e.target.value)} />
            </label>
          )}
          <p role="alert" className="text-sm empty:hidden">{error}</p>
          <button className="btn btn-main mt-1 min-h-12" disabled={busy}>{isNew ? 'Criar conta' : 'Entrar'}</button>
          <button type="button" className="min-h-11 justify-self-start text-sm text-suave" onClick={() => (setIsNew(!isNew), setError(''))}>
            <span className="link">{isNew ? 'Já tenho conta' : 'Criar conta nova'}</span>
          </button>
        </form>
      </div>
    </main>
  );
}
