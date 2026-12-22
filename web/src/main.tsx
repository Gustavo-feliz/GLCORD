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

void start();
createRoot(document.getElementById('root')!).render(<App />);
