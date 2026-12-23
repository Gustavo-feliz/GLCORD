# GLCORD

Servidores com canais de texto e de voz, conversas diretas e chamadas com câmera e tela compartilhada, para você e seus amigos. Até 8 pessoas por chamada.

Tudo fica no seu computador (ou no seu servidor). A voz, a câmera e a tela vão direto de um navegador para o outro; o servidor só apresenta uma pessoa à outra e guarda o chat. Quando a rede bloqueia o caminho direto, a chamada passa pelo repetidor do próprio GLCORD (seção 3).

## 1. Rodar no seu computador (Windows)

1. Instale o **Node.js LTS** em <https://nodejs.org> (versão 22.13 ou mais nova).
2. Abra a pasta do projeto e dê dois cliques em **`iniciar.bat`**. Na primeira vez ele instala tudo.
3. Quando aparecer `GLCORD no ar`, abra <http://localhost:3000>.

Pelo terminal é a mesma coisa:

```
npm ci
npm start
```

Para testar sozinho, abra uma segunda conta em uma janela anônima e entre com o código da primeira.

Para desligar, feche a janela ou aperte `Ctrl+C`.

### Atualizar de uma versão anterior

1. Desligue o GLCORD.
2. Copie a pasta `data` para outro lugar, por garantia.
3. Extraia o zip novo por cima da pasta atual, aceitando substituir os arquivos. A pasta `data` não vem no zip, então contas, amigos, chamadas e mensagens continuam lá.
4. Abra o `iniciar.bat`. O banco se atualiza sozinho na primeira vez. Depois disso, a versão antiga não abre mais esse banco: para voltar, use a cópia do passo 2.

## Usar

- **Criar um servidor:** botão `+` na barra da esquerda. Escolha um modelo (amigos, jogos, estudo ou vazio) e ele já vem com os canais prontos. Mande o convite `SV-…` para os amigos; o link também serve para quem ainda não tem conta.
- **Cuidar do servidor:** clique no nome dele, depois em Configurações do servidor. Ali ficam cargos, canais privados, modo lento, limite de pessoas na voz, emojis próprios, boas-vindas e o registro do que foi feito.
- **Botão direito** em servidor, canal, pessoa ou mensagem abre as opções dele: apelido, castigo, levar para outro canal de voz, silenciar, copiar link.
- **Música na chamada:** botão da nota musical, ou `/tocar <link do YouTube>` no chat. Também aceita arquivo (MP3, M4A, OGG, WAV, FLAC). Todos ouvem no mesmo ponto; o volume é de cada um. Outros comandos: `/pular`, `/pausar`, `/continuar`, `/parar`, `/fila`, `/volume 40`.
- **Voz conectada**, embaixo à esquerda, mostra o ping e se a chamada está direta ou pelo repetidor.
- **Conversa direta e ligação:** clique em um amigo na tela inicial.
- **Chamada rápida:** Criar chamada, na tela inicial, gera um código `GL-…` que funciona sem servidor nenhum.
- **Ir para qualquer lugar:** `Ctrl + K`.
- **Suas configurações:** botão ao lado do seu nome, embaixo à esquerda.

## 2. Abrir para os amigos (Tailscale Funnel)

O Funnel dá um endereço `https://` fixo para o seu computador, sem mexer no roteador. Os amigos não instalam nada. Ele está em todos os planos do Tailscale, inclusive o gratuito.

1. Instale o Tailscale em <https://tailscale.com/download> e entre com a sua conta.
2. Deixe o GLCORD aberto (`iniciar.bat`).
3. Dê dois cliques em **`abrir-para-amigos.bat`**. Ele roda `tailscale funnel --bg 3000`.
4. Na primeira vez aparece um link do Tailscale para você autorizar o Funnel. Abra, aceite e, se for preciso, rode o `.bat` de novo.
5. Ele mostra o seu endereço, algo como `https://seu-pc.nome-da-rede.ts.net`. Mande para os amigos.

Bom saber:

- Na primeira vez o endereço pode levar até 10 minutos para funcionar fora da sua casa.
- O computador precisa ficar ligado, sem suspender, com o GLCORD aberto.
- Entre você também pelo endereço `https://...ts.net`. Assim os links que você copia já servem para os amigos.
- O site e os arquivos do chat passam pelo Funnel, que tem limite de velocidade. A chamada não passa por ele.
- Para fechar para a internet: `tailscale funnel reset`.

**Antes de mandar o link**, vale preencher o `SIGNUP_CODE` (seção 6): só cria conta quem souber o código.

## 3. Railway (no ar direto do GitHub, sem mexer em servidor)

1. Em [railway.com](https://railway.com), crie um projeto com **Deploy from GitHub repo** e escolha este repositório. O `Dockerfile` já é usado sozinho.
2. Antes de criar contas, adicione um **volume** ao serviço com o caminho `/app/data`. **Sem ele, contas e mensagens somem a cada atualização.**
3. Em **Settings > Networking**, clique em **Generate Domain**. O endereço já vem com HTTPS.
4. Ainda em **Networking**, crie um **TCP Proxy** para a porta `3478`. É por ele que a chamada passa quando a rede de alguém bloqueia a conexão direta. O GLCORD acha o endereço sozinho; no registro aparece `Repetidor de chamadas em …` (se não aparecer, faça um novo deploy). O domínio precisa apontar para a porta `8080`. **Sem isso, algumas pessoas entram na mesma chamada e não se ouvem.**
5. Em **Variables**, se quiser, preencha `SIGNUP_CODE` (só cria conta quem souber o código) e `MAX_UPLOAD_MB` (no plano grátis o disco é pequeno: use `50`).

Cada `git push` no repositório atualiza o site. Deixe **uma réplica só**: quem está online e em chamada fica na memória do servidor.

## 4. Servidor próprio (no ar com o seu computador desligado)

Precisa de um servidor Linux com Docker e de um domínio apontando para o IP dele, com as portas 80 e 443 abertas.

```
git clone <seu repositório> glcord && cd glcord
cp .env.example .env
nano .env            # preencha DOMAIN e, de preferência, SIGNUP_CODE
docker compose --profile dominio up -d --build
```

O Caddy cuida do HTTPS sozinho. Abra `https://seu-dominio`.

Para levar as contas e o histórico do seu computador, copie a pasta `data` para dentro da pasta do projeto no servidor antes de subir.

Atualizar: `git pull && docker compose --profile dominio up -d --build`.

A Vercel não roda o GLCORD: ela não guarda arquivos em disco, e é ali que ficam as contas, as mensagens e os envios. O `vercel.json` só faz o endereço da Vercel levar para o site no Railway. Se o endereço do Railway mudar, troque ali também.

### Quando a rede bloqueia a conexão direta

Algumas redes, principalmente de celular, bloqueiam o caminho direto entre duas pessoas. O GLCORD tem um repetidor embutido para isso: preencha `RELAY_PUBLIC=seu-dominio:3478` no `.env` abra a porta 3478 (TCP) no firewall e, no `docker-compose.yml`, acrescente `"3478:3478"` na linha `ports` do `glcord`.

Para muita gente em chamada ao mesmo tempo, um servidor TURN separado (coturn) rende mais, porque também usa UDP. No servidor próprio:

1. No `.env`, preencha:
   ```
   PUBLIC_IP=<IP público do servidor>
   TURN_SECRET=<um texto longo e aleatório>
   TURN_URLS=turn:seu-dominio:3478?transport=udp,turn:seu-dominio:3478?transport=tcp
   ```
2. Abra no firewall as portas 3478 (TCP e UDP) e 49160 a 49260 (UDP).
3. Rode `docker compose --profile dominio --profile turn up -d --build`.

As senhas do TURN são criadas pelo GLCORD para cada pessoa e vencem em 12 horas. Se o GLCORD roda no seu computador, `TURN_URLS` e `TURN_SECRET` podem apontar para um coturn em outro servidor.

## 5. Backup

Tudo está na pasta **`data`**: contas, amigos, códigos, mensagens, fotos e arquivos.

1. Desligue o GLCORD (`Ctrl+C` ou `docker compose stop`).
2. Copie a pasta `data` inteira para outro lugar.
3. Ligue de novo.

Para restaurar, coloque a pasta de volta. Copie sempre a pasta inteira, com o GLCORD desligado: com ele ligado a cópia do banco pode sair incompleta.

## 6. Ajustes

Copie `.env.example` para `.env`, mude o que quiser e reinicie.

| Nome | Para que serve |
| --- | --- |
| `PORT` | Porta do site. Padrão: 3000. Se mudar, troque também no `abrir-para-amigos.bat`. |
| `SIGNUP_CODE` | Se preenchido, só cria conta quem souber. |
| `MAX_UPLOAD_MB` | Tamanho máximo de cada arquivo. Padrão: 500. |
| `DATA_DIR` | Onde ficam os dados. Padrão: `data`. |
| `STUN_URLS` | Ajuda os navegadores a se acharem. Já vem pronto. |
| `RELAY_PUBLIC`, `RELAY_PORT` | Repetidor embutido: endereço que os outros alcançam (`dominio:porta`) e porta em que ele escuta. No Railway não precisa preencher. |
| `YOUTUBE_API_KEY` | Liga a busca de música pelo nome. Sem ela, só por link. |
| `TURN_URLS`, `TURN_SECRET` | Servidor TURN separado, opcional. |

**Buscar música pelo nome (opcional).** O Google dá uma chave de graça, com limite de 100 buscas por dia:

1. Em [console.cloud.google.com](https://console.cloud.google.com), crie um projeto e ative a **YouTube Data API v3**.
2. Em **Credenciais**, crie uma **chave de API** e restrinja a chave a essa API.
3. Coloque em `YOUTUBE_API_KEY` (no Railway, em **Variables**).

**Alguém esqueceu a senha?** Rode no computador do servidor. Ele mostra uma senha nova:

```
npm run senha -- "Nome da pessoa"
```

No Docker: `docker compose exec glcord node dist/server/reset-password.js "Nome da pessoa"`.

## 7. O que os navegadores não deixam

- Celular não compartilha a própria tela pelo navegador. O botão some e a pessoa assiste normalmente.
- O som da tela depende do navegador e do sistema. No Chrome e no Edge do Windows, marque a opção de compartilhar o áudio na janela de escolha. Firefox e Safari não enviam.
- "Apertar para falar" só funciona com o GLCORD na frente: o navegador não enxerga teclas quando outro programa está aberto.
- Avisos no computador aparecem enquanto a aba do GLCORD estiver aberta, mesmo atrás de outra janela.
- A música do YouTube toca no player oficial, no navegador de cada pessoa: por isso o vídeo fica à vista, pode ter anúncio para alguns e o som sai na caixa padrão do aparelho. Se não começar para alguém, aparece um botão para ligar o som, e o motivo fica no registro do servidor. Alguns vídeos são proibidos de tocar fora do YouTube, e o site avisa.
- No iPhone a página não controla o volume: dá para silenciar uma pessoa, não para abaixar.
- Quem compartilha envia uma cópia da tela para cada pessoa que assiste. Com muita gente, a internet de quem compartilha é o limite.

## 8. Mexer no código

```
npm run dev:server   # servidor em http://localhost:3000
npm run dev:web      # interface em http://localhost:5173, com atualização na hora
npm run typecheck
npm test             # regras, API, segurança e reinício do servidor
npm run test:e2e     # navegadores de verdade; rode npm run build antes. Usa o Chrome e o ffmpeg
```

`REDE=1 npx playwright test rede` (Linux, como root) põe cada navegador em uma rede separada e testa queda de internet, troca de IP e TURN.

| Pasta | O que tem |
| --- | --- |
| `server/` | Fastify, Socket.IO, SQLite e as migrations |
| `shared/` | Tipos e constantes usados pelos dois lados |
| `web/src/call/` | WebRTC: conexões, dispositivos e ajuste de banda |
| `web/src/chat/` | Chat e envio de arquivos em partes |
| `web/src/shell/` | Moldura: servidores, canais, conversas e rodapé |
| `web/src/settings/` | Configurações da pessoa e do servidor |
| `web/src/screens/`, `web/src/ui/` | Telas e componentes |
