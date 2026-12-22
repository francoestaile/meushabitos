# CONTEXTO_PROJETO.md

Briefing técnico do **habitos-cloud** para outra IA (ou pessoa) entender o projeto do zero, sem o histórico da conversa. Descreve o que existe hoje, as regras que não podem ser quebradas e onde cada coisa mora.

> Documento gerado em 09/12/2026 a partir do código e do banco atuais. O estado vivo (deploys, pendências, aprendizados) fica no `RETOMADA.md`; este arquivo é o retrato estrutural.

---

## 1. Visão geral e stack

**O que é:** substituto web do antigo app desktop `lembretes_francoestaile.pyw`. É um rastreador de hábitos pessoal (usuário único) com três clientes:

- **PWA** (`pwa/`) para registrar hábitos, ver progresso, ajustar metas/lembretes e monitorar corrida/caminhada por GPS;
- **Telegram** para lembretes com botões e respostas por texto;
- **Cron** do Cloudflare para disparar lembretes e o resumo semanal.

**Filosofia:** custo zero (plano free do Cloudflare), sem servidor para manter, sem estado em memória, sem perder histórico.

**Stack:**

| Camada | Tecnologia |
|---|---|
| Runtime | Cloudflare Workers (TypeScript, ES modules) |
| Banco | Cloudflare D1 (SQLite), migrations em `migrations/` |
| Assets | Workers Assets servindo `pwa/` (`run_worker_first: true`) |
| Front | PWA em HTML/CSS/JS puro — `app.js` como ES module, `monitor.js` como script clássico |
| Offline | Service Worker (`pwa/sw.js`), cache da casca; `/api/*` é sempre rede |
| Bot | Telegram Bot API (webhook `POST /tg`) |
| Agendamento | Cron Cloudflare `*/10 * * * *` (UTC) |
| Ferramentas | `wrangler` 4.x, TypeScript 5.7, Python 3.10 para assets/verificação/testes |

**Produção:** `https://habitos.francoestaile.workers.dev` (Worker `habitos`). Config em `wrangler.jsonc`.

**Fuso e tempo:** tudo em `America/Sao_Paulo`; banco guarda epoch em **segundos** e `local_date`/`local_hour` já calculados no Worker. Semana é a ISO local, segunda a domingo.

---

## 2. Estrutura de arquivos

### Raiz

| Arquivo | Responsabilidade |
|---|---|
| `wrangler.jsonc` | Config do Worker: assets, D1, vars, cron `*/10 * * * *`, observabilidade |
| `package.json` | Scripts (`dev`, `deploy`, `verificar`, migrações, import) e devDependencies |
| `tsconfig.json` | Config TypeScript (strict, sem emit) |
| `README.md` | Visão geral e instruções de setup/deploy |
| `RETOMADA.md` | Registro de bordo: estado atual, deploys, aprendizados e bugs resolvidos |
| `.dev.vars` | Segredos/overrides locais (não vai para o git) |
| `.dev.vars.example` | Modelo dos segredos locais |
| `CONTEXTO_PROJETO.md` | Este briefing |

### `src/` (Worker)

| Arquivo | Responsabilidade |
|---|---|
| `index.ts` | Entrada do Worker: roteia `/health`, `/tg`, `/api/*`; senão entrega assets. `scheduled()` chama o scheduler e o resumo semanal |
| `api.ts` | API REST do PWA: auth, hábitos, eventos, lembretes, treinos, peso, stats, CSV; guarda dos hábitos fixos |
| `dados.ts` | Todo o SQL do D1: leituras/escritas idempotentes, soft delete, eventos, settings, fila, pendências |
| `habitos.ts` | Serviço de hábitos: menu, criação, edição, ativar/desativar, substituir pergunta, progresso do dia/semana |
| `estatisticas.ts` | Série diária e totais para heatmap/`/stats`, texto do `/stats` e exportação CSV |
| `treinos.ts` | Treinos de GPS: validação dos pontos, Haversine, criação (com evento na Corrida), listagem e detalhe |
| `lembretes.ts` | Gestão de lembretes (faixa de horários, ligar/desligar, preservação de histórico) |
| `scheduler.ts` | O que o cron faz: slots horários, dedupe por `reminder_log`, cooldown, teto de pulos, reenvio de adiados |
| `fila.ts` | Fila única de envio de mensagens (webhook + cron) para nada sair duplicado |
| `resposta.ts` | Motor único de resposta a lembrete (botão, texto, PWA): água aditiva, par, adiamento, janela de validade |
| `registro.ts` | Registro livre no Telegram (`/registrar`, atalhos `/correr`, `/ler`…): parsing de número/unidade e pares |
| `resumo.ts` | Resumo de domingo (texto e envio no `report_slot`), deduplicado em `relatorio_semanal` |
| `telegram.ts` | Cliente mínimo da Bot API (`sendMessage`, `editMessageText`, `answerCallbackQuery`…) |
| `tg.ts` | Webhook do Telegram: comandos, botões, claim, passo 2, ajuste, `/desfazer`, `/semana`, `/stats` |
| `habito_cmd.ts` | Comando `/habito`: lista, assistente de criação, ligar/desligar, meta |
| `sessao.ts` | Login do PWA: troca `APP_TOKEN` por cookie HttpOnly assinado com `COOKIE_KEY` |
| `seguranca.ts` | Comparação de segredos em tempo constante (SHA-256 + loop fixo) |
| `tempo.ts` | Datas/horas em `America/Sao_Paulo` sem biblioteca externa; semana ISO; epoch em segundos |
| `ids.ts` | IDs curtos base32 (12 chars) para check-in/callback |
| `env.ts` | Contrato `Env` (bindings, vars, secrets) e helper `json()` |

### `pwa/` (front)

| Arquivo | Responsabilidade |
|---|---|
| `index.html` | Casca do PWA: login, topo, 4 abas (Hoje/Semana/Progresso/Ajustes), formulários, diálogo de retomada, scripts |
| `app.js` | Toda a lógica de UI: auth, abas, cards, registros, progresso, ajustes, lembretes, monitor de GPS (iniciar/finalizar/checkpoint/recuperação), exportação |
| `skin-boot.js` | Script síncrono do `<head>`: resolve skin/tema antes da primeira pintura, `?skin=`/`?tema=`, expõe `window.Aparencia` |
| `aparencia-ui.js` | Liga a seção Aparência (Ajustes), reflete o estado e adiciona `html.digitando` quando um campo recebe foco |
| `monitor.js` | Lógica pura do monitor exposta em `window.MonitorTreino`: `Rastreador` (watchPosition), Haversine, formatadores, `svgTrajeto`, `gpx`. Sem DOM — reaproveitável num Foreground Service do APK |
| `sw.js` | Service Worker: cache da casca (`habitos-vNN`), navegação network-first, `/api/*` e `/tg` nunca cacheados |
| `manifest.webmanifest` | Manifest PWA (standalone, ícones 192/512) |
| `pixel-snow.js` / `pixel-snow.css` | Fundo de neve pixelada — **desativado** no `app.js` por performance |
| `previa-fontes.html` | Página de prévia da fonte Silkscreen |
| `styles/theme.css` | Variáveis da paleta base bege/marrom (fonte única das cores de superfície) |
| `styles/app.css` | Todo o estilo da UI Pixel: cards, abas, calendário, formulários, skin do treino, diálogo |
| `styles/skins/base.css` | Camada neutra: esconde `.so-moderno` fora do tema Moderno |
| `styles/skins/moderno-tokens.css` | Fontes Inter/Geist Mono self-hosted (OFL) e tokens `--m-*` (escuro/claro) |
| `styles/skins/moderno.css` | Tema Moderno completo, escopado em `html[data-skin="moderno"]` |
| `peso.css` | Estilos do acompanhamento de peso (cartão, gráfico SVG, tabela), com bloco Moderno |
| `assets/` | Sprites dos personagens, ícones, fontes woff2 (Silkscreen, Inter, Geist Mono), licenças, som e favicon |

### `migrations/`

| Migração | O que muda |
|---|---|
| `0001_init.sql` | Schema base: `source`, `habit`, `event`, `reminder`, `checkin`, `reminder_log`, `settings` + catálogo inicial (Água, Pedal, Corrida, Meditação, Leitura) e 12 lembretes de água |
| `0002_agua_aditiva.sql` | `reminder.additive` (água aceita vários toques) e tabela `pending_input` |
| `0003_habitos_livres.sql` | `habit.alias/emoji/parent_id/target_*`; pares pai/filho; metas por período; `pending_input` generalizado; `relatorio_semanal`; `settings.report_slot` |
| `0004_resposta_texto.sql` | `habit.reply_window_minutes`, tabela `checkin_message`, `checkin.snoozes/last_snooze_key` |
| `0005_log_mode.sql` | `habit.log_mode` (`value`/`set`) e `habit.rep_presets` (JSON) |
| `0006_treinos.sql` | Tabela `treino` (rota GPS) + índice por dia |
| `0007_corrida_dias.sql` | Corrida passa a meta de **3 dias/semana** (`target_mode = 'days'`) |
| `0008_event_resposta.sql` | Coluna `event.resposta` (marca o "Não" das perguntas sim/não) |
| `0009_peso.sql` | `habit.kind` (`acumulo`/`medida`) e `habit.weigh_weekday` (dia sugerido do peso) |

### `tools/`

| Arquivo | Responsabilidade |
|---|---|
| `verificar.py` | A rede de segurança: aplica schema + import num SQLite em memória e confere números, idempotência e soft delete |
| `importar_csv.py` | Converte `historico_habitos.csv` em `build/import.sql` idempotente |
| `gerar_assets.py` | Gera sprites, ícones, favicon, som e `theme.css` a partir de `pixelart.py` |
| `pixelart.py` | Paleta e desenho pixel art (só Pillow) |
| `contagens.py` | Contagens rápidas do banco |
| `contraste_skins.py` | Valida o contraste WCAG AA dos tokens do tema Moderno (escuro e claro) |
| `teste_*.py` | Suítes locais contra `wrangler dev` em `:8787` (cron, hábito, lembretes, PWA, registro, resposta, resumo, stats, treino, webhook) |

---

## 3. Banco de dados (D1)

**Convenções:** timestamps em epoch de segundos (UTC); `local_date` `YYYY-MM-DD` e `local_hour` calculados no Worker em `America/Sao_Paulo`; histórico só sai por **soft delete** (`deleted_at`); toda escrita é **idempotente** (chave única).

### Tabelas (estado após a `0008`)

**`source`** — catálogo de origens: `id` (`telegram`, `pwa`, `pc`, `import`), `note`.

**`habit`** — o hábito e como é medido:
- `id`, `label`, `unit`, `default_value`, `sort_order`, `active`, `alias` (único, só no hábito de menu), `emoji`
- `parent_id` (filho de par aponta para o pai)
- `target_value`, `target_period` (`day`/`week`), `target_mode` (`sum`/`sessions`/`days`)
- `reply_window_minutes` (padrão 60), `log_mode` (`value`/`set`, padrão `value`), `rep_presets` (JSON)
- `kind` (0009): `acumulo` (padrão; valores somam) ou `medida` (peso: leituras pontuais que nunca somam; a última do dia vale)
- `weigh_weekday` (0009): dia sugerido para pesar (1=seg … 7=dom; nulo = sem dia fixo)
- colunas legadas mantidas: `target_daily`, `group_id`

**`event`** — fatos, append-only:
- `id`, `habit_id` → habit, `value REAL NOT NULL CHECK (value > 0)`, `occurred_at`, `local_date`, `local_hour`
- `session_id` (agrupa os eventos de uma sessão de par), `source_id` → source
- `idempotency_key UNIQUE`, `note`, `created_at`, `deleted_at`
- `resposta TEXT` (0008): `'nao'` marca a resposta negativa de pergunta sim/não; nulo = registro normal/"Sim"
- Índices parciais: `idx_event_dia`, `idx_event_ts`; `idx_event_sessao`

**`reminder`** — regras de lembrete: `id`, `habit_id`, `prompt`, `slot`, `weekdays`, `kind` (`simple`/`commitment`), `follow_up_minutes`, `cooldown_minutes`, `max_skips`, `active`, `additive`.

**`checkin`** — cada pergunta enviada e a resposta:
- `id`, `reminder_id`, `habit_id`, `local_date`, `slot`, `step`, `parent_id`
- `due_at`, `sent_at`, `tg_message_id`, `answer`, `answered_at`, `answered_via`
- `created_at`, `snoozes`, `last_snooze_key`
- Únicos: `(habit_id, local_date, slot, step)` e fila por `due_at`

**`checkin_message`** — liga mensagem do bot a check-in: `chat_id`, `message_id`, `checkin_id`, `created_at`; PK `(chat_id, message_id)`.

**`pending_input`** — estado de conversas do bot (sem RAM): `chat_id` PK, `checkin_id`, `habit_id`, `kind`, `step`, `payload`, `created_at`.

**`reminder_log`** — trilha/dedupe do scheduler: `id`, `reminder_id`, `local_date`, `slot`, `status`, `reason`, `gap_minutes`, `created_at`; único `(reminder_id, local_date, slot)`.

**`settings`** — linha única (`id = 1`): `timezone`, `tg_chat_id`, `report_slot` (padrão `22:00`).

**`relatorio_semanal`** — resumo de domingo já enviado: `semana` (ISO, PK), `local_date`, `sent_at`, `resumo`.

**`treino`** — treinos de GPS:
- `id`, `local_date`, `started_at`, `ended_at`, `duration_sec`, `distance_m`, `avg_pace_sec_per_km`, `coords` (JSON), `created_at`
- `coords` é `[[lat, lng, epoch_seg], ...]`; um ponto retomado após queda de GPS pode ter um 4º elemento `1` (`gapFromPrevious`)
- Índice `idx_treino_local_date`

**`d1_migrations`** — controle interno do wrangler.

---

## 4. Regras de negócio e fluxos críticos

### 4.1 Hábitos pai/filho (pares)

- O hábito **pai** é o que aparece no menu e no PWA; o **filho** não vira botão próprio (ex.: `run_min`/`run_km`, `bike_min`/`bike_km`).
- Uma sessão de par grava um evento por componente com o **mesmo `session_id`**. A meta `sessions` conta `count(distinct session_id)` por grupo (`coalesce(parent_id, id)`), não o número de eventos.
- Unidades decidem onde o valor cai: o km vai para o hábito de unidade `km` (o pai, se ele já for km; senão o filho). Isso vale para o GPS e para o registro manual da Corrida.

### 4.2 Metas (`target_mode`)

| Modo | Conta | Exemplo |
|---|---|---|
| `sum` (`day`/`week`) | Soma do valor do hábito no período | Água: 2500 ml/dia |
| `sessions` (`week`) | Sessões distintas (por `session_id`) | Corrida antiga: 3 treinos/semana |
| `days` (`week`) | Dias distintos com registro no grupo | Corrida: 3 dias/semana |

- Em `days`, vários registros no mesmo dia contam **1 dia**; a quilometragem do dia continua somando. A contagem olha o grupo inteiro (pai + filhos), tanto em `habitos.progresso` quanto em `estatisticas.montar`.
- `target_mode = 'days'` é o modo atual da Corrida (migração `0007`), meta 3/semana.

### 4.3 Modalidade Sim/Não (`log_mode = 'check'`)

- O `label` é a pergunta ("Tomei o remédio hoje?"), sem data final automática.
- Máximo **1 evento por dia** por pergunta (trava em `eventoDoDia`).
- **"Sim"** grava um evento normal (`resposta` nula). **"Não"** também grava uma linha: `value = 1` + `resposta = 'nao'` (a tabela tem `CHECK (value > 0)`, então o marcador é a coluna, não o valor zero). Ignorar o card não grava nada.
- O card mostra `✅ Confirmado` ou `❌ Não`; o histórico mostra "Não" em vez do valor.
- **Histórico independente por pergunta:** editar o texto de uma pergunta `check` cria um **novo hábito** com ID novo e desativa a antiga (`habitos.substituirPergunta`). Eventos e lembretes ficam no ID original. Perguntas `check` inativas continuam no seletor de Progresso com `inativo: true`.
- **Emoji da pergunta:** `habit.emoji` é escolhido no formulário de criar/editar (o campo aparece também para `check`). Editar só o emoji mantém o mesmo hábito; editar o texto cria o novo já com o emoji escolhido. Sem emoji, o fallback é ❓ (pergunta) ou 🎯 (demais hábitos).

### 4.4 Hábitos fixos

- **Água (`water`)** e **Corrida (`run_min`)** são fixos: o backend recusa desativar ou excluir (HTTP 409) e a UI de Ajustes esconde as ações, mostrando o selo **fixo**.
- Água tem comportamento fixo: meta diária de 2500 ml, botões +250/+500 ml, cooldown de toque (`WATER_TAP_GUARD_SECONDS`, 60 s em produção, 0 no `.dev.vars` local) e lembretes de 09:00 a 20:00.
- Corrida tem comportamento fixo: botão rápido de **5 km** e campo de **km personalizado** na aba Hoje; o GPS grava no mesmo hábito.

### 4.5 Monitor de GPS (corrida/caminhada)

**Fluxo:** card "Monitorar corrida/caminhada!" na aba Hoje (logo após os cards Sim/Não) → **Iniciar** → `watchPosition({ enableHighAccuracy: true, maximumAge: 0, timeout: 20000 })`, sem pausar → status "Buscando GPS..." → "Monitorando" → **Finalizar**.

**Filtros no cliente** (`pwa/monitor.js`): descarta `accuracy > 30 m` e deslocamento < 3 m. Pontos aceitos são `[lat, lng, epoch_seg]`.

**Distância:** Haversine entre pontos consecutivos, somada no cliente durante o treino. O Worker **recalcula** distância, duração e ritmo a partir dos pontos ao salvar (não confia no navegador).

**Auto-Save (`localStorage`):** durante o treino, a cada ponto aceito, a cada 10 s e ao esconder a aba, grava em `treino_em_andamento`:
```json
{ "habitId": "run_min", "startTime": 0, "lastUpdateTime": 0, "distanceKm": 0,
  "points": [[lat, lng, t]], "startPoint": [lat, lng, t] }
```
A chave só é apagada ao **Finalizar/Salvar com sucesso** ou **Descartar** (falha de rede preserva o rascunho).

**Recuperação ao abrir o app:** se há rascunho, pega a posição atual (timeout ~5 s) e compara com `startPoint` por Haversine:
- **≤ 150 m do início:** "Treino interrompido" + **Salvar treino agora**, **Continuar correndo**, **Descartar**;
- **longe:** **Continuar treino**, **Finalizar e salvar até aqui**, **Descartar**;
- **sem GPS:** as mesmas opções em modo neutro.

"Continuar" retoma o `Rastreador` com pontos/distância salvos e `inicioMs` original (tempo decorrido recalculado). "Salvar" usa `started_at = startTime` e `ended_at = lastUpdateTime`.

**`gapFromPrevious`:** ao retomar, o primeiro ponto novo recebe o 4º elemento `1`. A distância em linha reta entre o último ponto antes da queda e o ponto retomado **continua somando**. O backend preserva essa flag no JSON.

**SVG do trajeto:** projeção equirretangular normalizada (min/max, corrige longitude pelo cosseno da latitude média), preserva proporção, norte para cima, margem, círculos de início (verde) e fim (vermelho). Trechos contínuos = linha sólida; trecho de intervalo = path separado com `stroke-dasharray="4 4"` e `stroke-opacity="0.45"`.

**GPX:** GPX 1.1 com `<trkpt lat lon><time>ISO 8601</time></trkpt>`, compatível com Strava/mapas. Botão **"Exportar Rota / Strava (GPX)"**.

**Salvar treino:** `POST /api/treinos` grava a rota no `treino` e, no mesmo batch transacional, **um evento de km na Corrida** (`session_id = ses_gps_<treino_id>`), na unidade km. A meta semanal de dias conta o treino uma vez.

### 4.6 CSV

- `GET /api/export.csv?days=1..3650&date=YYYY-MM-DD&habit=<id>`: cabeçalho `data,hora,habito,valor,unidade,sessao,origem,nota`; exclui soft-deleted; `habit` filtra o hábito e seus filhos de par.
- **Ajustes → Backup:** "Exportar Histórico (CSV)" (todos os hábitos, `days=3650`) e "Importar Histórico (CSV)" (ainda sem endpoint; mostra aviso). Explicação só no `?`.
- **Progresso:** botão dinâmico "Exportar histórico de [Hábito]" do hábito selecionado (`days=3650&habit=<id>`), com `?` explicando.
- Importação de base continua sendo `tools/importar_csv.py` → `build/import.sql` → `wrangler d1 execute`.

### 4.7 Outros fluxos

- **Telegram:** o primeiro `/start` vincula o chat (`settings.tg_chat_id`); depois mensagens de outro chat são ignoradas. Respostas `1/sim/um`, `2/não/nao/dois`, `+30/adiar` (máx. 2), `/desfazer`, `/semana`, `/stats`, `/habito`, `/lembretes`, atalhos por alias.
- **Auth PWA:** `APP_TOKEN` → cookie HttpOnly assinado (`COOKIE_KEY`) ou `Authorization: Bearer` nos testes/scripts. O token nunca vai para `localStorage`.
- **Scheduler:** cron a cada 10 min; slot horário processado uma vez (`reminder_log`), cooldown, teto de pulos, reenvio de adiados. Resumo de domingo no `report_slot`.

### 4.8 Peso (hábito de medida, opcional)

- Hábito `kind = 'medida'` criado em **Ajustes → Peso** (não existe em instalação nova; só Água e Corrida são fixos). Unidade `kg`, alias `peso`.
- Uma leitura efetiva por dia: a **última** do dia vale; as anteriores ficam no histórico (append-only). Valores válidos: 20,0 a 400,0 kg, com vírgula ou ponto na entrada.
- `target_value` guarda o **peso-alvo** (referência), mas o hábito **não expõe `meta`**: nunca é somado.
- `GET /api/peso` devolve configuração + série efetiva; `PUT /api/peso/config` ativa/pausa, define dia sugerido (1–7 ou nulo), horário, lembrete e alvo.
- Agregações (`habitos.progresso`, `estatisticas.montar`, `/stats`, `/semana`, resumo) mostram a **última leitura** ou marcam `medida`, jamais a soma. A visão de Progresso usa gráfico SVG e tabela semanal calculados no cliente.

---

## 5. Restrições do projeto

**O que precisa ser preservado:**

1. **O app antigo `.pyw` é intocável.** Ele vive fora deste repositório; nenhuma mudança daqui pode depender de alterá-lo.
2. **Custo zero e sem servidor:** Cloudflare free (Worker + D1 + cron + assets). Nada de serviço pago, GPU, banco externo ou processo permanente.
3. **Usuário único:** sem multiusuário, sem cadastro; o acesso é `APP_TOKEN`/cookie e um chat do Telegram.
4. **Sem estado em memória:** conversas, pendências e filas moram no D1 (`pending_input`, `checkin`, `reminder_log`).
5. **Nunca apagar histórico:** eventos e check-ins são append-only com soft delete. Hard delete só em hábito sem histórico (e nunca nos fixos).
6. **Escritas idempotentes:** `event.idempotency_key` é único; reentregas do Telegram e retries não duplicam.
7. **Independência de backend/dados para o futuro:** o PWA fala apenas HTTP com `/api/*` e assets estáticos. Dados e lógica não podem vazar para o front de forma que impeça um re-skin ou a conversão em APK offline (o `monitor.js` foi isolado justamente para virar Foreground Service).
8. **Convenções de tempo:** epoch em segundos; `local_date`/`local_hour` do Worker; `America/Sao_Paulo`; semana ISO segunda-domingo.
9. **`CHECK (value > 0)` no event:** representações especiais (como "Não") usam marcadores (`resposta`), nunca valor zero/negativo.
10. **Checks locais antes de deploy:**
    - `node --check pwa/*.js` em **todos** os arquivos (um erro de sintaxe já derrubou o PWA em produção);
    - `npx tsc --noEmit`;
    - `python tools/verificar.py`;
    - suítes `tools/teste_*_local.py` contra `wrangler dev` em `:8787`.
    - `teste_pwa_local.py` falha hoje na pré-condição "12 lembretes de água vs. 14" por sujeira do D1 **local**; isso não é regressão.
11. **`sw.js`:** sempre subir `CACHE` (`habitos-vNN`) ao mudar qualquer arquivo da casca.
12. **Migrações:** aplicar em `--local` e `--remote` antes de publicar quando o schema muda; nunca editar migrations já aplicadas.
13. **Segredos:** nunca em `wrangler.jsonc` nem no git. Produção via `wrangler secret put`; local via `.dev.vars`.
14. **Tema:** no tema **Pixel**, só o fundo do `body` muda por tema; cards, menus, botões, bordas e textos ficam sempre na paleta bege/marrom. O tema **Moderno** usa tokens próprios (`--m-*`): no **claro** repete exatamente a paleta do Pixel; no **escuro** é o espelho por papel da mesma paleta quente (sem cinza-azulado). Convivem sem alterar o Pixel.

---

## 6. Comandos úteis

```powershell
npm install
npm run dev                      # wrangler dev (preview em http://127.0.0.1:8787)
npm run deploy                   # wrangler deploy
npm run verificar                # python tools/verificar.py
npm run db:migrate:local         # wrangler d1 migrations apply habitos --local
npm run db:migrate:remote        # wrangler d1 migrations apply habitos --remote
python tools/teste_treino_local.py  # (com o dev server rodando)
```

**Produção:** `https://habitos.francoestaile.workers.dev` · **Estado atual:** ver `RETOMADA.md`.
