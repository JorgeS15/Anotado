# Anotado

**Português** · [English](README.en.md)

O Anotado é uma aplicação de notas e listas com contas privadas, alojada no teu próprio servidor Docker.
Podes editar notas offline na **app Android** ou na **aplicação web (PWA)** e sincronizá-las entre dispositivos.

**[Descarregar o APK oficial v1.7.1](https://github.com/JorgeS15/Anotado/releases/download/v1.7.1/anotado-1.7.1.apk)** · [Notas da versão](https://github.com/JorgeS15/Anotado/releases/tag/v1.7.1)

[Instalar o servidor](#instalação-docker) · [Configurar o Android](#app-android) · [Instalar a PWA](#aplicação-web-pwa) · [Atualizar](#atualizar-para-a-v171) · [Resolver problemas de sincronização](#sincronização-e-recuperação)

<p align="center">
  <img src="docs/screenshot-desktop.png" alt="O Anotado no PC: notas coloridas em grelha, com checklists e notas de texto" width="640">
  <img src="docs/screenshot-mobile-note.png" alt="Uma checklist aberta no telemóvel" width="180">
</p>

## Funcionalidades

- **Notas e listas** com modelos, subitens, formatação, pré-visualização, histórico e gravação automática.
- **Organização** por pastas, etiquetas e nove cores com nomes editáveis. Podes combinar filtros, fixar notas, arquivá-las e selecionar várias de uma vez.
- **Anexos offline** com imagens e documentos, até 10 ficheiros e 4 MiB por nota.
- **Pesquisa** global sem distinção de acentos e pesquisa dentro da nota. Vistas em grelha, lista e modo compacto.
- **Android** com lembretes locais, bloqueio biométrico opcional e sincronização nos dois sentidos em segundo plano.
- **Personalização** com temas claro e escuro, cor de destaque, letra, tamanho e espaçamento. Interface em português e inglês.
- **Acesso** por palavra-passe ou passkey, com gestão de sessões. O lixo é esvaziado ao fim de 30 dias por omissão.
- **Backups** diários no servidor, importação e exportação JSON, [importação do ColorNote](#importar-do-colornote), impressão e exportação de notas em Markdown.
- **[Automações](docs/automacoes.md)** com Home Assistant, Atalhos do iPhone ou Tasker para criar notas e acrescentar itens a listas.

Consulta o [histórico de versões](CHANGELOG.md) e os [planos de desenvolvimento](ROADMAP.md).

## Novidades da v1.7.1

- Ao eliminares uma nota definitivamente, a app liberta o espaço dos anexos quando nenhuma outra nota, versão local ou edição pendente precisar deles.
- Quando reabres o histórico, as páginas já consultadas continuam disponíveis offline enquanto o servidor conservar essas versões. Para restaurar uma versão sem rede, os anexos têm de estar no dispositivo.
- O servidor escreve os backups diários e as exportações JSON uma nota de cada vez. As transferências e os envios para WebDAV usam blocos, mesmo com encriptação. Os backups JSON anteriores continuam a funcionar.

## Instalação (Docker)

Se já tens um servidor Anotado, passa à [configuração do Android](#app-android) ou à [PWA](#aplicação-web-pwa).

Para uma instalação nova em `amd64` ou `arm64`, guarda o exemplo abaixo como `docker-compose.yml`.
Na mesma pasta, cria um ficheiro `.env` com a linha `ANOTADO_PASSWORD=` seguida da tua palavra-passe.
O exemplo usa a porta local 4008 para o [Caddy](#caddy) no mesmo servidor.

```yaml
# docker-compose.yml
services:
  anotado:
    image: ghcr.io/jorges15/anotado:latest
    container_name: anotado
    restart: unless-stopped
    environment:
      ANOTADO_PASSWORD: "${ANOTADO_PASSWORD:?Define ANOTADO_PASSWORD no ficheiro .env}"
      TZ: Europe/Lisbon
    volumes:
      - ./data:/data
    ports:
      - "127.0.0.1:4008:4008"
```

```sh
mkdir -p data && sudo chown 1000:1000 data   # o contentor corre como utilizador 1000
docker compose up -d
curl -fsS http://127.0.0.1:4008/api/health
```

Para usares o [docker-compose.yml do repositório](docker-compose.yml), substitui a palavra-passe de exemplo e ajusta a publicação da porta como no exemplo acima. O servidor recusa a palavra-passe `muda-esta-password`.

O último comando deve devolver `"ok":true` e a versão. Configura [HTTPS](#caddy) antes de ligares o telemóvel.

### Variáveis de ambiente

| Variável           | Obrigatória | Descrição                                                                    |
| ------------------ | ----------- | ---------------------------------------------------------------------------- |
| `ANOTADO_USERS` | não | Contas privadas adicionais em formato JSON. Ver abaixo. |
| `ANOTADO_PASSWORD` | sim         | Password de acesso inicial. Pode ser mudada na app (Menu → Segurança e sessões); mudar esta variável volta a dar-lhe prioridade, por exemplo se esqueceres a da app. |
| `PORT`             | não         | Porta HTTP (por omissão `4008`).                                             |
| `SESSION_SECRET`   | não         | Segredo das sessões. Se não for definido, é gerado e guardado na base de dados. |
| `BACKUP_KEEP`      | não         | Quantos backups diários guardar (por omissão `30`; `0` desliga).             |
| `BACKUP_DIR`       | não         | Pasta dos backups diários (por omissão `/data/backups`). Pode ser outro volume, por exemplo um NAS. |
| `BACKUP_WEBDAV_URL` | não        | Pasta WebDAV para onde copiar cada backup diário (Nextcloud, NAS…). Ver abaixo. |
| `BACKUP_WEBDAV_USER` / `BACKUP_WEBDAV_PASSWORD` | não | Credenciais da pasta WebDAV. |
| `BACKUP_ENCRYPTION_KEY` | não     | Frase-passe (16+ caracteres) para encriptar as cópias enviadas para o WebDAV. |
| `TRASH_DAYS`       | não         | Dias que as notas ficam no lixo antes de serem apagadas (por omissão `30`).  |
| `ANOTADO_API_TOKEN` | não        | Token para automações (24+ caracteres). Ver [Automações](docs/automacoes.md). |
| `TRUST_PROXY`      | não         | `true` (por omissão) atrás do Caddy; `false` se a porta estiver exposta diretamente. |
| `AUTH_HEADER`      | não         | Login único pelo Authelia, Authentik ou outro proxy: o cabeçalho com o utilizador autenticado (ex.: `Remote-User`). Ver abaixo. |
| `AUTH_USERS`       | não         | Identidades do proxy autorizadas a entrar na conta principal, separadas por vírgulas. Obrigatório com `AUTH_HEADER` e contas adicionais ativas. |
| `VAPID_SUBJECT`    | não         | Contacto enviado aos serviços de notificações (`mailto:…` ou `https://…`). |
| `UPDATE_CHECK`     | não         | `false` para não verificar uma vez por dia se há uma versão nova no GitHub.  |
| `ANDROID_CERT_FINGERPRINTS` | não | Impressões digitais SHA-256 (separadas por vírgulas) de outras compilações da app Android, além da oficial. |
| `LOG_LEVEL`        | não         | Detalhe dos logs (`docker logs anotado`): `error`, `warn`, `info` (por omissão: arranque, cada pedido à API, logins e erros) ou `debug` (também ficheiros estáticos e health checks). |
| `TZ`               | não         | Fuso horário.                                                                |

Os dados ficam em `/data/anotado.db` (SQLite). Por omissão, o servidor guarda os últimos 30 backups diários em `/data/backups/anotado-AAAA-MM-DD.json`. Consulta [Backups e restauro](#backups-e-restauro).

#### Cópia dos backups para fora do servidor

Os backups ficam no mesmo disco que a base de dados. Para os guardar também noutro sítio, indica
uma pasta WebDAV. O servidor envia os backups da conta principal e repete os envios falhados na hora seguinte.

```yaml
      BACKUP_WEBDAV_URL: https://nuvem.exemplo.pt/remote.php/dav/files/jorge/Anotado/
      BACKUP_WEBDAV_USER: jorge
      BACKUP_WEBDAV_PASSWORD: "${BACKUP_WEBDAV_PASSWORD}"
```

No Nextcloud, cria antes a pasta `Anotado` e usa uma palavra-passe de aplicação
(Definições → Segurança). Define `BACKUP_WEBDAV_PASSWORD` no ficheiro privado `.env`. O estado da última cópia aparece em **Menu → Servidor e backups**.

Com `BACKUP_ENCRYPTION_KEY` (por exemplo `openssl rand -base64 24`), as cópias remotas saem
encriptadas (AES-256-GCM, `anotado-AAAA-MM-DD.json.enc`): quem tiver acesso ao Nextcloud ou ao NAS
não as consegue ler. Os backups locais continuam legíveis, para o restauro na app. **Guarda a
frase-passe noutro sítio**: sem ela, as cópias remotas não se abrem. Para decifrar uma cópia, usa o contentor configurado com a mesma chave.

```sh
docker exec -i anotado node src/decrypt-backup.ts < anotado-2026-01-01.json.enc > backup.json
```

O `backup.json` importa-se em **Menu → Importar backup**.

A verificação de versões só pede a última release pública do Anotado à API do GitHub; não envia
nada sobre o teu servidor.

### Versões da imagem

| Tag                    | Quando é atualizada                              |
| ---------------------- | ------------------------------------------------ |
| `latest`               | A cada merge para `main`                         |
| `1.7.1`, `1.7`, `1`    | Quando uma versão nova chega ao `main` (release automática) |
| `sha-xxxxxxx`          | Cada imagem publicada pelo CI                    |

Para fixar uma versão, usa por exemplo `ghcr.io/jorges15/anotado:1.7.1`. As alterações de cada versão
estão no [CHANGELOG](CHANGELOG.md).

### Caddy

```caddyfile
notas.teudominio.pt {
    reverse_proxy 127.0.0.1:4008
}
```

O exemplo pressupõe que o Caddy corre diretamente no servidor. Se o Caddy e o Anotado
partilharem uma rede Docker, usa `reverse_proxy anotado:4008`.
Configura o domínio com HTTPS e mantém a porta 4008 fora do acesso público.

### Login único (Authelia, Authentik)

Se já usas o Authelia, o Anotado pode aceitar o início de sessão através do Caddy. Neste exemplo, os três serviços partilham a mesma rede Docker.

```caddyfile
notas.teudominio.pt {
    forward_auth authelia:9091 {
        uri /api/authz/forward-auth
        copy_headers Remote-User
    }
    reverse_proxy anotado:4008
}
```

```yaml
      AUTH_HEADER: Remote-User
      AUTH_USERS: jorge        # conta principal
```

Põe o site **inteiro** atrás do `forward_auth`: é o proxy que garante que o cabeçalho não vem do
browser. O Anotado só o lê com `TRUST_PROXY` ligado (o valor por omissão). A password, as passkeys e
a verificação em dois passos continuam a funcionar.

### Contas privadas no mesmo servidor

Sem `ANOTADO_USERS`, o início de sessão mantém-se igual. Para adicionar contas, coloca `ANOTADO_USERS: "${ANOTADO_USERS}"` em `environment` no Compose. Define a variável no ficheiro privado `.env` e substitui os exemplos por palavras-passe diferentes com pelo menos oito caracteres.

```dotenv
ANOTADO_USERS='{"ana":"<password-ana>","rui":"<password-rui>"}'
```

Executa `docker compose up -d`. Usa o mesmo endereço e entra como `admin` com a palavra-passe atual ou com o nome e a palavra-passe de outra conta. Os nomes começam por uma letra minúscula de a a z e podem incluir letras minúsculas sem acentos, algarismos, hífen e sublinhado até 32 caracteres. Termina a sessão antes de trocar de conta. Em dispositivos partilhados, usa perfis separados porque a app guarda dados locais para funcionar offline.

Cada conta adicional tem a sua base de dados em `DATA_DIR/users/<nome>` e backups diários em `BACKUP_DIR/users/<nome>`. Remover a entrada desativa o acesso ao servidor após o reinício e conserva os dados. Reutilizar o nome reabre a mesma biblioteca. Não há registo público nem partilha de notas. O token da API, o envio para WebDAV e o acesso pelo proxy aplicam-se apenas à conta original. Se usas login pelo proxy, limita explicitamente `AUTH_USERS` ao proprietário.

## App Android

O [APK oficial](https://github.com/JorgeS15/Anotado/releases/download/v1.7.1/anotado-1.7.1.apk) inclui a interface e usa o WebView do Android. Mantém o WebView atualizado. **Não precisas de instalar o Chrome nem o Brave.**

1. Instala o APK e abre o Anotado com ligação ao servidor.
2. Introduz o domínio, por exemplo `notas.teudominio.pt`, e toca em **Abrir**. O servidor tem de responder por HTTPS na raiz do domínio. Um endereço como `https://exemplo.pt/notas` não funciona.
3. Inicia sessão e aguarda a primeira sincronização. Toca na nuvem para confirmar a última atualização. A partir daqui podes fechar e reabrir a app, consultar anexos guardados e editar notas sem rede.

Para mudar de servidor, mantém o ícone premido e escolhe **Mudar de servidor**. Podes também criar uma nota ou checklist pelos atalhos do ícone e enviar texto ou ligações para o Anotado pelo menu **Partilhar** do Android.

Em **Menu → Definições Android** podes permitir notificações, autorizar alarmes exatos e ativar
o bloqueio local com biometria ou código do dispositivo. O bloqueio é opcional, aplica-se ao abrir
a app e ao voltar do segundo plano e oculta os títulos nos avisos. Não substitui a autenticação
do servidor nem encripta a base de dados. O botão Voltar fecha primeiro o menu, diálogo ou editor
ativo. As ligações externas abrem na aplicação escolhida pelo Android.

### Sincronização em segundo plano no Android

Após iniciares sessão, o WorkManager procura alterações às notas e definições partilhadas
a cada 15 minutos, quando há ligação. O Android pode adiar a execução para poupar bateria.
A app recebe alterações mesmo fechada e atualiza os alarmes locais. Se um lembrete for criado
noutro dispositivo pouco antes da hora marcada, pode não chegar a tempo.

A tarefa também envia as edições, eliminações e definições pendentes depois de confirmar a sessão.
Se a ligação cair, os dados ficam na fila para a próxima tentativa. Em **Menu → Definições Android** podes desligar
a tarefa ou consultar a última verificação bem-sucedida. Terminar sessão ou mudar de servidor
cancela a tarefa anterior. Depois de uma paragem forçada, volta a abrir a app.

## Aplicação web (PWA)

Se preferires usar o navegador, abre o endereço HTTPS do servidor e inicia sessão.

- **Android ou computador** — escolhe **Menu do Anotado → Instalar app** quando disponível ou usa a opção de instalação do navegador.
- **iPhone** — abre o endereço no Safari e escolhe **Partilhar → Adicionar ao ecrã principal**.

O APK e a PWA têm sessões e armazenamento separados. Antes de mudares de um para o outro, sincroniza as edições pendentes na instalação de origem. Depois inicia sessão na outra e confirma que as notas chegaram.

## Atualizar para a v1.7.1

1. Em cada dispositivo, toca na nuvem e escolhe **Sincronizar agora**. Confirma que não há alterações pendentes. Guarda uma cópia em **Menu → Exportar backup** antes de atualizar. Guarda também uma cópia consistente da pasta de dados do servidor. A exportação JSON não inclui o histórico nem as definições das contas.
2. Atualiza primeiro o servidor. Se usas uma versão fixa, altera a imagem para `ghcr.io/jorges15/anotado:1.7.1`. Na pasta do ficheiro Compose, executa os comandos abaixo.

   ```sh
   docker compose pull anotado
   docker compose up -d anotado
   ```

3. Confirma a versão em `https://notas.teudominio.pt/api/health`, usando o teu domínio.
4. Instala o [APK v1.7.1](https://github.com/JorgeS15/Anotado/releases/download/v1.7.1/anotado-1.7.1.apk) sobre a versão oficial anterior, sem desinstalar nem limpar os dados. Na PWA, escolhe **Atualizar** quando surgir o aviso.

Clientes antigos podem receber uma recusa ao alterar definições ou esvaziar o lixo. Atualiza-os antes de repetir a operação.

Se vieres de uma versão anterior à 1.7.0, o servidor migra os anexos e o histórico no primeiro arranque. Para voltares a uma versão anterior à migração, precisas da base de dados original. A sincronização recebe as alterações desde a última revisão válida e descarrega os ficheiros em falta. Podes restaurar versões já consultadas sem rede se os anexos estiverem no dispositivo. O Android entrega lembretes com até 24 horas de atraso.

## Organizar e editar notas

- Usa o ícone de pasta no editor para atribuir uma pasta, etiquetas separadas por vírgulas e uma cor.
  Na lista, o mesmo ícone filtra por pasta e por todas as etiquetas selecionadas. Escolhe **Sem pasta** para encontrar as notas por organizar. Usa o lápis para mudar o nome de uma pasta ou etiqueta em todas as notas.
- O clipe permite juntar imagens (PNG, JPEG, GIF, WebP), PDF, texto, CSV, DOCX, XLSX, PPTX, ODT e ODS.
  Cada nota aceita até 10 anexos e 4 MiB no total. Toca numa imagem para a veres em ecrã inteiro e escolhe **Descarregar** para a guardar. Os anexos sincronizados ficam disponíveis offline e integram os backups JSON.
- Seleciona texto e usa **B**, *I* ou o S rasurado. A pré-visualização mostra a formatação sem
  os marcadores Markdown. Em ecrãs estreitos, as ferramentas distribuem-se por várias linhas.
- A lupa do editor ou Ctrl+F procura no título, texto e itens da lista. Usa as setas para navegar.
- Em **Menu → Personalização avançada**, escolhe a letra, o espaçamento e a cor de destaque deste dispositivo.

## Sincronização e recuperação

O Anotado guarda as edições no dispositivo antes de as enviar. Com a app aberta e ligada, as alterações chegam em tempo real. Quando o servidor e a cópia local estão em dia, a verificação evita descarregar as notas e os anexos novamente.

Toca na **nuvem** para ver a última atualização, o último envio, a última falha e as alterações pendentes.

| Situação | O que fazer |
| --- | --- |
| Uma nota foi editada em dois dispositivos | Procura uma cópia com o sufixo `(conflito)` e compara os textos antes de apagar uma das versões. |
| A eliminação foi cancelada | A nota mudou no servidor ou saiu do lixo. Revê a versão recuperada antes de voltar a eliminá-la. |
| Outro dispositivo eliminou uma nota que editaste offline | Escolhe **Guardar uma cópia** para recuperar a edição como uma nova nota, sem reativar o lembrete. |
| O servidor recusou uma nota | Lê o motivo, corrige a nota ou escolhe **Sincronizar agora** para repetir o envio. As restantes notas continuam a sincronizar. |
| Há um conflito nas definições | Escolhe as definições do servidor ou as deste dispositivo. A escolha substitui o conjunto completo de nomes de cores, modelos e ordem manual. |

Desde a v1.6.1, o servidor conserva os identificadores das notas eliminadas definitivamente, sem o respetivo conteúdo, para impedir que uma edição atrasada as volte a criar. Uma importação ou um restauro explícito pode recuperar o identificador original.

### Backups e restauro

- **Menu → Exportar backup** guarda as notas e os anexos deste dispositivo em JSON. **Menu → Importar backup** envia o ficheiro para o servidor e requer ligação.
- Nas importações grandes, todos os lotes são validados antes da primeira gravação. Se a ligação falhar, mantém a app aberta e o ficheiro disponível. **Retomar** repete o primeiro lote por confirmar. Os lotes já confirmados ficam guardados.
- **Menu → Servidor e backups** permite descarregar ou restaurar uma cópia diária. O restauro inclui os lembretes e mantém as notas criadas depois do backup. Para recuperar apenas o conteúdo de uma nota, abre **Mais opções → Histórico** no editor.

## Lembretes

No editor, o sino define um lembrete (daqui a 1 hora, amanhã às 9:00, ou uma data à escolha).
No APK, o Android agenda os lembretes das notas já sincronizadas ou criadas neste dispositivo.
Funcionam sem internet e com a app fechada. Toca na notificação para abrir a nota. Após reiniciar
o dispositivo, os alarmes são repostos quando o desbloqueias. Sem autorização para alarmes exatos,
o Android pode atrasá-los. Depois de **Forçar paragem**, volta a abrir a app. Alterações feitas
noutros dispositivos só chegam após sincronizar. Se também usas a PWA, podes desligar as notificações
nessa instalação para evitar avisos duplicados.

Na PWA, o servidor envia uma notificação a todos os dispositivos onde as notificações estão
ativas, mesmo com a app fechada; tocar na notificação abre a nota.

- Da primeira vez que defines um lembrete num dispositivo, o browser pede autorização para notificações.
  Podes ativá-las, desativá-las ou enviar um teste em **Menu → Servidor e backups**.
- No iPhone, as notificações só funcionam com a app instalada no ecrã principal (iOS 16.4 ou mais recente).
- As notificações passam pelo serviço de push do browser (Google, Apple ou Mozilla), encriptadas:
  esse serviço não consegue ler o conteúdo. O servidor precisa de poder fazer pedidos HTTPS para fora.

## Importar do ColorNote

1. No ColorNote, faz um backup (**Definições → Backup**). O ficheiro fica em `data/colornote/backup`
   (normalmente `.doc` ou `.dat`).
2. No Anotado: **Menu → Importar do ColorNote**, escolhe o ficheiro e a password do backup
   (por omissão `0000`).
3. Escolhe a cor do Anotado para cada cor do ColorNote (há exemplos de notas para ajudar) e importa.

As checklists, notas arquivadas e datas são mantidas. Importar o mesmo backup outra vez atualiza
as notas em vez de as duplicar. O formato do ColorNote não é público: se o teu backup não for
reconhecido, abre uma issue.

## Automações

Com `ANOTADO_API_TOKEN` definido, outras apps podem criar notas e acrescentar itens a uma checklist
pelo nome, por exemplo para dizer ao Home Assistant *"adiciona leite à lista de compras"*:

```sh
curl -X POST https://notas.teudominio.pt/api/lists/items \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"list": "Compras", "items": ["Leite"]}'
```

O guia completo, com exemplos para o Home Assistant (incluindo voz com o Assist), Atalhos do iPhone
e Tasker, está em [docs/automacoes.md](docs/automacoes.md).

## Atalhos de teclado (PC)

| Tecla          | Ação                                |
| -------------- | ----------------------------------- |
| `N`            | Nova nota de texto                  |
| `L`            | Nova checklist                      |
| `/`            | Pesquisar                           |
| `?`            | Mostrar os atalhos                  |
| `Esc`          | Fechar a nota / limpar a pesquisa   |
| `Ctrl`+`Enter` | Fechar a nota                       |
| `Ctrl`+`P`     | Imprimir a nota aberta              |
| `Ctrl`+`F`     | Pesquisar dentro da nota aberta     |
| `Ctrl`+`Z` / `Ctrl`+`Shift`+`Z` | Desfazer / refazer no texto |

Nas checklists, `Enter` cria um novo item, `Tab` torna-o sub-item, `Backspace` num item vazio apaga-o, `Alt`+`↑`/`↓` move o
item e `Ctrl`+`Espaço` marca-o. `Ctrl`+clique numa nota seleciona-a; `Esc` cancela a seleção.

## Desenvolvimento

Requer Node.js 22.18 ou mais recente.

```sh
# Terminal 1: API em http://localhost:4008
cd server && npm install && ANOTADO_PASSWORD=teste npm run dev

# Terminal 2: frontend em http://localhost:5173 (encaminha /api para a porta 4008)
cd web && npm install && npm run dev
```

Estrutura:

```
server/   API (Hono + SQLite nativo do Node), autenticação, eventos em tempo real; serve o frontend
web/      Frontend (Svelte 5 + Vite + PWA), guarda as notas em IndexedDB para uso offline
android/  App Android com interface local em WebView
e2e/      Testes end-to-end (Playwright)
```

O cliente guarda a revisão em que baseou a edição. Em conflitos de conteúdo entre dispositivos,
o servidor mantém a edição mais recente e cria uma cópia da outra. O cliente usa a hora do
servidor para compensar diferenças entre relógios.

### Compilar a app Android

Para compilar localmente, executa `npm ci && npm run build:android` em `web/`, depois
`gradle assembleDebug` em `android/`.

<details>
<summary>Para quem mantém o repositório: a chave de assinatura (uma vez só)</summary>

```sh
keytool -genkeypair -keystore anotado.jks -alias anotado -keyalg RSA -keysize 4096 \
  -validity 10000 -dname "CN=Anotado"
base64 -w0 anotado.jks   # copia o resultado
```

No GitHub, em **Settings → Secrets and variables → Actions**, cria `ANDROID_KEYSTORE` (o texto em
base64) e `ANDROID_KEYSTORE_PASSWORD` (a password escolhida). Guarda o `anotado.jks` num sítio
seguro: sem ele, as próximas versões da app não se instalam por cima das anteriores. Sem estes
secrets, o CI compila só uma versão de teste (debug), que não é anexada às releases.

</details>

### Testes

```sh
(cd server && npm ci && npm test)                 # testes do servidor (node:test)
(cd web && npm ci && npm run check && npm run build)
(cd e2e && npm ci && npx playwright install chromium && npx playwright test)
```

O CI corre tudo isto em cada PR, antes de construir a imagem. O Dependabot abre PRs semanais
com atualizações de dependências.

### Lançar uma versão

1. Num PR, atualiza a versão em `server/package.json`, `web/package.json` e `e2e/package.json`
   (têm de ser iguais) e acrescenta a secção `## [X.Y.Z]` ao `CHANGELOG.md`.
2. Faz merge. O CI publica as imagens `X.Y.Z`, `X.Y` e `X`, cria a tag `vX.Y.Z` e a release no GitHub
   com as notas dessa secção do CHANGELOG. Não é preciso fazer mais nada.

Os merges sem mudança de versão atualizam `latest` e a imagem identificada pelo commit, sem criar uma nova release.

## Licença

Consulta a [licença](LICENSE).
