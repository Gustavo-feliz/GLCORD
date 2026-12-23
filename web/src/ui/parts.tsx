import { useEffect, useId, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { COLORS } from '../../../shared/constants.ts';
import type { Presence, PublicUser } from '../../../shared/types.ts';
import { errorText } from '../lib/api.ts';
import { app, dismissToast, toast } from '../lib/app.ts';
import { useStore } from '../lib/store.ts';
import { Check, Close, Copy } from './icons.tsx';

export const initials = (name: string) => {
  const words = name.split(/[\s._-]+/).filter(Boolean);
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? words.at(-1)![0] : (words[0]?.[1] ?? ''))).toUpperCase();
};

export const presenceText: Record<Presence, string> = { online: 'online', away: 'ausente', dnd: 'não perturbe', offline: 'offline' };

/** Forma além da cor, para dar para distinguir sem depender dela. */
export function PresenceDot({ presence, className = 'size-3' }: { presence: Presence; className?: string }) {
  const base = `shrink-0 ${className}`;
  const inner = {
    online: <circle cx="6" cy="6" r="6" fill="var(--color-verde)" />,
    away: <path d="M5.2.05A6 6 0 1 0 11.95 6.800 5 5 0 0 1 5.2.05z" fill="#e8b93c" />,
    dnd: <><circle cx="6" cy="6" r="6" fill="var(--color-perigo)" /><path d="M3.400 6h5.200" stroke="var(--fundo, var(--color-tinta))" strokeWidth="2.200" strokeLinecap="round" /></>,
    offline: <circle cx="6" cy="6" r="4.600" fill="none" stroke="var(--color-fraco)" strokeWidth="2.800" />,
  }[presence];
  return <svg viewBox="0 0 12 12" aria-hidden="true" className={base}>{inner}</svg>;
}

export function Avatar({ user, presence, className = 'size-10 text-sm', big = false }: { user: PublicUser; presence?: Presence; className?: string; big?: boolean }) {
  const [broken, setBroken] = useState<string | null>(null);
  const face = user.avatar && broken !== user.avatar
    ? <img src={user.avatar} alt="" onError={() => setBroken(user.avatar)} className="size-full rounded-full object-cover" />
    : <span aria-hidden="true" className="grid size-full place-items-center rounded-full font-bold text-sobre" style={{ background: user.color }}>{initials(user.name)}</span>;
  return (
    <span className={`relative inline-block shrink-0 ${className}`}>
      {face}
      {presence && <span className={`absolute rounded-full bg-(--fundo,var(--color-tinta)) ${big ? 'right-0 bottom-0 p-1.5' : '-right-[3px] -bottom-[3px] p-[3px]'}`}><PresenceDot presence={presence} className={big ? 'block size-4.5' : 'block size-2.5'} /></span>}
    </span>
  );
}

export function ServerIcon({ server, className = 'size-12 rounded-[30%] text-base' }: { server: { name: string; color: string; icon: string | null }; className?: string }) {
  return server.icon
    ? <img src={server.icon} alt="" className={`shrink-0 object-cover ${className.includes('rounded') ? '' : 'rounded-[30%]'} ${className}`} />
    : <span aria-hidden="true" className={`grid shrink-0 place-items-center font-bold text-sobre ${className.includes('rounded') ? '' : 'rounded-[30%]'} ${className}`} style={{ background: server.color }}>{initials(server.name)}</span>;
}

export function Switch({ on, change, label, about, disabled }: { on: boolean; change: (on: boolean) => void; label: string; about?: string; disabled?: boolean }) {
  // Vira na hora; se o servidor recusar, volta sozinho.
  const [ahead, setAhead] = useState<boolean | null>(null);
  useEffect(() => {
    if (ahead === null) return;
    if (ahead === on) return setAhead(null);
    const timer = setTimeout(() => setAhead(null), 1500);
    return () => clearTimeout(timer);
  }, [ahead, on]);
  return (
    <label className={`flex min-h-14 items-center justify-between gap-6 border-b border-linha py-3 ${disabled ? 'opacity-60' : 'cursor-pointer'}`}>
      <span><span className="block font-semibold">{label}</span>{about && <span className="block text-sm text-suave">{about}</span>}</span>
      <input type="checkbox" role="switch" className="switch" checked={ahead ?? on} disabled={disabled} onChange={(e) => (setAhead(e.target.checked), change(e.target.checked))} />
    </label>
  );
}

export function Choice<T extends string>({ label, value, options, change }: { label: string; value: T; options: readonly (readonly [T, string])[]; change: (value: T) => void }) {
  return (
    <fieldset className="mt-3 py-3">
      <legend className="mb-2 font-semibold">{label}</legend>
      <div className="inline-flex max-w-full flex-wrap gap-1 rounded-md bg-lado p-1">
        {options.map(([id, text]) => (
          <label key={id} className="relative flex min-h-11 cursor-pointer items-center rounded-sm px-4 text-sm font-semibold text-suave transition-colors hover:text-papel has-checked:bg-s2 has-checked:text-papel has-focus-visible:outline-2 sm:min-h-9">
            <input type="radio" className="absolute inset-0 opacity-0" checked={value === id} onChange={() => change(id)} />{text}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Range({ label, value, min, max, step, text, change, children }: { label: string; value: number; min: number; max: number; step: number; text: string; change: (value: number) => void; children?: ReactNode }) {
  return (
    <label className="block py-3">
      <span className="flex justify-between font-semibold">{label}<span className="font-mono text-sm font-normal text-suave">{text}</span></span>
      <span className="relative block">{children}<input type="range" style={{ '--cheio': `${((value - min) / (max - min)) * 100}%` } as CSSProperties} className="relative" min={min} max={max} step={step} value={value} onChange={(e) => change(Number(e.target.value))} /></span>
    </label>
  );
}

export function Swatches({ label, value, change, extra = COLORS }: { label: string; value: string; change: (color: string) => void; extra?: string[] }) {
  return (
    <fieldset className="mt-3 py-3">
      <legend className="mb-2 font-semibold">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {extra.map((c) => (
          <label key={c} className="relative grid size-11 cursor-pointer place-items-center rounded-full border-2 border-transparent has-checked:border-papel has-focus-visible:outline-2">
            <input type="radio" className="absolute inset-0 opacity-0" aria-label={c} checked={value.toLowerCase() === c} onChange={() => change(c)} />
            <span className="size-8 rounded-full" style={{ background: c }} />
          </label>
        ))}
        <label className="relative grid size-11 cursor-pointer place-items-center rounded-full border-2 border-dashed border-borda text-suave" title="Escolher outra cor">
          <input type="color" className="absolute inset-0 size-full cursor-pointer opacity-0" aria-label="Outra cor" value={value} onChange={(e) => change(e.target.value)} />+
        </label>
      </div>
    </fieldset>
  );
}

/** Campo que salva ao sair dele ou no Enter, e avisa se deu errado. */
export function SaveField({ label, value, save, about, max, area, placeholder }: { label: string; value: string; save: (value: string) => Promise<unknown>; about?: string; max: number; area?: boolean; placeholder?: string }) {
  const [text, setText] = useState(value);
  const [state, setState] = useState<{ text: string; bad: boolean } | null>(null);
  useEffect(() => setText(value), [value]);
  const commit = async () => {
    if (text.trim() === value) return;
    try {
      await save(text.trim());
      setState({ text: 'Salvo', bad: false });
      setTimeout(() => setState(null), 1800);
    } catch (error) {
      setState({ text: errorText(error), bad: true });
    }
  };
  const shared = { value: text, maxLength: max, placeholder, className: `field ${area ? 'min-h-24 resize-y py-2.5' : ''}`, onBlur: () => void commit() };
  return (
    <label className="block py-3">
      <span className="mb-2 flex items-baseline justify-between gap-4 font-semibold">{label}<span role="status" className="text-sm font-normal text-suave">{state?.text}</span></span>
      {area ? <textarea {...shared} onChange={(e) => (setText(e.target.value), setState(null))} />
        : <input {...shared} onChange={(e) => (setText(e.target.value), setState(null))} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), e.currentTarget.blur())} />}
      {about && <span className="mt-1.5 block text-sm text-suave">{about}</span>}
    </label>
  );
}

export function ImageField({ label, shape, current, upload, remove }: { label: string; shape: 'square' | 'wide'; current: ReactNode; upload: (image: Blob) => Promise<unknown>; remove: (() => Promise<unknown>) | null }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="py-3">
      <p className="mb-2 font-semibold">{label}</p>
      <div className="flex flex-wrap items-center gap-4">
        {current}
        <input ref={input} type="file" accept="image/*" hidden aria-label={label} onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          try {
            await upload(await (shape === 'square' ? cropImage(file, 256, 256) : cropImage(file, 960, 320)));
          } catch (error) {
            toast(errorText(error));
          }
        }} />
        <div className="flex gap-2">
          <button type="button" className="btn btn-sm" onClick={() => input.current?.click()}>{remove ? 'Trocar' : 'Escolher imagem'}</button>
          {remove && <ActionButton run={remove}>Tirar</ActionButton>}
        </div>
      </div>
    </div>
  );
}

/** Corta no centro e reduz, para caber em qualquer lugar. */
export async function cropImage(file: File, width: number, height: number): Promise<Blob> {
  const image = await createImageBitmap(file).catch(() => null);
  if (!image) throw new Error('O navegador não abriu essa imagem. Tente JPG ou PNG.');
  const scale = Math.max(width / image.width, height / image.height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')!.drawImage(image, (width - image.width * scale) / 2, (height - image.height * scale) / 2, image.width * scale, image.height * scale);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.88));
  if (!blob) throw new Error('Não consegui preparar essa imagem.');
  return blob;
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

export function Menu({ label, trigger, children, align = 'right', up = false, triggerClass = 'btn-icon', wide = false, className = '' }: {
  label: string; trigger: ReactNode; children: (close: () => void) => ReactNode; align?: 'left' | 'right' | 'center'; up?: boolean; triggerClass?: string; wide?: boolean; className?: string;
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
    <div ref={box} className={`relative ${className}`}>
      <button ref={button} type="button" className={triggerClass} aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)}>{trigger}</button>
      {open && (
        <div className={`absolute z-30 ${side} ${up ? 'bottom-full mb-2' : 'top-full mt-2'}`}>
          <div className={`surge ${wide ? 'w-80' : 'w-60'} max-w-[calc(100vw-24px)] popup`}>{children(() => setOpen(false))}</div>
        </div>
      )}
    </div>
  );
}

export function Dialog({ title, onClose, children, wide = false, bare = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; bare?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog
      ref={ref} aria-label={title} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current.close()}
      className={`m-auto max-h-[calc(var(--tela)-24px)] w-[calc(100vw-24px)] rounded-lg bg-tinta p-0 text-papel [box-shadow:var(--shadow-alto),0_0_0_1px_var(--color-linha)] ${wide ? 'max-w-3xl' : 'max-w-md'}`}
    >
      {bare ? <div className="surge relative"><button type="button" className="btn-icon absolute top-2 right-2 z-10 rounded-full bg-tinta" aria-label="Fechar" onClick={() => ref.current?.close()}><Close /></button>{children}</div> : <div className="surge p-5">
        <header className="mb-4 flex items-center justify-between gap-4">
          <h2 className="text-lg font-bold">{title}</h2>
          <button type="button" className="btn-icon -mr-2" aria-label="Fechar" onClick={() => ref.current?.close()}><Close /></button>
        </header>
        {children}
      </div>}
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
        <button type="button" className={`btn ${confirm.danger ? 'btn-danger' : 'btn-main'}`} onClick={() => confirm.done(true)}>{confirm.action}</button>
      </div>
    </Dialog>
  );
}

export function AskDialog() {
  const ask = useStore(app, (s) => s.ask);
  if (!ask) return null;
  return (
    <Dialog title={ask.title} onClose={() => ask.done(null)}>
      <form onSubmit={(e) => (e.preventDefault(), ask.done(String(new FormData(e.currentTarget).get('text')).trim()))}>
        <label className="block text-sm text-suave">{ask.label}<input name="text" autoFocus autoComplete="off" className="field field-big mt-2" maxLength={ask.max} defaultValue={ask.value} /></label>
        <div className="mt-5 flex justify-end gap-2"><button type="button" className="btn" onClick={() => ask.done(null)}>Cancelar</button><button className="btn btn-main">Salvar</button></div>
      </form>
    </Dialog>
  );
}

export function Toasts() {
  const toasts = useStore(app, (s) => s.toasts);
  const box = useRef<HTMLDivElement>(null);
  // Janelas abertas com showModal ficam acima de qualquer z-index. Reabrir o popover põe o aviso na frente delas.
  useEffect(() => {
    const el = box.current!;
    if (!el.showPopover) return; // Navegador antigo: o aviso aparece, só não por cima das janelas.
    if (el.matches(':popover-open')) el.hidePopover();
    if (toasts.length) el.showPopover();
  }, [toasts]);
  return (
    <div ref={box} popover="manual" role="status" className="pointer-events-none fixed inset-x-3 top-auto bottom-24 z-50 m-0 w-auto flex-col items-center gap-2 overflow-visible border-0 bg-transparent p-0 text-papel open:flex">
      {toasts.map((t) => (
        <div key={t.id} className="surge pointer-events-auto flex max-w-md items-center gap-2 rounded-md bg-trilho py-1 pr-1 pl-4 text-sm [box-shadow:var(--shadow-alto),0_0_0_1px_var(--color-linha)]">
          <span className="py-2">{t.text}</span>
          {t.action && <button type="button" className="btn btn-sm" onClick={() => (t.action!.run(), dismissToast(t.id))}>{t.action.label}</button>}
          <button type="button" className="btn-icon" aria-label="Fechar aviso" onClick={() => dismissToast(t.id)}><Close className="size-4" /></button>
        </div>
      ))}
    </div>
  );
}
