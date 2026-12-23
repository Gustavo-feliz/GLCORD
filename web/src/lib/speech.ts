import type { Activity } from '../../../shared/types.ts';
import { settings } from './settings.ts';

export const canSpeak = 'speechSynthesis' in window;

export function say(text: string) {
  if (!canSpeak || !text) return;
  const words = new SpeechSynthesisUtterance(text);
  words.lang = 'pt-BR';
  words.rate = settings.get().speakRate;
  const voice = speechSynthesis.getVoices().find((v) => v.lang.replace('_', '-') === 'pt-BR');
  if (voice) words.voice = voice;
  speechSynthesis.speak(words);
}
export const hush = () => canSpeak && speechSynthesis.cancel();

/** Lê a mensagem que chegou, se a pessoa pediu. Link inteiro em voz alta não ajuda ninguém. */
export function readAloud({ message }: Activity, here: boolean) {
  const { speak } = settings.get();
  if (speak === 'off' || (speak === 'current' && !here)) return;
  say(`${message.author.name}: ${message.excerpt.replace(/https?:\/\/\S+/g, 'um link').slice(0, 240)}`);
}
