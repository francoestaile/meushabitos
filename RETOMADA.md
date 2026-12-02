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

---

## 1. Estado agora

| Item | Valor |
|---|---|
| Pasta | `C:\Users\Robert Francoestaile\Documents\habitos-cloud` |
| URL | <https://habitos.francoestaile.workers.dev> |
| Worker | código novo publicado (registro livre + `/hoje` v2 + cron) |
| Cron | **ligado**: `*/10 12-23 * * *` UTC = **09:00–20:50** em São Paulo |
| D1 | banco `habitos`, id `2c03bc48-d609-498b-b488-2cb1f6cfb28e` |
| Migrações | `0001`, `0002`, `0003`, `0004` aplicadas no local e no remoto |
| Últimos commits | `522267b` (/lembretes), `5d734ca` (cron 10 min + cooldown), `3088d2f` (resposta por texto) |
| Git | branch `main`, árvore limpa |

Produção na hora da pausa:

```
event = 46 (41 do import + 5 toques de água)   checkin = 5
reminder = 13                                  reminder_log = 0
pending_input = 0                              habit = 7
```

`reminder_log = 0` porque o cron acabou de ser ligado: a primeira linha nasce no
disparo manual ou no primeiro horário automático.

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

- Trigger: `0 12-23 * * *` UTC → 12 disparos por dia, 09:00–20:00 local.
- Cada disparo lê `reminder` e decide por hábito:
  - já processado naquele `(reminder, data, slot)` → ignora (`ja_processado`);
  - último evento do hábito há menos de `cooldown_minutes` (45 na água) → pula;
  - depois de `max_skips` (2) pulos seguidos por cooldown → envia mesmo assim;
  - último slot do dia (20:00 na água) → envia sempre;
  - hábito desativado → pula e registra `habit_inactive`.
- Tudo fica em `reminder_log` com `status` e `reason`.
- Lembretes cadastrados: água de hora em hora (09:00–20:00, aditiva, 250/500) e
  pedal às 11:00 (compromisso; o SIM agenda o passo 2 em +60 min, e só ele grava
  `bike_min` + `bike_km`).

### Suítes de teste locais (todas verdes)

```powershell
npx wrangler dev --port 8787
python tools/teste_webhook_local.py     # 30 verificações
python tools/teste_cron_local.py        # dedupe, cooldown, max_skips, último slot, dry-run
python tools/teste_registro_local.py    # /registrar, atalhos, unidade, sessão, /desfazer
python tools/verificar.py               # schema 0001..0003 + import, sem servidor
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
- Telegram é o canal principal; PWA depois.
- Água: 250 ml fixo + 500 ml aditivo, meta 2.500 ml, 09:00–20:00 de hora em hora.
- Pedal: compromisso às 11:00; o horário muda por comando quando a rotina mudar.
- Corrida: meta **3 sessões por semana**, sem cobrança; mostrar "X de 3".
- Leitura: 20+ páginas por dia, registrada ao terminar.
- Meditação: sem meta e sem lembrete por enquanto.
- Número solto → **perguntar com botões** se é km ou min.
- Dois números → **km e min**, nessa ordem (`/correr 5 30`).
- `/registrar` e `/lembretes` precisam funcionar com botões, sem decorar sintaxe.
- Resumo de domingo com horário configurável (`settings.report_slot`, padrão
  22:00). Ainda não implementado.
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
- Cooldown 45 min; 2 pulos seguidos; último slot sempre envia; tudo em
  `reminder_log`.
- `pulosConsecutivos` conta por **`habit_id`**, não por `reminder_id`.
- Metas por `target_value`/`target_period`/`target_mode`; `target_daily` morreu.

---

## 6. O que falta

### Bloco A — gestão por comando (antes do resumo)

| # | Item | Situação |
|---|---|---|
| 4 | `/habito novo`, `/habito off`, `/habito on`, `/habito lista`, `/habito meta` | pendente |
| 5 | `/lembretes` (lista + botões) e `/lembrete agua 07:00-21:00/60`, `/lembrete pedal 11:30`, `/lembrete agua off/on` | pendente |
| 6 | `/hoje` v2 | **feito antes do previsto** |
| 7 | testes locais dos itens 4–5 | pendente (3–6 cobertos) |

`src/habitos.ts` já tem `criar`, `definirAtivo`, `definirMeta`, `todos`,
`resolver`, `menu`, `progresso` — os comandos são só a casca.

### Bloco B — resumo de domingo

1. `/semana` manual, para conferir o texto antes de automatizar.
2. Cron do resumo + `relatorio_semanal`, respeitando `settings.report_slot`.
3. **Atenção ao fuso:** 22:00 local = 01:00 UTC, fora da janela `12-23` do cron
   atual. Ou amplie o trigger para `0 * * * *` (24 execuções/dia, irrelevante no
   free) e deixe o banco decidir, ou adicione `0 1 * * 1` (segunda 01:00 UTC =
   domingo 22:00 local). A primeira opção é a única que mantém o horário
   realmente configurável.
4. Dedupe pela chave `semana` (`2026-W49`) em `relatorio_semanal`.

### Bloco C — PWA (fase 3)

- Login por cookie (`COOKIE_KEY` já existe).
- `GET /api/dia`, `POST /api/sessions` (1..n eventos com um `session_id`).
- Tela de um toque ("corri hoje" com km/min pré-preenchidos).
- Fila offline com UUID gerado no cliente e reenviado igual.
- Desfazer por sessão.

Depois: `/stats` + heatmap (4), pixel art no PWA (5), export para Sheets (6).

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

O deploy imprime `schedule: 0 12-23 * * *` quando o cron está ativo. Se essa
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

**Bloco A, item 4: `/habito`** (depois item 5, `/lembrete`).

### 4.1 `/habito lista`

`habitos.todos(env)` já devolve ativos e desativados. Uma linha por hábito:
`emoji label — alias — meta — ativo/desativado`. Filhos indentados.

### 4.2 `/habito novo` (assistente)

Fluxo em `pending_input` (kind `habito`, campo `step`, `payload` JSON), sem
estado em memória:

1. nome → 2. unidade (botões: min, km, páginas, ml, "outra") →
3. meta (botões: "sem meta", "por dia", "por semana") → valor numérico →
4. alias sugerido a partir do nome, com opção de aceitar ou digitar outro.

No fim chama `habitos.criar`. Erros de validação (`ErroHabito`) voltam como
mensagem e mantêm o passo atual.

### 4.3 `/habito off ler`, `/habito on ler`, `/habito meta correr 4 semana`

- `off/on` → `habitos.definirAtivo` (desliga lembretes junto; religar não religa).
- `meta` → `habitos.definirMeta`; aceitar `dia|semana` e inferir `sessions`
  quando o hábito tem par (corrida/pedal) e o período é semanal.

### 5. `/lembretes` e `/lembrete`

- `/lembretes` → lista compacta e botões por hábito; tocar abre os horários
  daquele hábito com opção de ligar/desligar.
- `/lembrete agua 07:00-21:00/60` → **regenera as linhas** de água nessa faixa
  (delete/insert), gravando `additive = 1` nas novas.
- `/lembrete pedal 11:30` → move a linha `bike-11` para `11:30` (o id pode ficar).
- `/lembrete agua off` / `on` → `active` em todas as linhas do hábito.
- Validação: `HH:MM`, faixa com passo em minutos, no máximo 24 slots.

### Critérios de aceite

Criar "alongamento" (min, 3×/semana) pelo Telegram, desativar, religar, mudar a
meta da corrida para 4, mudar a água para 07:00–21:00/60, desligar e religar a
água, e ver tudo refletido no `/hoje` e no `/lembretes`. Rodar
`python tools/teste_registro_local.py` e `python tools/teste_cron_local.py` de
novo antes de publicar. **Nenhum deploy sem os testes verdes.**

---

## 10. Pendências externas

- Revogar/apagar `credentials.json` e `token.json` do Google Fit antigo em
  `Documents\lembretes_diarios`.
- Decidir o dia do desligamento definitivo do `.pyw`.
- Kindle: a leitura passa a ser registrada "ao terminar o livro" quando a compra
  sair; até lá, `/ler N` cobre.
- Bookmark do Time Travel expira em ~7 dias (08/12/2026).
