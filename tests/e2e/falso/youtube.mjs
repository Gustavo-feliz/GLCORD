// Carregado no servidor de teste: responde no lugar do YouTube, que não é alcançado daqui.
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (!url.startsWith('https://www.youtube.com/oembed')) return real(input, init);
  const id = /v%3D([\w-]{11})/.exec(url)[1];
  if (id === 'proibido__1') return new Response('Unauthorized', { status: 401 });
  return Response.json({ title: `Clipe ${id.split('_')[0]}`, author_name: 'Banda de Teste' });
};
