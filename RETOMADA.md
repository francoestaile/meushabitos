# RETOMADA — habitos-cloud

Documento de passagem, escrito em **01/12/2026**. O projeto está **no ar**, com
lembretes automáticos ligados e registro livre funcionando. Este arquivo é
autossuficiente: qualquer assistente consegue continuar daqui sem o histórico
da conversa.

## Atualização 02/12/2026 09:30

- Primeiro lembrete automático confirmado: `water-09`, 02/12 **09:00**,
  `status=sent`, `reason=ok`, `gap_minutes=748`.
- O botão de 250 ml foi usado: check-in `chk_Z8T8YYMYXYVH` respondido `SIM` às
  **09:19**, evento `water 250 ml` com chave `tg:cb:...`.
- Produção agora: `event=47`, `checkin=6`, `reminder_log=1`, `pending_input=0`,
  `reminder=13`, `habit=7`.
- Pedido novo **aprovado**: responder lembretes por texto (quick reply da
  notificação do Android e, no futuro, smartwatch). Estágio 1 publicado logo
  abaixo; o Bloco A (`/habito`) fica depois do estágio 2.

## Atualização 02/12/2026 10:29 — estágio 1 publicado

- Migração `0004` aplicada no local e no remoto; deploy `cdbbbf81`.
- Resposta por texto já funciona: `1`/`sim`/`um`, `2`/`não`/`nao`/`dois`,
  `+30`/`adiar`, e números conforme o hábito (água `250`/`500`; pedal `35 12`).
- Precedência: reply > pendência do `/registrar` > texto solto.
- Validade: `habit.reply_window_minutes` (60 min) ou o próximo lembrete do mesmo
  hábito, o que vier primeiro. Fora da janela responde "esse lembrete expirou" e
  não grava.
- `checkin_message` liga toda mensagem do bot ao check-in (backfill incluído).
- Texto responde editando o lembrete original e removendo os botões; se o
  Telegram recusar a edição, manda mensagem nova já vinculada.
- Botões antigos agora passam pelo mesmo motor (`src/resposta.ts`).
- Suítes: `teste_resposta_local.py` (novo, 60+ checks), `teste_webhook_local.py`,
  `teste_cron_local.py`, `teste_registro_local.py`, `verificar.py` e
  `tsc --noEmit` — tudo verde.
- **Ainda não publicado**: cron `*/10` e teste do "+30" ao vivo (estágio 2).

## Atualização 02/12/2026 10:48 — estágio 2 publicado

- `water-10` (10:00) foi **pulado por `cooldown`**, gap **41 min**, porque a água
  das 09:00 foi respondida às 09:19. Não foi falha de envio.
- Cooldown da água baixado de **45** para **30 min** nas 12 linhas
  (`reminder.cooldown_minutes`), via `update`, sem migração nem deploy:
  `update reminder set cooldown_minutes = 30 where habit_id = 'water';`
- Cron agora `*/10 12-23 * * *` (09:00–20:50 local). O slot do lembrete continua
  a hora cheia; os runs de :10 a :50 só reenviam check-ins adiados.
- Novo `/teste adiado`: antecipa os `+30` para agora e dispara a fila, para
  testar o adiamento sem esperar 30 min.
- Contagens antes/depois do deploy: `event 48`, `checkin 8`, `reminder_log 2`,
  `reminder 13`, `habit 7`, `checkin_message 6`, `pending_input 0` (iguais).
- `tools/contagens.py` criado para repetir essa comparação.
- Suítes: `teste_resposta_local.py`, `teste_webhook_local.py`,
  `teste_cron_local.py`, `teste_registro_local.py`, `verificar.py` e
  `tsc --noEmit` — tudo verde.
- Deploy `dd2b1394`; nenhuma migração nesta etapa.

## Atualização 02/12/2026 11:05 — /lembretes publicado

- `/lembretes`: lista os hábitos com o resumo dos horários e um botão por
  hábito. O detalhe mostra horários, cooldown e botões **desligar/ligar** e
  **mudar horário**.
- `/lembrete agua 07:00-21:00/60`: faixa com passo; antes de aplicar mostra
  "07:00 a 21:00, de hora em hora (15 horários)" e pede confirmação por botão.
- `/lembrete pedal 11:30`: horário único; só aceita quando o hábito tem no
  máximo um horário ativo (para não apagar uma faixa sem avisar).
- `/lembrete agua off` e `/lembrete agua on`: liga/desliga todos, também com
  confirmação.
- `off`/`on` do hábito continua sendo `/habito off`; aqui é só o lembrete.
- Regenerar faixa **não apaga** linhas: horários fora da faixa viram
  `active = 0` e voltam a `active = 1` se a faixa incluir de novo. `reminder` é
  referenciada por `checkin` e `reminder_log`.
- `resolver` agora aceita prefixo único com 3+ letras ("pedal" → "pedalar");
  prefixo ambíguo ("run" → run_min/run_km) continua sem resposta.
- Suítes: nova `teste_lembretes_local.py` (fotografa e restaura `reminder`) +
  as quatro anteriores + `verificar.py` + `tsc` — tudo verde.
- Contagens antes/depois do deploy: `event 48`, `checkin 10`, `reminder_log 4`,
  `reminder 13`, `habit 7`, `checkin_message 8`, `pending_input 0` (iguais).
- Deploy `7bbb59d7`; sem migração. Para o menu do Telegram mostrar os comandos
  novos, mande `/start` uma vez.

## Atualização 02/12/2026 11:18 — /habito publicado

- `/habito` (ou `/habito lista`): lista com unidade, meta e status; botão por
  hábito abre o detalhe com **ativar/desativar** e **mudar meta**.
- `/habito novo`: assistente em 4 passos (nome → unidade → meta → alias). Meta
  aceita "30", "3 sessoes", "20 semana" ou "pular". Alias aceita "pular" e usa
  a sugestão gerada do nome.
- Criar hábito **não cria lembrete**: a resposta lembra de usar
  `/lembrete <alias> 09:00`.
- `/habito off agua` desativa o hábito **e** desliga os lembretes dele;
  `/habito on agua` reativa o hábito, mas não religa lembretes (decisão
  explícita em `/lembretes`).
- `/habito meta correr 3 sessoes` (semanal por sessões), `/habito meta agua 2500`
  (diária) e `/habito meta leitura limpar` (remove).
- Alias repetido, nome curto e meta inválida são recusados sem perder o passo
  do assistente. O progresso fica em `pending_input` (`kind=habito_novo`).
- Correção: `resolver` agora procura o **id sem baixar a caixa** (ids novos têm
  maiúsculas) e o alias em minúsculas. Antes, `definirAtivo`/`definirMeta`
  re-resolviam pelo id e falhavam silenciosamente em hábitos novos.
- Suítes: nova `teste_habito_local.py` (fotografa e restaura `habit`) + as cinco
  anteriores + `verificar.py` + `tsc` — tudo verde.
- Contagens antes/depois do deploy: `event 48`, `checkin 11`, `reminder_log 4`,
  `reminder 13`, `habit 7`, `checkin_message 8`, `pending_input 0` (iguais).
- Deploy `69c0b42f`; sem migração. Mande `/start` para atualizar o menu.

## Atualização 02/12/2026 12:35 — resumo de domingo + tela publicados

- `/semana` mostra o resumo da semana ISO atual; `/semana 21:30` muda o horário
  do envio automático (passos de 10 min).
- Resumo automático: **domingo**, no horário de `settings.report_slot` (padrão
  22:00), deduplicado por semana ISO em `relatorio_semanal`. O texto sai de
  `habitos.progresso` + dias na meta (`src/resumo.ts`).
- Cron mudou de `*/10 12-23 * * *` para **`*/10 * * * *`** (144 runs/dia). É o
  que permite 22:00 local (01:00 UTC de segunda) e qualquer horário
  configurável. Fora de 09:00–20:50 não há slot de lembrete: o run só consulta
  e sai.
- Tela (PWA) publicada em `/`: login por token → cookie HttpOnly assinado com
  `COOKIE_KEY`; abas **Hoje** (progresso + botões), **Semana** e **Lembretes**.
- Botões genéricos: `+default` e `+2×default` para hábito simples; **Sessão**
  grava pai + filhos com o mesmo `session_id`. Na prática: água +250/+500,
  leitura +10/+20 páginas, pedal 40 min/10 km, corrida 50 min/5 km.
- API nova: `POST /api/login`, `POST /api/logout`, `GET /api/me`,
  `GET /api/hoje`, `GET /api/lembretes`, `GET /api/config`,
  `PATCH /api/sessoes/:id` (além de `GET /api/semana` e `POST /api/summary`).
- Manifest + service worker + ícones 192/512; `tools/gerar_assets.py` gera os
  ícones novos.
- Suítes: novas `teste_resumo_local.py` e `teste_pwa_local.py`, mais as seis
  anteriores, `verificar.py` e `tsc` — tudo verde.
- Contagens antes/depois do deploy: `event 49`, `checkin 12`, `reminder_log 5`,
  `reminder 13`, `habit 7`, `checkin_message 10`, `pending_input 0` (iguais).
- Deploy `c47eadbc`; sem migração.

---

## 1. Estado agora

| Item | Valor |
|---|---|
| Pasta | `C:\Users\Robert Francoestaile\Documents\habitos-cloud` |
| URL | <https://habitos.francoestaile.workers.dev> |
| Worker | código novo publicado (registro livre, `/hoje` v2, `/semana`, PWA) |
| Cron | **ligado**: `*/10 * * * *` UTC = lembretes 09:00–20:50 + resumo de domingo |
| D1 | banco `habitos`, id `2c03bc48-d609-498b-b488-2cb1f6cfb28e` |
| Migrações | `0001`, `0002`, `0003`, `0004` aplicadas no local e no remoto |
| Últimos commits | `98077cb` (resumo + PWA), `ea6d2a0` (/habito), `522267b` (/lembretes) |
| Git | branch `main`, árvore limpa |

Produção na hora da pausa:

```
event = 49   checkin = 12   reminder = 13
reminder_log = 5   checkin_message = 10   habit = 7   pending_input = 0
```

### Ponto de restauração

Bookmark tirado **antes** da `0003`:

```
0000000c-00000000-00005134-c0d75348c63efbdecd95dd2cd225a6cd
```

```powershell
npx wrangler d1 time-travel restore habitos --bookmark=0000000c-00000000-00005134-c0d75348c63efbdecd95dd2cd225a6cd
```

Ressalvas: rebobina o banco inteiro (perde o que entrou depois) e o Time Travel
do plano free guarda **7 dias** — este bookmark vale até ~08/12/2026. Há também
`build/backup-antes-0003.sql`, um retrato legível (não é botão de restore).

---

## 2. O que funciona hoje

### Telegram

| Comando | O que faz |
|---|---|
| `/start` | vincula o chat (primeira vez), atualiza o menu de comandos e mostra a ajuda |
| `/registrar` | mensagem com um botão por hábito ativo: Água, Pedal, Corrida, Meditação, Leitura |
| `/correr`, `/ler`, `/meditar`, `/agua`, `/pedalar` | atalhos; resolvem o hábito pelo `alias` no banco |
| `/hoje` | água com os 12 slots, pedal, corrida "X de 3 esta semana", meditação, leitura |
| `/desfazer` | apaga o último registro; sessão de par (min+km) sai inteira |
| `/semana` | resumo da semana ISO; `/semana 21:30` muda o horário do envio |
| `/teste agua`, `/teste pedal` | criam um check-in agora e enviam pelo mesmo caminho da fila |
| `/teste cron 09:00` | roda o agendador de verdade para o slot indicado |
| `/ajuda` | lista resumida |

Regras de registro:

- `/correr 5 30` = **5 km + 30 min** (primeiro km, depois min), gravados como
  **uma sessão** (`session_id` comum).
- `/correr 5km` grava só km; `/correr 30min` grava só min.
- `/correr 30` **não grava**: responde com botões "30 km" / "30 min".
- `/ler 25` = 25 páginas. `/ler 25km` é recusado com aviso de unidade.
- `/agua 250` é aditivo; `/agua` sem número abre 250/500.
- Um número com sufixo errado nunca grava.
- Reentrega do mesmo update do Telegram não duplica (`tg:msg:{message_id}`).

### Cron

- Trigger: `*/10 * * * *` UTC → 144 runs/dia. O slot do lembrete continua a
  hora cheia (09:00–20:00 local); os runs de :10 a :50 reenviam os "+30". O
  resumo de domingo usa o mesmo cron e envia quando `report_slot` bate.
- Cada disparo lê `reminder` e decide por hábito:
  - já processado naquele `(reminder, data, slot)` → ignora (`ja_processado`);
  - último evento do hábito há menos de `cooldown_minutes` (30 na água) → pula;
  - depois de `max_skips` (2) pulos seguidos por cooldown → envia mesmo assim;
  - último slot do dia (20:00 na água) → envia sempre;
  - hábito desativado → pula e registra `habit_inactive`.
- Tudo fica em `reminder_log` com `status` e `reason`.
- Lembretes cadastrados: água de hora em hora (09:00–20:00, aditiva, 250/500) e
  pedal às 11:00 (compromisso; o SIM agenda o passo 2 em +60 min, e só ele grava
  `bike_min` + `bike_km`).

### Tela (PWA)

- `/` abre a tela; sem cookie mostra o formulário de token. `POST /api/login`
  troca o token por cookie `habitos_sessao` (HttpOnly, SameSite=Lax, 30 dias).
- **Hoje**: um cartão por hábito com meta, barra e botões. `+250/+500` na água
  saem do `default_value` (250 → 250 e 500). Hábito de par mostra "Sessão
  (40 min · 10 km)" e grava pai + filhos com o mesmo `session_id`.
- **Semana**: mesmo texto do `/semana`, com o horário do envio automático.
- **Lembretes**: leitura dos horários ativos; ajuste continua no Telegram.
- Os registros do dia aparecem embaixo, com `×` para apagar (sessão de par sai
  inteira). `Sair` limpa o cookie.
- Instalável: `manifest.webmanifest` + ícones 192/512 + `sw.js` (casca offline;
  `/api/*` nunca entra no cache).

### Suítes de teste locais (todas verdes)

```powershell
npx wrangler dev --port 8787
python tools/teste_webhook_local.py     # 30 verificações
python tools/teste_cron_local.py        # dedupe, cooldown, max_skips, último slot, dry-run
python tools/teste_registro_local.py    # /registrar, atalhos, unidade, sessão, /desfazer
python tools/teste_resposta_local.py    # texto, +30, validade, precedência
python tools/teste_lembretes_local.py   # /lembretes, faixa, horário único
python tools/teste_habito_local.py      # /habito, assistente, off/on, meta
python tools/teste_resumo_local.py      # /semana, dry-run, dedupe, falha do Telegram
python tools/teste_pwa_local.py         # login/cookie, /api/hoje, eventos, sessão, assets
python tools/verificar.py               # schema + import, sem servidor
npx tsc --noEmit
```

---

## 3. Teste agora no Telegram

### Etapa 1 — registro (já publicada)

1. Mande `/start` uma vez para o menu do Telegram atualizar.
2. `/registrar` → devem aparecer 5 botões.
3. Toque em **Corrida** → o bot pede os valores.
4. Mande `5 30` → deve responder "Corrida: 5 km + 30 min" e "Esta semana: 1 de 3".
5. `/registrar` → **Água** → toque 250 e depois 500; o total sobe 750.
6. `/correr 42` → botões "42 km" / "42 min"; toque num deles.
7. `/ler 25`, `/meditar 10`, `/pedalar 40min 10km` → cada um responde com o
   total e o `/hoje` mostra todos.
8. `/desfazer` após um par → some o par inteiro, não metade.

### Etapa 2 — cron (já ligado)

1. `/teste cron 09:00` → chega a mensagem de água, igual à das 09:00.
2. Toque em 250 ml → o registro entra normalmente.
3. Abra `/health` no navegador: `ultimo_lembrete` deve mostrar
   `water-09`, a data de hoje, `09:00`, `sent`, `ok`.
4. O **primeiro disparo automático** é amanhã (02/12) às **09:00**. O pedal das
   11:00 vem em seguida. Não é preciso deixar o PC ligado.

Se algo não chegar, confira nesta ordem: `/health` (`telegram_vinculado`,
`ultimo_lembrete`), depois `npx wrangler tail` enquanto dispara outro
`/teste cron 09:00`.

Observação: `/teste cron` sem horário usa a hora atual; fora de 09:00–20:00 não
encontra lembrete e responde "Nenhum lembrete ativo neste horário". Use sempre
com `09:00`.

### Etapa 3 — resumo e tela (já publicados)

1. `/semana` → texto da semana atual. `/semana 21:30` muda o horário do envio
   automático (passos de 10 min).
2. Abra <https://habitos.francoestaile.workers.dev/>, entre com o `APP_TOKEN` e
   confira as abas **Hoje**, **Semana** e **Lembretes**.
3. Toque em `+250 ml`: o cartão sobe e o registro aparece embaixo com `×` para
   apagar. O botão "Sessão" do pedal grava 40 min + 10 km juntos.
4. No domingo, no horário configurado, o resumo chega sozinho. O dedupe por
   semana ISO impede dois envios na mesma semana.

---

## 4. Schema atual

```
event      id, habit_id*, value*, occurred_at*, local_date*, local_hour*,
           session_id, source_id*, idempotency_key*, note, created_at*,
           deleted_at
checkin    id, reminder_id, habit_id*, local_date*, slot, step*, parent_id,
           due_at*, sent_at, tg_message_id, answer, answered_at, answered_via,
           created_at*
reminder   id, habit_id*, prompt*, slot*, weekdays*, kind*, follow_up_minutes,
           cooldown_minutes*, max_skips*, active*, additive*
habit      id, label, unit, default_value, sort_order, active, target_daily
           (morta), group_id (morta), alias, emoji, parent_id,
           target_value, target_period ('day'|'week'),
           target_mode ('sum'|'sessions')
pending_input  chat_id (PK), checkin_id, habit_id, kind*, step, payload,
               created_at*
settings   id, timezone*, tg_chat_id, report_slot*
relatorio_semanal  semana (PK, ISO), local_date, sent_at, resumo
```

Catálogo de hábitos:

| id | alias | pai | meta | período | modo |
|---|---|---|---|---|---|
| water | agua | — | 2500 | day | sum |
| bike_min | pedalar | — | — | — | — |
| bike_km | — | bike_min | — | — | — |
| run_min | correr | — | 3 | week | sessions |
| run_km | — | run_min | — | — | — |
| meditation_min | meditar | — | — | — | — |
| reading_pages | ler | — | 20 | day | sum |

---

## 5. Decisões já tomadas

### Produto

- Custo zero, sem cartão, sem servidor para manter.
- Um usuário, chat fixo, sem `user_id`; fuso `America/Sao_Paulo`.
- Telegram é o canal principal; a tela (PWA) serve para ver e registrar rápido.
- Água: 250 ml fixo + 500 ml aditivo, meta 2.500 ml, 09:00–20:00 de hora em hora.
- Pedal: compromisso às 11:00; o horário muda por comando quando a rotina mudar.
- Corrida: meta **3 sessões por semana**, sem cobrança; mostrar "X de 3".
- Leitura: 20+ páginas por dia, registrada ao terminar.
- Meditação: sem meta e sem lembrete por enquanto.
- Número solto → **perguntar com botões** se é km ou min.
- Dois números → **km e min**, nessa ordem (`/correr 5 30`).
- `/registrar` e `/lembretes` precisam funcionar com botões, sem decorar sintaxe.
- Resumo de domingo com horário configurável (`settings.report_slot`, padrão
  22:00), deduplicado por semana ISO. Publicado.
- Segredos só via `wrangler secret`; nunca no chat, no terminal ou no git.

### Técnicas

- Eventos são fatos; compromisso é check-in. O SIM do pedal nunca vira evento.
- Soft delete; restaurar é `PATCH`, nunca `INSERT` de novo.
- Idempotência em duas camadas: `tg:cb:{callback_id}` e claim em
  `checkin.answered_at`; no registro livre, `tg:msg:{message_id}`.
- Sessão de par: dois eventos com o mesmo `session_id`; contar com
  `count(distinct session_id)`.
- `/desfazer` usa `rowid desc` (não `created_at`, que empata no mesmo segundo) e
  apaga a sessão inteira.
- `answerCallbackQuery` é cosmético: falha ali **nunca** pode impedir a gravação
  (foi um bug real pego pelo teste local).
- Cooldown 30 min na água (45 nos outros); 2 pulos seguidos; último slot sempre
  envia; tudo em `reminder_log`.
- `pulosConsecutivos` conta por **`habit_id`**, não por `reminder_id`.
- Metas por `target_value`/`target_period`/`target_mode`; `target_daily` morreu.

---

## 6. O que falta

### Feito em 02/12

- Bloco A: `/habito` (lista, assistente, off/on, meta) e `/lembretes`
  (faixa, horário único, ligar/desligar). Cobertos por `teste_habito_local.py`
  e `teste_lembretes_local.py`.
- Bloco B: `/semana`, resumo automático de domingo e `relatorio_semanal`.
- Bloco C: login por cookie, `/api/hoje`, `/api/lembretes`, `/api/sessoes`,
  tela Hoje/Semana/Lembretes, manifest e service worker.

### Próximos

1. `/stats` + heatmap (dias na meta, sequência, totais por semana).
2. Fila offline no PWA: guardar POST em IndexedDB e reenviar com a mesma
   `idempotency_key` (UUID do cliente).
3. Ajuste de valores na tela (hoje só defaults); editar registro em vez de
   apagar e recriar.
4. Exportar para CSV/Sheets sob demanda.

---

## 7. Comandos principais

### Rodar e testar

```powershell
cd "C:\Users\Robert Francoestaile\Documents\habitos-cloud"

npx tsc --noEmit
python tools/verificar.py
npx wrangler dev --port 8787            # outro terminal

python tools/teste_webhook_local.py
python tools/teste_cron_local.py
python tools/teste_registro_local.py
python tools/teste_resposta_local.py
python tools/teste_lembretes_local.py
python tools/teste_habito_local.py
python tools/teste_resumo_local.py
python tools/teste_pwa_local.py
```

O `.dev.vars` local tem token falso de propósito: envios falham com
`invalid token specified (HTTP 401)` e isso é esperado.

### Banco

```powershell
npx wrangler d1 migrations list   habitos --local
npx wrangler d1 migrations apply  habitos --local
npx wrangler d1 migrations list   habitos --remote
npx wrangler d1 migrations apply  habitos --remote

npx wrangler d1 execute habitos --remote --command "select count(*) from event"
npx wrangler d1 export  habitos --remote --output build/backup.sql
npx wrangler d1 time-travel info habitos --json
```

Leitura de JSON no PowerShell (o npm polui o stdout):

```powershell
function D1R {
  param($sql)
  $raw = npx wrangler d1 execute habitos --remote --json --command $sql 2>$null | Out-String
  $i = $raw.IndexOf('['); $j = $raw.LastIndexOf(']')
  ($raw.Substring($i, $j - $i + 1) | ConvertFrom-Json)[0].results
}
D1R "select reminder_id, slot, status, reason from reminder_log order by created_at desc limit 5"
```

### Publicar

```powershell
npx wrangler deploy
```

O deploy imprime `schedule: */10 * * * *` quando o cron está ativo. Se essa
linha não aparecer, o bloco `triggers` do `wrangler.jsonc` está comentado.

### Desligar o cron (emergência)

Comente o bloco `triggers` no `wrangler.jsonc` e rode `npx wrangler deploy`.
Nenhum lembrete automático sai; `/teste cron` continua funcionando.

### Segredos

```powershell
npx wrangler secret list
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
npx wrangler secret put APP_TOKEN
npx wrangler secret put COOKIE_KEY
```

### Git

```powershell
$env:Path = "C:\Program Files\Git\cmd;" + $env:Path
git status
git log --oneline
```

---

## 8. Armadilhas já pagas

- **O app antigo não pode rodar junto.** O webhook está registrado; long polling
  no mesmo bot recebe **409**. Não mexa em
  `Documents\lembretes_diarios\lembretes_francoestaile.pyw`.
- **Nunca insira evento de "compromisso".** Contaria dois pedais no mesmo dia.
- **Regenerar lembretes de água exige `additive = 1`.** O default é 0 e o botão
  de 500 ml deixaria de somar.
- **`callback_data` tem 64 bytes.** Ids de check-in são `chk_` + 12 caracteres.
- **`ON CONFLICT ... DO NOTHING RETURNING id` devolve `null` na duplicata** — é o
  sinal de "já registrado", não erro.
- **Recriar tabela no SQLite exige copiar todas as colunas NOT NULL.** O D1
  desfaz a migração inteira se uma faltar (foi o tropeço da `0003`).
- **`created_at` empata no mesmo segundo.** Use `rowid` para "último evento".
- **`answerCallbackQuery` não pode derrubar o fluxo.** Já foi corrigido; mantenha
  qualquer chamada nova de resposta a callback depois da escrita.
- **Cron é sempre UTC.** 09:00 local = 12:00 UTC. Um trigger às 01:00 UTC é
  22:00 local do dia anterior.
- **`/teste cron 09:00` grava log real** para a data de hoje; o disparo
  automático de amanhã é independente.

---

## 9. Próximo passo exato

**`/stats` + heatmap** (primeiro item depois da tela).

- `/stats` no Telegram: últimos 7/30 dias por hábito, dias na meta, sequência
  atual e melhor sequência. Reaproveitar `habitos.progresso` e uma consulta
  agregada por `local_date`.
- Heatmap no PWA: grade de 7 colunas (semana ISO), intensidade = % da meta
  diária; clicar num dia mostra os eventos daquele dia (`GET /api/hoje?date=`).
- Sem migração: tudo sai de `event`.
- Critérios: `/stats` responde em < 1 s com o histórico atual; heatmap mostra
  os últimos 90 dias; suíte nova cobre dia sem evento, dia na meta e sequência
  quebrada.
- Antes de publicar: suítes verdes + contagens antes/depois; depois commit +
  este arquivo.

### Ideias na fila

- Fila offline do PWA (IndexedDB + `idempotency_key` do cliente).
- Editar valor de um registro na tela.
- Exportar CSV/Sheets sob demanda.

---

## 10. Pendências externas

- Revogar/apagar `credentials.json` e `token.json` do Google Fit antigo em
  `Documents\lembretes_diarios`.
- Decidir o dia do desligamento definitivo do `.pyw`.
- Kindle: a leitura passa a ser registrada "ao terminar o livro" quando a compra
  sair; até lá, `/ler N` cobre.
- Bookmark do Time Travel expira em ~7 dias (08/12/2026).
