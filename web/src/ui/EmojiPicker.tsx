import { useState } from 'react';
import { REACTIONS } from '../../../shared/constants.ts';
import type { CustomEmoji } from '../../../shared/types.ts';
import { readLocal, writeLocal } from '../lib/store.ts';

const split = (text: string) => text.trim().split(/\s+/);
const GROUPS: [string, string[]][] = [
  ['Caras', split('😀 😃 😄 😁 😆 😅 🤣 😂 🙂 🙃 😉 😊 😇 🥰 😍 🤩 😘 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🤫 🤔 🫡 🤐 🤨 😐 😑 😶 😏 😒 🙄 😬 😮‍💨 🤥 😌 😔 😪 😴 😷 🤒 🤢 🤮 🥵 🥶 🥴 😵 🤯 🤠 🥳 😎 🤓 🧐 😕 😟 🙁 😮 😯 😲 😳 🥺 😦 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 💀 💩 🤡 👻 👽 🤖')],
  ['Gestos', split('👍 👎 👌 🤌 🤏 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ ✋ 🤚 🖐️ 👋 🫶 👏 🙌 🤲 🤝 🙏 💪 👀 🧠 🫠 🤷 🤦 🏃 💃 🕺')],
  ['Coisas', split('❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 💯 🔥 ✨ ⭐ 🌟 💥 💫 🎉 🎊 🎁 🏆 🥇 ⚽ 🏀 🏐 🎮 🕹️ 🎲 🎯 🎧 🎤 🎵 🎬 📸 💻 📱 💡 📌 📎 ✅ ❌ ⚠️ ❓ ❗ 🚀 🚗 ✈️ 🏖️ 🌧️ ☀️ 🌙')],
  ['Comida e bicho', split('🍕 🍔 🍟 🌭 🍿 🍗 🍣 🍝 🍫 🍩 🍪 🎂 🍺 🍻 🥂 ☕ 🧉 🥤 🍉 🍌 🍓 🥑 🐶 🐱 🐭 🦊 🐻 🐼 🐸 🐵 🐔 🦆 🦉 🐝 🐢 🐍 🐙 🦈 🐬 🦖')],
];

/** Os mais usados vêm primeiro. */
export const favorites = () => [...new Set([...readLocal<string[]>('emoji', []), ...REACTIONS])].slice(0, 6);
export function noteEmoji(emoji: string) {
  writeLocal('emoji', [emoji, ...readLocal<string[]>('emoji', []).filter((e) => e !== emoji)].slice(0, 24));
}

export function EmojiPicker({ pick, custom = [], place }: { pick: (emoji: string) => void; custom?: CustomEmoji[]; place?: string }) {
  const [recent] = useState(() => readLocal<string[]>('emoji', []));
  const groups = recent.length ? [['Recentes', recent] as [string, string[]], ...GROUPS] : GROUPS;
  return (
    <div className="max-h-72 overflow-y-auto overscroll-contain p-1">
      {custom.length > 0 && (
        <section>
          <h3 className="px-1.5 pt-2 pb-1 text-xs font-semibold text-fraco">{place}</h3>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(40px,1fr))]">
            {custom.map((e) => <button key={e.id} type="button" aria-label={`:${e.name}:`} title={`:${e.name}:`} className="grid h-10 place-items-center rounded-sm transition-colors hover:bg-s2" onClick={() => pick(`:${e.name}:`)}><img src={e.url} alt="" className="size-7 object-contain" /></button>)}
          </div>
        </section>
      )}
      {groups.map(([name, list]) => (
        <section key={name}>
          <h3 className="px-1.5 pt-2 pb-1 text-xs font-semibold text-fraco">{name}</h3>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(40px,1fr))]">
            {list.map((e) => <button key={e} type="button" aria-label={e} className="grid h-10 place-items-center rounded-sm text-[22px] transition-colors hover:bg-s2" onClick={() => (noteEmoji(e), pick(e))}>{e}</button>)}
          </div>
        </section>
      ))}
    </div>
  );
}
