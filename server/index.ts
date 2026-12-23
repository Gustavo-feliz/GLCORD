import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';

try {
  const config = loadConfig();
  const app = await buildApp(config, { level: 'warn' });
  await app.listen({ host: config.host, port: config.port });
  console.log(`\n  GLCORD no ar: http://localhost:${config.port}\n  Dados em ${config.dataDir}\n${config.relay ? `  Repetidor de chamadas em ${config.relay.address}\n` : ''}  Para desligar: Ctrl+C\n`);

  let closing = false;
  const stop = () => {
    if (closing) return;
    closing = true;
    setTimeout(() => process.exit(0), 3000).unref();
    void app.close().then(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
} catch (error) {
  const e = error as NodeJS.ErrnoException;
  console.error(e.code === 'EADDRINUSE' ? `A porta ${(e as { port?: number }).port ?? ''} já está em uso. Feche o outro programa ou troque PORT no .env.` : e);
  process.exit(1);
}
