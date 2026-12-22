import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { PublicUser } from '../../../shared/types.ts';
import { errorText } from '../lib/api.ts';
import { app, dismissToast, toast } from '../lib/app.ts';
import { useStore } from '../lib/store.ts';
import { Check, Close, Copy } from './icons.tsx';

const initials = (name: string) => {
  const words = name.split(/[\s._-]+/).filter(Boolean);
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? words.at(-1)![0] : (words[0]?.[1] ?? ''))).toUpperCase();
};

export function Avatar({ user, className = 'size-10 text-sm' }: { user: PublicUser; className?: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  return user.avatar && broken !== user.avatar
    ? <img src={user.avatar} alt="" onError={() => setBroken(user.avatar)} className={`shrink-0 rounded-md object-cover ${className}`} />
    : <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded-md border border-borda bg-s2 font-semibold ${className}`}>{initials(user.name)}</span>;
}

/** Tela vazia em estilo terminal. */
export function Terminal({ children }: { children: ReactNode }) {
  return (
    <p className="py-3 font-mono text-[13px] leading-relaxed text-suave">
      <span className="text-fraco">gl@cord:~$</span> {children}
      <span className="cursor-pisca ml-1 inline-block h-[1.05em] w-[0.55em] translate-y-[0.2em] bg-fraco" />
    </p>
  );
}

export function CopyButton({ text, label, className = 'btn btn-sm' }: { text: string; label: string; className?: string }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1600);
    } catch {
      toast('O navegador não deixou copiar. Selecione e copie com o teclado.');
    }
  };
  return (
    <button type="button" className={className} onClick={copy} aria-label={label.startsWith('Copiar') ? label : undefined}>
      {done ? <Check className="size-4" /> : <Copy className="size-4" />}
      <span aria-live="polite">{done ? 'Copiado' : label}</span>
    </button>
  );
}

/** Botão que espera a ação terminar e mostra o erro num aviso. */
export function ActionButton({ run, children, className = 'btn btn-sm', ...rest }: { run: () => unknown; children: ReactNode; className?: string; disabled?: boolean; 'aria-label'?: string; title?: string }) {
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => ((alive.current = true), () => void (alive.current = false)), []);
  return (
    <button
      type="button" {...rest} className={className} disabled={busy || rest.disabled}
      onClick={async () => {
        setBusy(true);
        try {
          await run();
        } catch (error) {
          toast(errorText(error));
        } finally {
          if (alive.current) setBusy(false);
        }
      }}
    >{children}</button>
  );
}

/** Campo + botão, usado para adicionar por nome. A resposta aparece embaixo do campo. */
export function NameForm({ label, button, submit }: { label: string; button: string; submit: (name: string) => Promise<string> }) {
  const id = useId();
  const [name, setName] = useState('');
  const [answer, setAnswer] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      setAnswer({ text: await submit(name.trim()), bad: false });
      setName('');
    } catch (error) {
      setAnswer({ text: errorText(error), bad: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={send}>
      <label htmlFor={id} className="mb-2 block text-sm text-suave">{label}</label>
      <div className="flex gap-2">
        <input
          id={id} className="field" value={name} maxLength={40} autoComplete="off" autoCapitalize="none" spellCheck={false} enterKeyHint="send"
          placeholder="Nome exato" onChange={(e) => (setName(e.target.value), setAnswer(null))}
        />
        <button className="btn" disabled={busy || !name.trim()}>{button}</button>
      </div>
      <p role="status" className={`text-sm ${answer ? 'mt-2' : ''} ${answer?.bad ? 'text-papel' : 'text-suave'}`}>{answer?.text}</p>
    </form>
  );
}

export function Menu({ label, trigger, children, align = 'right', up = false, triggerClass = 'btn-icon' }: {
  label: string; trigger: ReactNode; children: (close: () => void) => ReactNode; align?: 'left' | 'right' | 'center'; up?: boolean; triggerClass?: string;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    addEventListener('pointerdown', outside, true);
    addEventListener('keydown', key);
    return () => (removeEventListener('pointerdown', outside, true), removeEventListener('keydown', key));
  }, [open]);
  const side = { left: 'left-0', right: 'right-0', center: 'left-1/2 -translate-x-1/2' }[align];
  return (
    <div ref={box} className="relative">
      <button ref={button} type="button" className={triggerClass} aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)}>{trigger}</button>
      {open && (
        <div className={`absolute z-30 ${side} ${up ? 'bottom-full mb-2' : 'top-full mt-2'}`}>
          <div className="surge w-64 max-w-[calc(100vw-24px)] rounded-lg border border-borda bg-s1 p-1.5">{children(() => setOpen(false))}</div>
        </div>
      )}
    </div>
  );
}

export function Dialog({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog
      ref={ref} aria-label={title} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current.close()}
      className={`m-auto max-h-[calc(var(--tela)-24px)] w-[calc(100vw-24px)] rounded-lg border border-borda bg-tinta p-0 text-papel ${wide ? 'max-w-3xl' : 'max-w-md'}`}
    >
      <div className="surge p-5">
        <header className="mb-4 flex items-center justify-between gap-4">
          <h2 className="text-lg font-bold">{title}</h2>
          <button type="button" className="btn-icon -mr-2" aria-label="Fechar" onClick={() => ref.current?.close()}><Close /></button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function ConfirmDialog() {
  const confirm = useStore(app, (s) => s.confirm);
  if (!confirm) return null;
  return (
    <Dialog title="Tem certeza?" onClose={() => confirm.done(false)}>
      <p className="mb-6 text-suave">{confirm.text}</p>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn" onClick={() => confirm.done(false)}>Cancelar</button>
        <button type="button" className="btn btn-main" onClick={() => confirm.done(true)}>{confirm.action}</button>
      </div>
    </Dialog>
  );
}

export function Toasts() {
  const toasts = useStore(app, (s) => s.toasts);
  return (
    <div role="status" className="pointer-events-none fixed inset-x-3 bottom-24 z-50 flex flex-col items-center gap-2">
      {toasts.map((t) => (
        <div key={t.id} className="surge pointer-events-auto flex max-w-md items-center gap-2 rounded-md border border-borda bg-s2 py-1 pr-1 pl-4 text-sm">
          <span className="py-2">{t.text}</span>
          {t.action && <button type="button" className="btn btn-sm" onClick={() => (t.action!.run(), dismissToast(t.id))}>{t.action.label}</button>}
          <button type="button" className="btn-icon" aria-label="Fechar aviso" onClick={() => dismissToast(t.id)}><Close className="size-4" /></button>
        </div>
      ))}
    </div>
  );
}
