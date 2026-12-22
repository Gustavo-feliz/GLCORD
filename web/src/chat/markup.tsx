import { useState, type ReactNode } from 'react';
import { nameKey } from '../../../shared/constants.ts';

const URL_PATTERN = /https?:\/\/[^\s<>"]+/;
/** Cada regra pega o primeiro trecho que casa; o resto é texto puro, que o React escapa. */
const RULES: [RegExp, (m: RegExpExecArray, key: number, ctx: Context) => ReactNode][] = [
  [/```(?:\w*\n)?([\s\S]+?)```/, (m, key) => <pre key={key} className="my-1 overflow-x-auto rounded-md border border-linha bg-s1 p-3 font-mono text-[13px] leading-relaxed">{m[1]!.replace(/\n$/, '')}</pre>],
  [/`([^`\n]+)`/, (m, key) => <code key={key} className="rounded-sm bg-s2 px-1.5 py-0.5 font-mono text-[0.88em]">{m[1]}</code>],
  [URL_PATTERN, (m, key) => {
    const url = m[0].replace(/[.,;:!?)\]}'*_~]+$/, '');
    return <span key={key}><a className="link [overflow-wrap:anywhere]" href={url} target="_blank" rel="noopener noreferrer nofollow">{url}</a>{m[0].slice(url.length)}</span>;
  }],
  [/\*\*([\s\S]+?)\*\*/, (m, key, ctx) => <b key={key}>{inline(m[1]!, ctx)}</b>],
  [/__([\s\S]+?)__/, (m, key, ctx) => <u key={key}>{inline(m[1]!, ctx)}</u>],
  [/~~([\s\S]+?)~~/, (m, key, ctx) => <s key={key}>{inline(m[1]!, ctx)}</s>],
  [/\|\|([\s\S]+?)\|\|/, (m, key, ctx) => <Spoiler key={key}>{inline(m[1]!, ctx)}</Spoiler>],
  [/(?<![\p{L}\p{N}*])\*([^*\n]+)\*(?![\p{L}\p{N}*])/u, (m, key, ctx) => <i key={key}>{inline(m[1]!, ctx)}</i>],
  [/(?<![\p{L}\p{N}_])_([^_\n]+)_(?![\p{L}\p{N}_])/u, (m, key, ctx) => <i key={key}>{inline(m[1]!, ctx)}</i>],
];

interface Context {
  names: string[];
  me: string;
}

function Spoiler({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return open ? <span className="rounded-sm bg-s2 px-1">{children}</span>
    : <button type="button" aria-label="Mostrar trecho escondido" onClick={() => setOpen(true)} className="rounded-sm bg-borda px-1 text-transparent transition-colors select-none hover:bg-fraco">{children}</button>;
}

/** Citações com @Nome, comparando sem acento nem maiúsculas. */
function withMentions(text: string, { names, me }: Context, base: number): ReactNode[] {
  if (!text.includes('@')) return [text];
  const flat = [...text].map((c) => nameKey(c) || ' ').join('');
  const out: ReactNode[] = [];
  let from = 0;
  for (let at = text.indexOf('@'); at >= 0; at = text.indexOf('@', at + 1)) {
    if (at < from || flat.length !== text.length) continue;
    const name = names.find((n) => flat.startsWith(n, at + 1) && !/[\p{L}\p{N}_]/u.test(text[at + 1 + n.length] ?? ''));
    if (!name) continue;
    if (at > from) out.push(text.slice(from, at));
    from = at + 1 + name.length;
    out.push(<span key={`m${base}-${at}`} className={`rounded-sm px-1 font-semibold ${name === me || name === 'todos' ? 'bg-coral text-sobre' : 'bg-s2'}`}>{text.slice(at, from)}</span>);
  }
  out.push(text.slice(from));
  return out;
}

function inline(text: string, ctx: Context): ReactNode[] {
  const out: ReactNode[] = [];
  let rest = text;
  while (rest) {
    let first: { m: RegExpExecArray; make: (typeof RULES)[number][1] } | null = null;
    for (const [pattern, make] of RULES) {
      const m = pattern.exec(rest);
      if (m && (!first || m.index < first.m.index)) first = { m, make };
    }
    if (!first) break;
    out.push(...withMentions(rest.slice(0, first.m.index), ctx, out.length), first.make(first.m, out.length, ctx));
    rest = rest.slice(first.m.index + first.m[0].length);
  }
  return [...out, ...withMentions(rest, ctx, out.length + 1)];
}

const ONLY_EMOJI = /^(?:\p{RGI_Emoji}\s*){1,6}$/v;

export function Markup({ text, names, me }: { text: string; names: string[]; me: string }) {
  const ctx = { names: [...names, 'todos'].map(nameKey).sort((a, b) => b.length - a.length), me: nameKey(me) };
  const quotes = text.split('\n');
  if (ONLY_EMOJI.test(text)) return <p className="text-4xl leading-tight">{text}</p>;
  if (!text.includes('```') && quotes.some((l) => l.startsWith('> '))) {
    return <div className="[overflow-wrap:anywhere]">{quotes.map((l, i) => l.startsWith('> ') ? <p key={i} className="border-l-2 border-borda pl-3 text-suave">{inline(l.slice(2), ctx)}</p> : <p key={i} className="min-h-[1.4em]">{inline(l, ctx)}</p>)}</div>;
  }
  return <div className="[overflow-wrap:anywhere] whitespace-pre-wrap">{inline(text, ctx)}</div>;
}
