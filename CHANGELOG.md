# Changelog

Todas as alterações relevantes do Anotado. O formato segue [Keep a Changelog](https://keepachangelog.com/pt-PT/1.1.0/)
e as versões seguem [Semantic Versioning](https://semver.org/lang/pt-PT/).

## [Unreleased]

## [1.7.4] - 2027-01-01

### Corrigido

- Uma edição feita antes da confirmação da criação da nota deixa de substituir em silêncio alterações de outro dispositivo.
- Os conflitos entre separadores preservam as alternativas pendentes, mesmo quando um terceiro separador edita a nota.
- Uma resposta tardia de sincronização das definições já não apaga alterações pendentes de outro separador.
- As sessões expiradas deixam de receber notificações, incluindo novas tentativas de envio.
- O restauro do histórico verifica se há edições pendentes e se a revisão ainda é atual. É possível guardar a versão como nova nota.
- Ao editar offline uma nota eliminada definitivamente no servidor, o aviso mantém-se e os alarmes Android não são reativados.
- O servidor reconhece operações repetidas mesmo após mais de 128 escritas. Guarda os identificadores das operações, sem o texto, até à eliminação definitiva da nota, o que aumenta o espaço usado na base de dados.
- O servidor deixa de enviar lembretes com mais de 24 horas de atraso. Estes continuam visíveis na secção «Em atraso».

## [1.7.3] - 2027-01-01

### Corrigido

- Uma resposta atrasada já não avança a revisão de uma edição que ainda não recebeu o texto ou lembrete de outro dispositivo.
- Terminar sessão verifica as alterações por enviar de todos os separadores da conta.
- As subscrições Web Push e as entregas pendentes são removidas ao revogar a respetiva sessão.
- Os separadores combinam alterações independentes, incluindo texto e lembretes, e permitem escolher entre valores incompatíveis.
- As cópias de conflito deixam de gerar um segundo lembrete e a nota principal mantém as alterações independentes.
- Quando a revisão de origem já não está disponível, a sincronização pede uma decisão antes de descartar alterações às propriedades da nota.
- A agenda Android exclui notas eliminadas definitivamente no servidor, mantendo a edição local disponível para recuperação.
- A sincronização reutiliza os anexos confirmados e partilha transferências simultâneas do mesmo ficheiro.

### Atualização

- As subscrições Web Push antigas não identificavam a sessão. Após atualizar o servidor, abre a aplicação Web em cada navegador com notificações ativas para voltar a associá-las automaticamente. Os lembretes nativos Android não precisam deste passo.

## [1.7.2] - 2027-01-01

### Corrigido

- Preserva edições offline concorrentes em dois separadores e evita cópias repetidas quando uma resposta de sincronização se perde.
- Restaurar uma versão sem detalhes também remove os anexos, a pasta e as etiquetas no servidor.
- Terminar sessão cancela transferências de anexos e protege a limpeza dos dados locais.
- Combina alterações independentes à cor, arquivo, fixação, lixo e lembrete. A sincronização permite escolher os valores a manter em caso de conflito no lixo ou no lembrete.
- A sincronização manual deteta eliminações mesmo quando outro separador já atualizou a lista.
- O servidor repete entregas Web Push com falhas temporárias apenas para os dispositivos afetados, durante até 24 horas.

## [1.7.1] - 2026-12-31

- A eliminação definitiva limpa os anexos locais sem referências e preserva os ficheiros usados por outras notas, versões guardadas e edições por sincronizar.
- Reabrir a primeira página do histórico preserva as versões mais antigas já consultadas e ainda disponíveis no servidor.
- O servidor escreve os backups diários e as exportações JSON nota a nota. O formato mantém-se compatível e as transferências passam a ser feitas por blocos, incluindo o envio encriptado para WebDAV.

## [1.7.0] - 2026-12-30

- Contas privadas opcionais no mesmo servidor com `ANOTADO_USERS`. A conta existente mantém a base de dados e a palavra-passe.
- Migração automática de anexos para armazenamento por conteúdo em cada conta. As notas e o histórico passam a referenciar o ficheiro. Os backups JSON continuam autónomos.
- Sincronização incremental de edições e eliminações, com recuperação por cópia completa quando necessário. O WorkManager evita carregar todos os anexos em memória.
- Histórico em páginas de dez versões. Restauro offline das versões consultadas cujos anexos estão no dispositivo.
- Pré-visualização de imagens em ecrã inteiro, espaço disponível, formatos e progresso de leitura. Pesquisa na nota sem distinguir acentos e ferramentas em várias linhas.
- Contagens e mudança de nome de pastas e etiquetas em várias notas. Filtro **Sem pasta**.
- O Android recupera lembretes recebidos com até 24 horas de atraso e conserva o estado de entrega da agenda.

## [1.6.1] - 2026-12-30

### Proteção dos dados

- Uma eliminação definitiva só avança se a nota continuar no lixo com a revisão esperada. A app recupera a versão alterada noutro dispositivo. Se uma edição chegar depois da eliminação, podes guardá-la como nova cópia.
- Corrigido o restauro de lembretes e dos títulos de conflito demasiado longos nos backups da v1.6.0.
- A remoção de anexos sincronizados guarda uma versão mesmo dentro dos dez minutos entre revisões. Também podes anular a remoção no editor.
- Desfazer e Refazer respeitam alterações remotas. A conversão entre texto e lista valida os limites antes de mudar a nota.

### Sincronização e importação

- As definições offline são combinadas por cor, modelo e ordem. Podes escolher a versão a manter se ambos os dispositivos mudarem o mesmo campo.
- As consultas sem alterações evitam repetir a transferência das notas e anexos. Uma nota recusada fica no dispositivo e deixa de bloquear o envio das restantes.
- A importação de vários lotes valida todos antes de gravar, mostra o progresso e permite retomar uma interrupção de rede com a app aberta.

Atualiza primeiro o servidor e depois os clientes. Até atualizares, as eliminações sem revisão e alterações ambíguas das definições ficam bloqueadas.

## [1.6.0] - 2026-12-29

### Novidades

- O WorkManager envia e recebe notas, eliminações e definições mesmo com a app fechada.
- Pastas, etiquetas, filtros combinados e cor personalizada por nota.
- Anexos disponíveis offline e nos backups JSON, com um limite de 10 ficheiros e 4 MiB por nota.
- Pesquisa dentro da nota, formatação com pré-visualização, desfazer e refazer no texto.
- Escolha do tipo de letra, espaçamento e cor de destaque por dispositivo.

Atualiza o servidor antes da app para sincronizar os novos campos.

### Correções de estabilidade

- Fechar uma nota existente sem texto já não a elimina definitivamente. A sincronização protege as edições feitas durante envios e leituras em curso.
- Os erros de armazenamento e as definições por sincronizar ficam visíveis. Se o servidor estiver indisponível ao terminar sessão, o dispositivo bloqueia o acesso local e volta a tentar confirmar a saída.
- No Android, os diálogos de confirmação e de modelos, a importação de ficheiros, a exportação em JSON e Markdown e a impressão usam os controlos do sistema.
- Os lembretes do Android verificam o horário e a disponibilidade das notificações. Uma falha ao ler os dados locais preserva os alarmes existentes.
- A app tenta reabrir a interface uma vez se o Android encerrar o processo da WebView. Verifica as últimas edições após a recuperação.

## [1.5.0] - 2026-12-29

### Android

- A pesquisa, as notas e os controlos ficam entre a barra de estado e a barra de navegação, tanto com gestos como com três botões.
- As barras e os ecrãs nativos acompanham o tema claro, escuro ou automático. O novo ícone adaptativo suporta as cores do sistema em lançadores compatíveis.

### Notas e sincronização

- Toca na nuvem para consultar a última atualização das notas, ver as alterações pendentes e os erros ou escolher **Sincronizar agora**.
- Na vista de notas, desliza para a direita para arquivar ou para a esquerda para mover para o lixo. Toca em **Anular** para desfazer. Os gestos ficam desativados durante a seleção e a ordenação manual.
- Alterna entre grelha, lista e vista compacta. Em **Menu → Texto das notas**, ajusta o tamanho do texto de 90% a 130% sem alterar o tamanho dos menus.
- O botão **+** passou para o cabeçalho para deixar os cartões visíveis. Os filtros de cor e os botões têm áreas de toque maiores.
- Ao editar notas longas, o texto desliza independentemente das ferramentas e do rodapé. As animações de abertura e regresso à lista respeitam a preferência de movimento reduzido.

### Atualização

Instala o APK oficial sobre a versão oficial anterior. Se usas a versão experimental Anotado Offline, sincroniza primeiro e confirma que as notas aparecem na app oficial antes de remover a experimental.

## [1.4.0] - 2026-12-28

### Novidades no Android

- **Notas offline sem browser externo.** A interface vem incluída no APK e usa o WebView do Android. Depois da primeira sincronização, podes reabrir, consultar e editar notas sem ligação.
- **Lembretes nativos.** Recebe avisos mesmo com a app fechada e sem internet. Toca na notificação para abrir a nota.
- **Sincronização em segundo plano.** Com rede, o WorkManager procura alterações às notas, aos lembretes e às definições partilhadas a cada 15 minutos. O Android pode adiar esta verificação. As edições locais pendentes são enviadas quando abres a app com ligação.
- **Bloqueio opcional** com biometria ou código do dispositivo. Em **Menu → Definições Android** podes gerir o bloqueio, as notificações, os alarmes exatos e a sincronização em segundo plano.
- O botão Voltar fecha primeiro os menus, diálogos e o editor. As ligações externas abrem na aplicação escolhida pelo Android.

### Antes de atualizar

Sincroniza as alterações pendentes no browser ou no APK experimental antes de mudar para a app oficial. Cada instalação tem armazenamento próprio. Mantém o WebView atualizado, usa o endereço HTTPS na raiz do domínio e inicia sessão com ligação à internet.

Se usas o APK experimental **Anotado Offline**, mantém-no instalado até confirmares que todas as notas aparecem na app oficial. As novas versões da interface Android são distribuídas através do APK.

## [1.3.1] - 2026-12-28

### Added
- **App Android: relatório de crashes.** Se a app fechar inesperadamente, a abertura seguinte mostra o erro, com um botão para o partilhar, em vez de voltar a abrir o servidor.
- **Testes da app Android:** testes unitários (validação do endereço, partilhas e atalhos) e um teste em emuladores Android 14 e 16, no CI, que abre a app como um utilizador e falha se ela fechar (mostrando o erro do Android no log).
- App Android: o endereço `https://` sozinho (ou sem domínio, como `notas`) já não é aceite como servidor; os testes novos apanharam-no.
- App Android: os atalhos do ícone (Nova nota, Nova checklist, Mudar de servidor) usam uma ação que o ecrã inicial declara, como exigem as versões recentes do Android.
- App Android: a biblioteca da Google que abre o Chrome passa da versão 2.5.0 (2022) para a 2.8.0, preparada para as versões recentes do Android. A app passa a precisar do Android 7.0 ou mais recente.
- **Logs do servidor mais detalhados** (`LOG_LEVEL`): resumo da configuração no arranque (sem segredos), uma linha por pedido à API com o estado, o tempo, o IP e o browser, entradas e falhas de login com o motivo (incluindo passkeys), sessões terminadas, mudanças de password e de verificação em dois passos, backups, lembretes e notificações.

## [1.3.0] - 2026-12-28

### Added
- **Entrar com passkey**: impressão digital, rosto ou PIN do telemóvel, sem escrever a password (Menu → Segurança e sessões → Criar passkey). A password continua a funcionar. Verificado no servidor com o `node:crypto`, sem dependências novas.
- **Mudar a password na app** (Menu → Segurança e sessões). A nova fica guardada na base de dados (scrypt) e termina a sessão nos outros dispositivos. Se a esqueceres, mudar `ANOTADO_PASSWORD` no servidor volta a dar-lhe prioridade.
- **Verificação em dois passos (TOTP)**: com ela ativa, entrar com a password pede também o código de uma app autenticadora (Google Authenticator, Aegis, 1Password…), configurada com um código QR. Cada código só serve uma vez; as passkeys não precisam dele. Mudar `ANOTADO_PASSWORD` no servidor desliga-a, para quem perder o telemóvel.
- **Login único pelo Authelia ou Authentik**: com `AUTH_HEADER` (ex.: `Remote-User`) e o site atrás do `forward_auth` do Caddy, o Anotado abre a sessão sem pedir password. `AUTH_USERS` limita a quem.
- **Backups remotos encriptados**: com `BACKUP_ENCRYPTION_KEY`, as cópias enviadas para o WebDAV saem encriptadas (AES-256-GCM, chave derivada com scrypt). `src/decrypt-backup.ts` decifra-as para importar.
- **Lista de sessões** (Menu → Segurança e sessões): cada dispositivo com sessão aberta, com o browser, o sistema e o último acesso, e um botão para terminar só essa sessão. "Terminar todas as outras" passou para este ecrã.

### Changed
- As sessões passam a ficar registadas na base de dados. As cookies de versões anteriores continuam válidas e são trocadas por uma sessão registada da próxima vez que a app abre, por isso ninguém tem de voltar a entrar.

### Fixed
- O CI já não falha quando dois merges seguidos tentam criar a mesma release; a release existente recebe o APK. Correr o workflow à mão no `main` volta a publicar a versão atual (por exemplo, para anexar o APK depois de criar a chave de assinatura).

## [1.2.0] - 2026-11-26

### Added
- **App Android** (`anotado-X.Y.Z.apk` nas releases): abre o teu servidor em ecrã inteiro com o motor do Chrome, por isso funciona offline, com lembretes, partilha e atalhos como a PWA. O endereço do servidor escolhe-se da primeira vez e muda-se com um toque longo no ícone → Mudar de servidor. O servidor publica `/.well-known/assetlinks.json` com a impressão digital da app oficial (e as de `ANDROID_CERT_FINGERPRINTS`), e o CI compila, assina e anexa o APK a cada release.
- **Lembretes com notificação**: o sino no editor define um lembrete (atalhos como "Amanhã às 9:00" ou uma data à escolha). Na hora, o servidor envia uma notificação Web Push a todos os dispositivos com notificações ativas, mesmo com a app fechada, e tocar nela abre a nota. Com a app aberta, aparece também um aviso. Menu → Lembretes mostra as notas com lembrete agrupadas por dia. As notificações ativam-se, desligam-se e testam-se em Servidor e backups. Sem dependências novas: a encriptação e o VAPID usam o `crypto` do Node.
- **Nomes para as cores** (Menu → Nomes das cores): por exemplo, verde = "Compras". Aparecem no filtro e ao escolher a cor, e são partilhados por todos os dispositivos.
- **Checklists**: "Desmarcar tudo" e "Apagar concluídos" (com Anular) no menu da nota, e os itens concluídos podem ser recolhidos num toque.
- **Sub-itens nas checklists**: `Tab` num item torna-o sub-item do de cima (`Shift`+`Tab` desfaz); no telemóvel, arrasta-o pela pega para a direita ou para a esquerda. Aparecem indentados no cartão, no Markdown e na impressão.
- **Modelos de notas**: Mais opções → Guardar como modelo; as notas novas a partir de um modelo saem do botão +, com os itens por marcar. Gerir modelos no mesmo menu.
- **Servidor e backups** (Menu): número de notas, espaço ocupado, versão, e a lista dos backups diários, que se podem descarregar ou restaurar. Restaurar repõe as notas como estavam nesse dia; a versão atual de cada nota fica no histórico.
- **Automações**: com `ANOTADO_API_TOKEN`, o Home Assistant, os Atalhos do iPhone ou o Tasker podem criar notas (`POST /api/notes`) e acrescentar itens a uma checklist pelo nome (`POST /api/lists/items`). Guia em `docs/automacoes.md`, com exemplos para o Home Assistant, incluindo voz com o Assist.
- **Aviso de versão nova** no menu: o servidor consulta uma vez por dia a última release no GitHub (`UPDATE_CHECK=false` desliga).
- **Ordem manual das notas**: Ordenar → Manual (arrastar). Arrasta uma nota pela pega à esquerda, ou move-a com `Alt` + setas. A ordem é partilhada pelos dispositivos.
- **Terminar sessão nos outros dispositivos** (Menu), por exemplo depois de perder o telemóvel. Este dispositivo continua com sessão, e as alterações por sincronizar nos outros não se perdem: são enviadas depois de voltarem a entrar.
- Exportar uma nota em Markdown e imprimi-la (também com `Ctrl`+`P`).
- Tamanho da letra (pequeno, normal, grande), no menu.
- Atalhos de teclado: `?` mostra a lista, `Ctrl`+`Enter` fecha a nota, `Alt`+`↑`/`↓` move um item da checklist e `Ctrl`+`Espaço` marca-o.
- **Backups fora do servidor**: `BACKUP_WEBDAV_URL` (com `BACKUP_WEBDAV_USER` e `BACKUP_WEBDAV_PASSWORD`) copia cada backup diário para uma pasta WebDAV, como o Nextcloud ou um NAS, e `BACKUP_DIR` muda a pasta dos backups. O estado da cópia aparece em Servidor e backups.
- `TRASH_DAYS` define quantos dias as notas ficam no lixo (por omissão 30).
- `TRUST_PROXY=false` faz o limite de tentativas de login ignorar `X-Forwarded-For`, para quem expõe a porta sem proxy.
- **Interface em inglês**: a língua segue a do browser e pode ser escolhida no menu (Automático, Português, English). As datas e os números seguem a língua. O `npm run check` falha se algum texto ficar sem tradução.
- README em inglês, com capturas de ecrã.

### Changed
- No telemóvel, a barra de estado fica com a cor da nota aberta.
- Os diálogos mantêm o foco do teclado lá dentro e devolvem-no ao fechar, e os menus navegam-se com as setas.
- O `App.svelte` foi dividido (barra de seleção, menu e diálogos em componentes próprios).
- O CI volta a correr os testes end-to-end no `ubuntu-latest`, com o Playwright 1.65.

### Fixed
- Uma nota criada ou apagada noutro dispositivo durante uma sincronização completa podia desaparecer (ou voltar) até à sincronização seguinte.

## [1.1.3] - 2026-11-23

### Fixed
- Uma alteração recusada pelo servidor (por exemplo, uma nota demasiado grande) já não se perde: fica guardada no dispositivo, a nota mostra "Não sincronizada" com o motivo, e é enviada outra vez quando for corrigida. Antes era descartada sem aviso e substituída pela versão do servidor na sincronização seguinte.

### Added
- O editor mostra o número de caracteres quando a nota se aproxima do limite (200 000), e não deixa ultrapassar os limites do título, dos itens e do número de itens das checklists.
- A sessão é renovada sempre que a app abre (depois de um dia), por isso um dispositivo em uso nunca chega a expirar.
- Mensagens de erro mais claras na importação do ColorNote: password errada, ficheiro que não é um backup, ou backup aberto mas com um formato ainda não suportado.

## [1.1.2] - 2026-11-22

### Security
- Atualizados `hono` (4.13.20) e `@hono/node-server` (2.1.11), que corrigem vulnerabilidades conhecidas, incluindo uma em que certos caminhos podiam saltar middleware como o da autenticação.
- O servidor recusa-se a arrancar se `ANOTADO_PASSWORD` for a password de exemplo do `docker-compose.yml`, e avisa se tiver menos de 8 caracteres.

### Changed
- O Dependabot só propõe atualizações menores e correções; as versões principais ficam para atualizar à mão.

## [1.1.1] - 2026-11-01

### Added
- Botão "Instalar app" no menu, para instalar o Anotado como app (aparece na lista de apps e na pesquisa do telemóvel) em vez de criar só um atalho.

### Changed
- O CI cria a tag `vX.Y.Z` e a release no GitHub sozinho quando uma versão nova chega ao `main`, e publica as imagens com essa versão.

## [1.1.0] - 2026-10-31

### Added
- Cópia "(conflito)" quando a mesma nota é editada em dois dispositivos ao mesmo tempo, em vez de perder uma das edições.
- Histórico de versões de cada nota (Menu da nota → Histórico), com restauro.
- Backups diários automáticos em `/data/backups` (os últimos 30; configurável com `BACKUP_KEEP`).
- Importação de backups do ColorNote, com escolha da cor correspondente a cada cor do ColorNote.
- Seleção de várias notas (toque longo, Ctrl+clique ou Menu → Selecionar notas) para mudar cor, fixar, arquivar, apagar ou restaurar.
- Partilhar uma nota (menu de partilha do sistema ou cópia para a área de transferência) e duplicar notas.
- Partilhar texto e links de outras apps para o Anotado (Android) e atalhos "Nova nota" / "Nova checklist" no ícone.
- Pesquisa com destaque dos resultados nas notas.
- Aviso "Há uma nova versão" com botão para atualizar.
- Versão da app visível no menu e em `/api/health`.
- Testes do servidor e testes end-to-end (Playwright) no CI; Dependabot; imagens Docker com tags de versão (`1.1.0`, `1.1`, `1`).

### Changed
- As horas das alterações são corrigidas pelo relógio do servidor.
- A app pede armazenamento persistente, para o browser não apagar as notas offline.

### Fixed
- A página ficava mais larga do que o ecrã em telemóveis com menos de 412 px.

## [1.0.0] - 2026-10-12

### Added
- Primeira versão: notas de texto e checklist, 9 cores, fixar, arquivo, lixo, pesquisa, grelha/lista,
  tema claro/escuro, PWA offline com sincronização em tempo real, exportar/importar, imagem Docker.
