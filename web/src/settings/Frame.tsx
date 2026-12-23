import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { openPanel } from '../lib/app.ts';
import { Back, Close, Search } from '../ui/icons.tsx';

export interface Page {
  id: string;
  name: string;
  icon: ReactNode;
  body: ReactNode;
  /** Palavras que também levam a esta página na busca. */
  words?: string;
}
export type Group = [title: string, pages: Page[]];

/** Tela cheia de configurações: índice à esquerda e uma página por vez. No celular, uma coisa de cada vez. */
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function Frame({ title, groups, first, footer, header, search = false }: { title: string; groups: Group[]; first?: string; footer?: ReactNode; header?: ReactNode; search?: boolean }) {
  const [text, setText] = useState('');
  const wanted = plain(text.trim());
  const match = (p: Page) => plain(`${p.name} ${p.words ?? ''}`).includes(wanted);
  // Diz qual ajuste casou, para a pessoa saber por que aquela página apareceu.
  const reason = (p: Page) => (wanted && !plain(p.name).includes(wanted) ? p.words?.split(', ').find((w) => plain(w).includes(wanted)) : undefined);
  const ref = useRef<HTMLDialogElement>(null);
  const pages = groups.flatMap(([, list]) => list);
  const [id, setId] = useState(first && pages.some((p) => p.id === first) ? first : null);
  const wide = matchMedia('(min-width: 768px)').matches;
  const page = pages.find((p) => p.id === id) ?? (wide ? pages[0] : undefined);
  useEffect(() => {
    ref.current?.showModal();
    // O navegador foca a busca sozinho: no celular isso abriria o teclado.
    (document.activeElement as HTMLElement | null)?.blur();
  }, []);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroll.current?.scrollTo(0, 0);
  }, [page?.id]);
  return (
    <dialog ref={ref} aria-label={title} onClose={() => openPanel(null)} className="fixed inset-0 m-0 h-(--tela) max-h-none w-full max-w-none bg-tinta p-0 text-papel">
      <div className="surge flex h-full">
        <nav aria-label={title} className={`w-full shrink-0 flex-col overflow-y-auto bg-lado p-3 md:flex md:w-[max(290px,calc(50vw-370px))] md:items-end md:pr-3 [&>*]:w-full md:[&>*]:max-w-60 ${page && id ? 'hidden' : 'flex'} max-md:border-0`}>
          <div className="flex min-h-14 items-center justify-between pl-3">
            <h1 className="truncate text-xl font-extrabold">{title}</h1>
            <button type="button" className="btn-icon md:hidden" aria-label="Fechar" onClick={() => ref.current?.close()}><Close /></button>
          </div>
          {header}
          {search && <label className="relative mt-1 block"><Search className="absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-fraco" /><input className="field pr-9 text-sm md:min-h-8.5" aria-label="Buscar configuração" placeholder="Buscar" value={text} onChange={(e) => setText(e.target.value)} /></label>}
          {wanted && !pages.some(match) && <p className="px-2.5 pt-4 text-sm text-suave">Nada com esse nome.</p>}
          {groups.map(([name, all]) => [name, all.filter(match)] as const).map(([name, list]) => list.length > 0 && (
            <section key={name}>
              {name && <h2 className="px-2.5 pt-5 pb-1.5 text-xs font-semibold text-fraco">{name}</h2>}
              {list.map((p) => (
                <button key={p.id} type="button" aria-current={page?.id === p.id && (wide || id) ? 'page' : undefined} onClick={() => setId(p.id)}
                  className={`flex min-h-12 w-full items-center gap-3 rounded-md px-2.5 text-left text-[15px] font-medium transition-colors md:mb-0.5 md:min-h-8.5 ${page?.id === p.id && wide ? 'bg-s2' : 'text-suave hover:bg-s1 hover:text-papel'} [&_svg]:size-[18px]`}>{p.icon}<span className="min-w-0">{p.name}{reason(p) && <span className="block truncate text-xs text-fraco">{reason(p)}</span>}</span></button>
              ))}
            </section>
          ))}
          {footer && <div className="mt-4 pb-6 text-sm text-fraco">{footer}</div>}
        </nav>
        <div ref={scroll} className={`min-w-0 flex-1 overflow-y-auto ${page && (wide || id) ? '' : 'hidden'}`}>
          <div className="max-w-[740px] px-5 pt-3 pb-24 md:px-10 md:pt-11">
            <header className="mb-2 flex min-h-14 items-center gap-2">
              <button type="button" className="btn-icon -ml-3 md:hidden" aria-label="Voltar" onClick={() => setId(null)}><Back /></button>
              <h2 className="flex-1 text-xl font-bold">{page?.name}</h2>
              <button type="button" className="group grid justify-items-center gap-1 text-xs font-semibold text-suave max-md:hidden" aria-label="Fechar" onClick={() => ref.current?.close()}><span className="grid size-9 place-items-center rounded-full border-2 border-borda transition-colors group-hover:border-papel group-hover:text-papel"><Close className="size-[18px]" /></span>Esc</button>
            </header>
            {page && <Fragment key={page.id}>{page.body}</Fragment>}
          </div>
        </div>
      </div>
    </dialog>
  );
}

export const Part = ({ title, about, children }: { title: string; about?: string; children: ReactNode }) => (
  <section className="mt-8 border-t border-linha pt-6 first:mt-0 first:border-0 first:pt-0"><h3 className="font-bold">{title}</h3>{about && <p className="mt-1 text-sm text-suave">{about}</p>}<div className="mt-1">{children}</div></section>
);
