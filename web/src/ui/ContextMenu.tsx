import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { createStore, useStore } from '../lib/store.ts';
import { Check } from './icons.tsx';

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  about?: string;
  run?: () => unknown;
  danger?: boolean;
  checked?: boolean;
  /** Lista que abre no lugar desta, com volta. */
  items?: MenuItem[];
}
export type MenuEntry = MenuItem | '-' | false | null | undefined | ReactNode;
const isItem = (e: MenuEntry): e is MenuItem => typeof e === 'object' && e !== null && 'label' in e;

interface Open {
  x: number;
  y: number;
  title: string;
  entries: MenuEntry[];
}
const menu = createStore<{ open: Open | null }>({ open: null });
export const closeMenu = () => menu.set({ open: null });

/** Menu do botão direito (ou de segurar o dedo). Devolve o que vai no elemento. */
export function onMenu(title: string, entries: () => MenuEntry[]) {
  return {
    onContextMenu: (e: MouseEvent) => {
      // Texto selecionado e links ficam com o menu do navegador, que tem copiar e abrir.
      if ((e.target as HTMLElement).closest('a, input, textarea, video, img[loading]') || String(getSelection())) return;
      e.preventDefault();
      e.stopPropagation();
      menu.set({ open: { x: e.clientX, y: e.clientY, title, entries: entries() } });
    },
  };
}
export function openMenuAt(element: HTMLElement, title: string, entries: MenuEntry[]) {
  const box = element.getBoundingClientRect();
  menu.set({ open: { x: box.left, y: box.bottom + 6, title, entries } });
}

export function ContextMenu() {
  const open = useStore(menu, (s) => s.open);
  return open && <Body key={`${open.x}-${open.y}-${open.title}`} {...open} />;
}

function Body({ x, y, title, entries }: Open) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ x, y });
  const [inside, setInside] = useState<MenuItem | null>(null);
  useLayoutEffect(() => {
    const { width, height } = box.current!.getBoundingClientRect();
    setAt({ x: Math.max(8, Math.min(x, innerWidth - width - 8)), y: y + height > innerHeight - 8 ? Math.max(8, innerHeight - height - 8) : y });
    box.current!.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  }, [x, y, inside]);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const outside = (e: Event) => !box.current?.contains(e.target as Node) && closeMenu();
    const key = (e: KeyboardEvent) => {
      const buttons = [...box.current!.querySelectorAll('button')];
      const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'Escape' || e.key === 'Tab') (e.preventDefault(), closeMenu(), before?.focus());
      else if (e.key === 'ArrowDown') (e.preventDefault(), buttons[(i + 1) % buttons.length]?.focus());
      else if (e.key === 'ArrowUp') (e.preventDefault(), buttons.at(i - 1)?.focus());
      else return;
      e.stopPropagation();
    };
    addEventListener('pointerdown', outside, true);
    addEventListener('wheel', outside, { capture: true, passive: true });
    addEventListener('blur', closeMenu);
    addEventListener('resize', closeMenu);
    addEventListener('keydown', key, true);
    return () => {
      removeEventListener('pointerdown', outside, true);
      removeEventListener('wheel', outside, true);
      removeEventListener('blur', closeMenu);
      removeEventListener('resize', closeMenu);
      removeEventListener('keydown', key, true);
    };
  }, []);
  const list = inside?.items ?? entries;
  // Traços só entre itens que existem.
  const shown = list.filter((e) => e !== false && e !== null && e !== undefined).filter((e, i, all) => e !== '-' || (i > 0 && i < all.length - 1 && all[i - 1] !== '-'));
  return (
    <div ref={box} role="menu" aria-label={title} className="popup surge fixed z-50 max-h-[calc(100dvh-16px)] w-60 overflow-y-auto" style={{ left: at.x, top: at.y }} onContextMenu={(e) => e.preventDefault()}>
      {inside && <button type="button" role="menuitem" className="item text-fraco" onClick={() => setInside(null)}>‹ {inside.label}</button>}
      {shown.map((e, i) => e === '-' ? <div key={i} role="separator" className="mx-1.5 my-1 h-px bg-linha" />
        : isItem(e) ? (
          <button key={i} type="button" role="menuitem" className={`item ${e.danger ? 'item-danger' : ''}`} onClick={() => (e.items ? setInside(e) : (closeMenu(), void e.run?.()))}>
            <span className="min-w-0 flex-1"><span className="block truncate">{e.label}</span>{e.about && <span className="block text-xs text-fraco">{e.about}</span>}</span>
            {e.items ? <span aria-hidden="true">›</span> : e.checked ? <Check className="size-4" /> : e.icon && <span className="text-suave [&_svg]:size-[18px]">{e.icon}</span>}
          </button>
        ) : <div key={i}>{e as ReactNode}</div>)}
    </div>
  );
}
