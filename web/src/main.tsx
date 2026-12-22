import { Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './app.css';
import { start } from './lib/app.ts';

// No iPhone o teclado cobre a página em vez de encolher: acompanha a parte visível.
const viewport = window.visualViewport;
if (viewport) {
  const fit = () => {
    document.documentElement.style.setProperty('--tela', `${Math.round(viewport.height)}px`);
    document.documentElement.style.setProperty('--topo', `${Math.round(viewport.offsetTop)}px`);
  };
  viewport.addEventListener('resize', fit);
  viewport.addEventListener('scroll', fit);
  fit();
}

/** Se uma tela quebrar, a pessoa vê o que houve e um botão, em vez de uma página vazia. */
class Guard extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError = (error: Error) => ({ error });
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="mx-auto grid min-h-(--tela) max-w-lg content-center gap-4 p-6">
        <h1 className="text-2xl font-extrabold">Esta tela quebrou.</h1>
        <p className="font-mono text-sm text-suave">{this.state.error.message}</p>
        <button type="button" className="btn btn-main justify-self-start" onClick={() => location.reload()}>Recarregar</button>
      </main>
    );
  }
}

void start();
createRoot(document.getElementById('root')!).render(<Guard><App /></Guard>);
