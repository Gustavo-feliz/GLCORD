import { call } from '../call/engine.ts';
import { app } from './app.ts';

/** O site foi atualizado e esta aba ficou para trás. Fora de chamada recarrega sozinha, menos com texto pela metade. */
function refresh() {
  const { outdated } = app.get();
  if (!outdated || call.get().phase !== 'idle') return;
  const writing = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')].some((el) => el.value && !['checkbox', 'radio', 'range', 'file'].includes(el.type));
  try {
    // Uma vez por versão: se a página nova não chegar, não fica recarregando sem parar.
    if (writing || sessionStorage.getItem('glcord.versao') === outdated) return;
    sessionStorage.setItem('glcord.versao', outdated);
  } catch {
    return;
  }
  location.reload();
}
app.subscribe(refresh);
call.subscribe(refresh);
