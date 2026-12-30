# Anotado

*[English](README.en.md)*

Notas simples e coloridas, ao estilo do ColorNote, para usar no PC e no telemóvel (PWA).

<p align="center">
  <img src="docs/screenshot-desktop.png" alt="O Anotado no PC: notas coloridas em grelha, com checklists e notas de texto" width="640">
  <img src="docs/screenshot-mobile-note.png" alt="Uma checklist aberta no telemóvel" width="180">
</p>

- Notas de **texto** e **checklist**
- **9 cores** que servem de categorias, com filtro por cor e **nomes para as cores** (ex.: verde = "Compras")
- Checklists com sub-itens, "Desmarcar tudo", "Apagar concluídos" e concluídos recolhíveis
- **Lembretes** com notificação no telemóvel e no PC, mesmo com a app fechada
- **Modelos** de notas (ex.: lista de compras base)
- Fixar, arquivar e lixo (as notas no lixo são apagadas ao fim de 30 dias, configurável)
- Pesquisa (ignora acentos), vista em grelha ou em lista, ordenação, tamanho da letra
- Guarda automaticamente
- **Funciona offline**: as notas ficam guardadas no dispositivo e as alterações são enviadas quando a ligação voltar
- Sincronização em tempo real entre dispositivos
- **Nada se perde**: se a mesma nota for editada em dois dispositivos ao mesmo tempo, a versão que perde fica guardada como "(conflito)"
- **Histórico** de cada nota, com restauro de versões anteriores
- **Backups diários automáticos** no servidor, que se podem descarregar e restaurar a partir da app;
  também exportar e importar backup (JSON)
- Exportar uma nota em Markdown ou imprimi-la
- **Importar do ColorNote** (backup `.doc`/`.dat`)
- Seleção múltipla (toque longo ou **Menu → Selecionar notas**) para mudar cor, fixar, arquivar ou apagar várias notas de uma vez
- Partilhar e duplicar notas; partilhar de outras apps **para** o Anotado (Android)
- Modo claro e escuro; interface em português e inglês (segue a língua do browser, ou escolhe no menu)
- **Automações**: com um token de API, o Home Assistant, os Atalhos do iPhone ou o Tasker podem
  criar notas e acrescentar itens a uma lista ([guia](docs/automacoes.md))
- Avisa quando há uma versão nova
- Um só utilizador, protegido por password ou **passkey** (impressão digital ou rosto), com a lista das sessões abertas

O que vem a seguir está no [ROADMAP](ROADMAP.md).

## Instalação (Docker)

A imagem é publicada automaticamente em `ghcr.io/jorges15/anotado` a cada merge para `main`,
para `amd64` e `arm64`.

```yaml
# docker-compose.yml
services:
  anotado:
    image: ghcr.io/jorges15/anotado:latest
    container_name: anotado
    restart: unless-stopped
    environment:
      ANOTADO_PASSWORD: muda-esta-password
      TZ: Europe/Lisbon
    volumes:
      - ./data:/data
    ports:
      - "4008:4008"
```

```sh
mkdir -p data && sudo chown 1000:1000 data   # o contentor corre como utilizador 1000
docker compose up -d
```

### Variáveis de ambiente

| Variável           | Obrigatória | Descrição                                                                    |
| ------------------ | ----------- | ---------------------------------------------------------------------------- |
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
| `AUTH_USERS`       | não         | Com `AUTH_HEADER`, os utilizadores do proxy que podem entrar (separados por vírgulas). Vazio: todos. |
| `VAPID_SUBJECT`    | não         | Contacto enviado aos serviços de notificações (`mailto:…` ou `https://…`). |
| `UPDATE_CHECK`     | não         | `false` para não verificar uma vez por dia se há uma versão nova no GitHub.  |
| `ANDROID_CERT_FINGERPRINTS` | não | Impressões digitais SHA-256 (separadas por vírgulas) de outras compilações da app Android, além da oficial. |
| `LOG_LEVEL`        | não         | Detalhe dos logs (`docker logs anotado`): `error`, `warn`, `info` (por omissão: arranque, cada pedido à API, logins e erros) ou `debug` (também ficheiros estáticos e health checks). |
| `TZ`               | não         | Fuso horário.                                                                |

Os dados ficam em `/data/anotado.db` (SQLite). Todos os dias é escrito um backup em
`/data/backups/anotado-AAAA-MM-DD.json` (os últimos 30 são mantidos). Em **Menu → Servidor e backups**
vês a lista, descarregas um backup ou restauras as notas como estavam nesse dia (a versão atual de cada
nota fica no histórico). Também podes copiar a pasta `data` ou usar **Menu → Exportar backup**.

#### Cópia dos backups para fora do servidor

Os backups ficam no mesmo disco que a base de dados. Para os guardar também noutro sítio, indica
uma pasta WebDAV; cada backup diário é lá copiado (e reenviado na hora seguinte se falhar):

```yaml
      BACKUP_WEBDAV_URL: https://nuvem.exemplo.pt/remote.php/dav/files/jorge/Anotado/
      BACKUP_WEBDAV_USER: jorge
      BACKUP_WEBDAV_PASSWORD: palavra-passe-de-aplicacao
```

No Nextcloud, cria antes a pasta `Anotado` e usa uma palavra-passe de aplicação
(Definições → Segurança). O estado da última cópia aparece em **Menu → Servidor e backups**.

Com `BACKUP_ENCRYPTION_KEY` (por exemplo `openssl rand -base64 24`), as cópias remotas saem
encriptadas (AES-256-GCM, `anotado-AAAA-MM-DD.json.enc`): quem tiver acesso ao Nextcloud ou ao NAS
não as consegue ler. Os backups locais continuam legíveis, para o restauro na app. **Guarda a
frase-passe noutro sítio**: sem ela, as cópias remotas não se abrem. Para decifrar uma cópia:

```sh
docker exec -i -e BACKUP_ENCRYPTION_KEY='a-tua-frase' anotado node src/decrypt-backup.ts < anotado-2026-01-01.json.enc > backup.json
```

O `backup.json` importa-se em **Menu → Importar backup**.

A verificação de versões só pede a última release pública do Anotado à API do GitHub; não envia
nada sobre o teu servidor.

### Versões da imagem

| Tag                    | Quando é atualizada                              |
| ---------------------- | ------------------------------------------------ |
| `latest`               | A cada merge para `main`                         |
| `1.1.0`, `1.1`, `1`    | Quando uma versão nova chega ao `main` (release automática) |
| `sha-xxxxxxx`          | Cada commit                                      |

Para fixar uma versão, usa por exemplo `ghcr.io/jorges15/anotado:1.1`. As alterações de cada versão
estão no [CHANGELOG](CHANGELOG.md).

### Caddy

```caddyfile
notas.teudominio.pt {
    reverse_proxy anotado:4008
}
```

Se o Caddy não estiver na mesma rede Docker, usa `reverse_proxy localhost:4008`.
O HTTPS é necessário para instalar a PWA e para a app funcionar offline.
Não exponhas a porta 4008 diretamente à internet; usa sempre o Caddy à frente. Se mesmo assim o
fizeres, define `TRUST_PROXY=false`, para o limite de tentativas de login não confiar no cabeçalho
`X-Forwarded-For`, que nesse caso qualquer um pode inventar.

### Login único (Authelia, Authentik)

Se já tens um login único à frente do Caddy, o Anotado pode confiar nele e não pedir password:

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
      AUTH_USERS: jorge        # opcional
```

Põe o site **inteiro** atrás do `forward_auth`: é o proxy que garante que o cabeçalho não vem do
browser. O Anotado só o lê com `TRUST_PROXY` ligado (o valor por omissão). A password, as passkeys e
a verificação em dois passos continuam a funcionar.

### Instalar no telemóvel

Abre o endereço no **Chrome** (Android), entra com a password e escolhe **Menu do Anotado → Instalar app**
(ou **⋮ → Instalar app** no Chrome). A app passa a aparecer na lista de apps e na pesquisa do telemóvel.

> Se escolheres "Adicionar ao ecrã principal → Criar atalho", fica só um atalho (com o símbolo do Chrome no ícone)
> que não aparece na lista de apps. Nesse caso apaga-o e instala de novo como acima.

No iPhone: Safari → Partilhar → **Adicionar ao ecrã principal**.

Com a app instalada no Android:

- O Anotado aparece no menu **Partilhar** das outras apps: texto e links partilhados viram uma nota nova.
- Um toque longo no ícone mostra os atalhos **Nova nota** e **Nova checklist**.
- A app pede ao sistema para não apagar as notas guardadas no telemóvel, mesmo com pouco espaço.
- Quando há uma versão nova, aparece um aviso com o botão **Atualizar**.

## App Android

O [APK das releases](https://github.com/JorgeS15/Anotado/releases) inclui a interface do Anotado
e usa o WebView do Android. Mantém o WebView atualizado. Não precisas de instalar um browser.

1. Com ligação à internet, indica o endereço HTTPS do servidor na raiz do domínio
   (por exemplo, `notas.teudominio.pt`), entra com a password e aguarda a primeira sincronização.
2. Podes fechar e reabrir a app, consultar, criar e editar notas sem rede. Quando a ligação voltar,
   abre a app para sincronizar. Antes de limpar dados ou desinstalar, confirma que não há alterações pendentes.
3. Para trocar de servidor, mantém o ícone premido e escolhe **Mudar de servidor**.

A app tem armazenamento próprio. Antes de mudar da versão anterior, sincroniza as notas no browser.
A sessão e as alterações locais por enviar não são transferidas. As atualizações da interface exigem
um novo APK.

Em **Menu → Definições Android** podes permitir notificações, autorizar alarmes exatos e ativar
o bloqueio local com biometria ou código do dispositivo. O bloqueio é opcional, aplica-se ao abrir
a app e ao voltar do segundo plano e oculta os títulos nos avisos. Não substitui a autenticação
do servidor nem encripta a base de dados. O botão Voltar fecha primeiro o menu, diálogo ou editor
ativo. As ligações externas abrem na aplicação escolhida pelo Android.

### Atualizar para a v1.6.1

Faz um backup, sincroniza os dispositivos com edições pendentes e atualiza o servidor antes dos clientes.
O servidor guarda um registo de identificadores eliminados sem o conteúdo das notas. A proteção contra
edições atrasadas aplica-se a eliminações feitas a partir desta atualização. Uma importação ou restauro
explícito pode recuperar o identificador original. Se a eliminação definitiva não corresponder à revisão
no lixo, a app volta a apresentar a nota do servidor. Confirma a versão antes de repetir a eliminação.

Toca na nuvem para ver o último envio, as falhas e as notas pendentes. Se uma nota tiver sido eliminada
noutro dispositivo, usa **Guardar uma cópia** para recuperar a edição local sem reativar o lembrete.
Edita uma nota recusada para voltar a enviá-la ou usa **Sincronizar agora** para repetir manualmente.
Se houver um conflito nas definições, a escolha aplica-se ao conjunto completo de definições partilhadas.
Uma app anterior pode receber uma recusa ao alterar definições ou esvaziar o lixo. Atualiza-a antes de repetir.

A importação de backups grandes valida todos os lotes antes da primeira gravação.
Em caso de falha de ligação, **Retomar** repete o lote sem confirmação enquanto a app estiver aberta.
Os lotes confirmados ficam guardados. Mantém o ficheiro disponível até ao fim da operação.

### Organização e edição na v1.6.0

Atualiza primeiro o servidor. Se este ainda não reconhecer os novos campos, as notas com esses
dados ficam pendentes no dispositivo. Faz um backup antes de atualizar.

- Usa o ícone de pasta no editor para atribuir uma pasta, etiquetas separadas por vírgulas e uma cor.
  Na lista, o mesmo ícone filtra por pasta e por todas as etiquetas selecionadas.
- O clipe permite juntar imagens (PNG, JPEG, GIF, WebP), PDF, texto, CSV, DOCX, XLSX, PPTX, ODT e ODS.
  Cada nota aceita até 10 anexos e 4 MiB no total. Toca num ficheiro para guardar uma cópia.
  Os anexos ficam disponíveis offline, integram os backups JSON e aumentam o tamanho da sincronização.
  A importação de ficheiros grandes é feita em lotes. Se for interrompida, os lotes concluídos ficam guardados.
- Seleciona texto e usa **B**, *I* ou o S rasurado. A pré-visualização mostra a formatação sem
  os marcadores Markdown. Desliza a barra de ferramentas para ver mais ações, incluindo desfazer e refazer.
- A lupa do editor ou Ctrl+F procura no título, texto e itens da lista. Usa as setas para navegar.
- Em **Menu → Personalização avançada**, escolhe a letra, o espaçamento e a cor de destaque deste dispositivo.

### Sincronização em segundo plano no Android

Após iniciares sessão, o WorkManager procura alterações às notas e definições partilhadas
a cada 15 minutos, quando há ligação. O Android pode adiar a execução para poupar bateria.
A app recebe alterações mesmo fechada e atualiza os alarmes locais. Se um lembrete for criado
noutro dispositivo pouco antes da hora marcada, pode não chegar a tempo.

A tarefa também envia as edições, eliminações e definições pendentes depois de confirmar a sessão.
Se a ligação cair, os dados ficam na fila para a próxima tentativa. Em **Menu → Definições Android** podes desligar
a tarefa ou consultar a última verificação bem-sucedida. Terminar sessão ou mudar de servidor
cancela a tarefa anterior. Depois de uma paragem forçada, volta a abrir a app.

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

Sincronização: cada alteração é guardada primeiro no dispositivo e posta numa fila, que é enviada
para o servidor quando há ligação. Cada dispositivo envia a versão em que se baseou; se outro
dispositivo alterou a nota entretanto, ganha a edição mais recente e a outra fica como "(conflito)".
As horas são corrigidas pelo relógio do servidor, para um telemóvel com a hora errada não estragar isto.

### Testes

```sh
cd server && npm test                 # testes do servidor (node:test)
cd web && npm run check && npm run build
cd e2e && npm install && npx playwright install chromium && npx playwright test
```

O CI corre tudo isto em cada PR, antes de construir a imagem. O Dependabot abre PRs semanais
com atualizações de dependências.

### Lançar uma versão

1. Num PR, atualiza a versão em `server/package.json`, `web/package.json` e `e2e/package.json`
   (têm de ser iguais) e acrescenta a secção `## [X.Y.Z]` ao `CHANGELOG.md`.
2. Faz merge. O CI publica as imagens `X.Y.Z`, `X.Y` e `X`, cria a tag `vX.Y.Z` e a release no GitHub
   com as notas dessa secção do CHANGELOG. Não é preciso fazer mais nada.

Merges sem mudança de versão só atualizam a imagem `latest`.
