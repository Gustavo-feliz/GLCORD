import { settings } from './settings.ts';

const make = (hour12: boolean) => ({
  clock: new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', hour12 }),
  full: new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12 }),
});
const formats = { 24: make(false), 12: make(true) };
const now = () => formats[settings.get().hour24 ? 24 : 12];

export const clock = (time: number) => now().clock.format(time);
export const full = (time: number) => now().full.format(time);
