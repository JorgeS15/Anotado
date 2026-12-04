# Roadmap

O que falta ao Anotado e o que valeria a pena acrescentar, por ordem de prioridade.
O que já está feito está no [CHANGELOG](CHANGELOG.md).

Esforço: **P** pequeno (horas) · **M** médio (1–2 dias) · **G** grande (vários dias).

O Anotado quer continuar a ser **simples**: uma ideia só entra se não complicar o uso do dia a dia.

---

## Feito na 1.2.0

App Android, lembretes com notificação, interface em inglês, nomes para as cores, ordem manual das notas, sub-itens, "Desmarcar tudo", "Apagar concluídos" e concluídos recolhíveis nas checklists, modelos de notas, ecrã
"Servidor e backups" com restauro, cópia dos backups para WebDAV, terminar sessão nos outros dispositivos, `TRASH_DAYS`, `TRUST_PROXY`, barra do sistema com a cor da nota,
atalhos novos com ajuda (`?`), tamanho da letra, exportar e imprimir uma nota, aviso de versão nova,
token de API para automações com guia para o Home Assistant, README em inglês com capturas de ecrã,
CI de volta ao `ubuntu-latest` e o `App.svelte` dividido em componentes. Detalhes no [CHANGELOG](CHANGELOG.md).

## Agora — confirmar no mundo real

| # | O quê | Porquê | Esforço |
|---|---|---|---|
| 1 | **Testar a importação do ColorNote com um backup real** | O formato não é público. A importação só foi testada com ficheiros gerados no mesmo formato. As mensagens de erro dizem em que passo um backup falha. | P |
| 2 | **Experimentar a app Android e os lembretes num telemóvel real, e o guia do Home Assistant numa instalação real** | O APK é compilado no CI, mas ainda não foi instalado num telemóvel. As notificações foram testadas no Chromium, mas não com o serviço de push do Android ou do iPhone. Os exemplos do Home Assistant ainda não correram numa instalação. | P |
| 3 | **Criar a chave de assinatura da app Android** | Sem os secrets `ANDROID_KEYSTORE` e `ANDROID_KEYSTORE_PASSWORD`, o CI só gera uma versão de teste, que abre com a barra de endereço do Chrome. | P |

## 1.3 — Segurança e conta

| # | O quê | Porquê | Esforço |
|---|---|---|---|
| 4 | **Entrar com passkey** (impressão digital, rosto ou PIN do telemóvel) | Mais rápido no telemóvel e imune a phishing. A password continua como alternativa. | M |
| 5 | **Lista de sessões** | Ver os dispositivos com sessão aberta (nome, último acesso) e terminar um de cada vez. Hoje só dá para terminar todos os outros. | P |
| 6 | **Mudar a password a partir da app** | Hoje só se muda na variável de ambiente, o que obriga a reiniciar o servidor. | P–M |
| 7 | **Verificação em dois passos (TOTP)** | Um código de uma app autenticadora além da password, para quem não use passkeys. | P |
| 8 | **Entrar pelo Authelia ou Authentik** | Para quem já tem um login único à frente do Caddy: o Anotado confia no utilizador que o proxy indica. | P |
| 9 | **Backups remotos encriptados** | As cópias para WebDAV saem do teu servidor; encriptá-las com uma chave só tua protege-as no Nextcloud ou no NAS. | P |

## 1.4 — Mais ColorNote

| # | O quê | Porquê | Esforço |
|---|---|---|---|
| 10 | **Lembretes repetidos** (diário, semanal, mensal, anual) | Contas a pagar, aniversários, rotinas. O ColorNote tem. | M |
| 11 | **"Adiar" na própria notificação** (10 minutos, 1 hora, amanhã) | Tratar o lembrete sem abrir a app. | P |
| 12 | **Checklists que se desmarcam sozinhas** num dia fixo | A lista semanal das compras volta a ficar por fazer à segunda, sem tocar em nada. | P |
| 13 | **Importar do Google Keep** (Google Takeout) | Mesma ideia da importação do ColorNote, para quem vem do Keep. | P |
| 14 | **Exportar tudo em Markdown** (ZIP) | Um ficheiro por nota, legível em qualquer editor: as notas nunca ficam presas à app. | P |
| 15 | **Calendário em grelha** (mês e semana) | A vista Lembretes já agrupa por dia; a grelha mostra o mês de relance. | M |

## 1.5 — Notas sensíveis

| # | O quê | Porquê | Esforço |
|---|---|---|---|
| 16 | **Bloquear notas** com PIN ou impressão digital | Esconde notas sensíveis de quem pega no telemóvel. É só um bloqueio visual: os dados no servidor ficam como as outras notas. | M |

## Depois — conteúdo rico

| # | O quê | Porquê | Esforço |
|---|---|---|---|
| 17 | **Imagens nas notas** | Fotos de recibos, quadros ou receitas. Exige guardar ficheiros, sincronizá-los e incluí-los nos backups. | G |
| 18 | **Formatação simples** (negrito, listas com marcadores) | Só se for possível sem complicar o editor. | M |
| 19 | **Checklists como listas de tarefas do Home Assistant** (integração *todo*) | Verias e marcarias a lista de compras no painel do Home Assistant. Exige uma integração própria em Python; a API já existe. | G |
| 20 | **Rever a app com um leitor de ecrã** (TalkBack, NVDA) | O teclado já funciona em toda a app; falta confirmar o que os leitores de ecrã anunciam. | P–M |
| 21 | **Mais línguas** | Cada língua nova é só um dicionário (`web/src/lib/i18n-en.ts` serve de modelo). | P |

## Fora do âmbito

- **Vários utilizadores e partilha de notas** — o Anotado é pessoal: um utilizador, um servidor.
- **Encriptação ponta a ponta** — o servidor é teu e está atrás de HTTPS. Encriptar tudo no dispositivo impediria as automações, o texto das notificações e a recuperação de uma frase-passe esquecida.
- **Widget no ecrã inicial do Android** — a app Android abre a PWA (Trusted Web Activity); um widget exigiria uma app nativa à parte.
- **Pastas, etiquetas e ligações entre notas** — as cores fazem de categorias, de propósito.

---

Tens uma sugestão? Abre uma [issue](https://github.com/JorgeS15/Anotado/issues).
