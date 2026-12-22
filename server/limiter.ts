import { HttpError } from './errors.ts';

/** Limite de tentativas por janela de tempo, em memória. */
export class Limiter {
  private readonly hits = new Map<string, number[]>();
  private readonly timer = setInterval(() => this.sweep(), 60_000).unref();

  private recent(key: string, windowMs: number): number[] {
    const since = Date.now() - windowMs;
    return (this.hits.get(key) ?? []).filter((t) => t > since);
  }

  /** Recusa se o limite já foi atingido. Não conta esta chamada. */
  check(key: string, max: number, windowMs: number) {
    const recent = this.recent(key, windowMs);
    if (recent.length < max) return;
    const wait = Math.max(1, Math.ceil((recent[0]! + windowMs - Date.now()) / 60_000));
    throw new HttpError(429, `Muitas tentativas. Espere ${wait} min e tente de novo.`);
  }

  add(key: string, windowMs: number) {
    const recent = this.recent(key, windowMs);
    recent.push(Date.now());
    this.hits.set(key, recent);
  }

  /** Confere e conta. */
  hit(key: string, max: number, windowMs: number) {
    this.check(key, max, windowMs);
    this.add(key, windowMs);
  }

  clear(key: string) {
    this.hits.delete(key);
  }

  private sweep() {
    const since = Date.now() - 60 * 60_000;
    for (const [key, times] of this.hits) if ((times.at(-1) ?? 0) < since) this.hits.delete(key);
  }

  stop() {
    clearInterval(this.timer);
  }
}

export const MINUTE = 60_000;
