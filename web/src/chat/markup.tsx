import { useState, type ReactNode } from 'react';
import { nameKey } from '../../../shared/constants.ts';
import type { CustomEmoji } from '../../../shared/types.ts';
import { settings } from '../lib/settings.ts';
import { useStore } from '../lib/store.ts';

const URL_PATTERN = /https?:\/\/[^\s<>"]+/;
/** Cada regra pega o primeiro trecho que casa; o resto é texto puro, que o React escapa. */
const RULES: [RegExp, (m: RegExpExecArray, key: number, ctx: Context) => ReactNode][] = [
  [/```(?:\w*\n)?([\s\S]+?)```/, (m, key) => <pre key={key} className="my-1 overflow-x-auto rounded-md border border-linha bg-lado p-3 font-mono text-[0.86em] leading-relaxed">{m[1]!.replace(/\n$/, '')}</pre>],
  [/`([^`\n]+)`/, (m, key) => <code key={key} className="rounded-sm bg-lado px-1.5 py-0.5 font-mono text-[0.86em]">{m[1]}</code>],
  [URL_PATTERN, (m, key) => {
    const url = m[0].replace(/[.,;:!?)\]}'*_~]+$/, '');
    return <span key={key}><a className="link [overflow-wrap:anywhere]" href={url} target="_blank" rel="noopener noreferrer nofollow">{url}</a>{m[0].slice(url.length)}</span>;
  }],
  [/:([a-z0-9_]{2,24}):/, (m, key, ctx) => {
    const emoji = ctx.emojis?.find((e) => e.name === m[1]);
    return emoji ? <img key={key} src={emoji.url} alt={m[0]} title={m[0]} className="inline-block size-[1.4em] object-contain align-[-0.3em]" /> : m[0];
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
  me: string[];
  emojis?: CustomEmoji[];
}

function Spoiler({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const always = useStore(settings, (s) => s.spoilers === 'always');
  return open || always ? <span className="rounded-sm bg-s2 px-1">{children}</span>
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
    out.push(<span key={`m${base}-${at}`} className={`rounded-sm px-1 font-semibold ${me.includes(name) || name === 'todos' ? 'bg-coral text-sobre' : 'bg-[color-mix(in_srgb,var(--color-coral)_22%,transparent)]'}`}>{text.slice(at, from)}</span>);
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

const ONLY_EMOJI = /^(?:(?:\p{RGI_Emoji}|:[a-z0-9_]{2,24}:)\s*){1,8}$/v;
const FACES: [RegExp, string][] = [[/:-?\)/, '🙂'], [/;-?\)/, '😉'], [/:-?\(/, '🙁'], [/:-?D/, '😄'], [/:-?P/i, '😛'], [/:'\(/, '😢'], [/:-?O/i, '😮'], [/<3/, '❤️'], [/<\/3/, '💔'], [/xD/i, '😆']];
/** :) vira 🙂, só quando está solto entre espaços. */
const smile = (text: string) => text.replace(/(?<!\S)\S{2,3}(?!\S)/g, (word) => FACES.find(([face]) => face.exec(word)?.[0] === word)?.[1] ?? word);

export function Markup({ text: raw, names, me, emojis }: { text: string; names: string[]; me: string[]; emojis?: CustomEmoji[] }) {
  const { faces, bigEmoji } = useStore(settings, (s) => s);
  const text = faces && !raw.includes('`') ? smile(raw) : raw;
  const ctx = { emojis, names: [...names, 'todos'].map(nameKey).sort((a, b) => b.length - a.length), me: me.map(nameKey) };
  const quotes = text.split('\n');
  const custom = [...text.matchAll(/:([a-z0-9_]{2,24}):/g)];
  if (bigEmoji && ONLY_EMOJI.test(text) && custom.every((m) => emojis?.some((e) => e.name === m[1]))) return <p className="text-[2.6em] leading-tight">{inline(text, ctx)}</p>;
  if (!text.includes('```') && quotes.some((l) => l.startsWith('> '))) {
    return <div className="[overflow-wrap:anywhere]">{quotes.map((l, i) => l.startsWith('> ') ? <p key={i} className="border-l-2 border-borda pl-3 text-suave">{inline(l.slice(2), ctx)}</p> : <p key={i} className="min-h-[1.4em]">{inline(l, ctx)}</p>)}</div>;
  }
  return <div className="[overflow-wrap:anywhere] whitespace-pre-wrap">{inline(text, ctx)}</div>;
}
