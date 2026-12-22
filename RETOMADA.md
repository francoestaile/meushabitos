# RETOMADA — habitos-cloud

Documento de passagem, escrito em **01/12/2026**. O projeto está **no ar**, com
lembretes automáticos ligados e registro livre funcionando. Este arquivo é
autossuficiente: qualquer assistente consegue continuar daqui sem o histórico
da conversa.

## Atualização 22/12/2026 — Resumo semanal compartilhável em PNG (client-side)

- **Aba Semana:** removidos o selo `"ainda não enviado"`/`"enviado"` e o aviso
  `"Envio automático: domingo às ..."`. Adicionados o botão
  `"Compartilhar resumo da semana"` e a dica discreta `"Melhor compartilhar no domingo"`.
- **Privacidade:** ao compartilhar, um diálogo com checkboxes permite escolher quais
  hábitos entram na imagem (preferência de ocultos salva em `habitos.semana_ocultos`).
- **Novo módulo `pwa/semana-imagem.js`:** gera PNG vertical `1080×1920` via `<canvas>`
  seguindo o tema ativo (Claro/Escuro), com logo + `"Hábitos"`, pílula do período,
  título `"Uma semana de evolução"`, frases em primeira pessoa sem `%` nem metas
  (singular/plural natural), e marca d'água discreta `"Hábitos"`. Usa
  `navigator.share` com arquivo e fallback para download direto.
- **Backend `src/resumo.ts`:** `montar()` agora também retorna `itens` estruturados
  (`dias`, `dias_total`, `sessoes`, `valores`) no `GET /api/semana`, mantendo `texto`.
- **`sw.js` em `habitos-v33`** (inclui `/semana-imagem.js`).

## Atualização 22/12/2026 — Backup completo (JSON) em Ajustes

- **Novo módulo `src/backup.ts`:** exportação (`GET /api/backup`) e restauração
  idempotente (`POST /api/backup/restore`) em JSON (`habitos-backup-AAAA-MM-DD.json`,
  formato `habitos-backup`, versão `1`, limite de 15 MB).
- **Conteúdo exportado:** todos os hábitos (ativos e arquivados, mesmo sem registros)
  com configurações completas, lembretes, registros históricos, treinos GPS com todos
  os pontos/pausas (`p[3]=1`) e preferências básicas (`modo`, `timezone`,
  `report_slot`). Tokens e `tg_chat_id` ficam fora do arquivo.
- **Restauração com merge seguro:** numa instalação limpa com os 3 hábitos fixos
  (Água, Corrida/Caminhada e Controle de peso), reconhece e mescla os fixos sem
  duplicar, mantém fixos ativos, cria os hábitos extras (preservando arquivados,
  emojis, metas e modalidade Sim/Não) e restaura eventos/treinos ignorando duplicatas
  (re-importar o mesmo JSON gera zero duplicações).
- **UI em Ajustes:** cartões separados para **Backup completo (JSON)** (`Fazer backup`
  e `Restaurar backup`) e **Planilha (CSV)** (`Exportar CSV`).
- **`sw.js` em `habitos-v32`**.
- **Deploy Cloudflare:** não executado neste ambiente (sem credenciais `wrangler`);
  rodar `npx wrangler deploy` no repositório local.

## Atualização 22/12/2026 — UI única limpa, 3 hábitos fixos, correção treino GPS/GPX e novo logo

- **Skin Clássica / pixel-art removida por completo:** excluídos sprites
  (`personagem_*.png`, `icone_*.png` legados), fonte Silkscreen, `som_pergaminho.wav`,
  `previa-fontes.html` e `pwa/styles/skins/`. O app agora tem **uma única interface
  tonal limpa** (Claro e Escuro), com `theme.css` (fontes Inter/Geist Mono + tokens
  `--d-*`) e `app.css` unificado sem bordas escuras pesadas nem sombras.
- **Paleta final:**
  - Claro: fundo `#E4E9EE`, cards `#F2F5F8`, trilhos `#E9EDF1` / `#D7DEE5`,
    texto `#1A2430`, secundário `#566574`, acento `#8A5A33` (hover `#764A28`, sobre
    acento `#FBF3EA`).
  - Escuro: fundo `#131A22`, cards `#1A242E`, trilhos `#243240`, texto `#E1E6EA`,
    secundário `#8B99A6`, acento `#BF9068`.
- **Ajustes visuais:** `html`/`body` cobrem `min-height: 100dvh` com `--d-fundo` até o
  fim da tela (sem faixa marrom no rodapé); cabeçalho “Hoje” em caixa tonal; emojis em
  ladrilho fixo `40x40px` alinhados horizontalmente com o título; toast `#aviso`
  centralizado na horizontal acima das abas; texto `"Pronto para começar."` sem fonte
  monoespaçada; texto `"sem meta"` removido dos hábitos sem meta; número + `"km"` no
  monitor cabem em 360px sem corte; botão pós-treino `"Iniciar nova corrida"`;
  perguntas Sim/Não mantêm os dois botões visíveis após resposta (escolhido destacado,
  outro esmaecido/desabilitado).
- **Novo logo:** `/logo.png` convertido em `favicon.png` (64×64), `icone_192.png`
  (192×192) e `icone_512.png` (512×512). `manifest.webmanifest` atualizado com cores
  `#E4E9EE` / `#8A5A33`.
- **Correção crítica do treino interrompido/retomado:**
  - `pwa/monitor.js`: `gpx()` agora divide `<trkseg>` sempre que há `p[3]` (ponto de
    retomada), preservando pausas para o Strava; `_receber()` garante timestamps
    monotônicos (evita rejeição por ordem cronológica após cache/ajuste de relógio no
    Android); `iniciar()` copia pontos e preserva distância acumulada exata;
    `finalizar()` garante `ended_at >= último ponto`.
  - `pwa/app.js`: checkpoint agora salva `distanceM` exato além de `distanceKm`,
    adiciona listener `pagehide`, e `iniciarMonitor()` impede sobrescrever um treino
    interrompido pendente enquanto o diálogo de recuperação aguarda decisão.
- **3 hábitos fixos (não podem ser desativados nem excluídos):** Água (`water`),
  Corrida/Caminhada (`run_min`) e **Controle de peso** (`kind = 'medida'` /
  `alias = 'peso'`). Protegido no backend (`src/api.ts` + `src/habitos.ts` retornando
  HTTP 409) e na UI (`pwa/app.js` + `pwa/index.html`).
- **`sw.js` em `habitos-v31`** (casca atualizada sem arquivos removidos).
- **Deploy Cloudflare:** não executado neste ambiente (sem credenciais `wrangler`);
  rodar `npx wrangler deploy` no repositório local quando pronto.

## Atualização 10/12/2026 — Moderno com a paleta do Pixel + emoji escolhível

- Paleta do Moderno substituída: **claro = exatamente as cores do Pixel**
  (`theme.css`), **escuro = espelho por papel** da mesma paleta quente
  (superfícies em marrom, textos em bege, destaque em amarelo queimado/oliva).
  Sem cinza-azulado. Tokens `--m-*` em `moderno-tokens.css`; nenhuma cor fixa
  antiga sobrou em `pwa/` ou `docs/`.
- Ajustes mínimos de AA: texto secundário claro, tons de sucesso/alerta/erro/foco
  escurecidos no claro; texto do selo/aba ativa em creme no escuro.
- Perguntas Sim/Não: o 💊 predefinido saiu. Campo de emoji no formulário de
  criar/editar, persistido em `habit.emoji`; editar só o emoji mantém o ID,
  editar o texto cria novo hábito herdando o emoji. Fallback ❓/🎯.
- `sw.js` em **`habitos-v29`**. Não publicado.

## Atualização 09/12/2026 — acompanhamento de peso

- Migração **`0009_peso.sql`**: `habit.kind` (`acumulo` padrão / `medida`) e
  `habit.weigh_weekday`. Nenhum hábito de peso é semeado.
- Módulo opcional em **Ajustes → Peso**: ativa, dia sugerido, lembrete semanal,
  horário e peso-alvo. Endpoints `GET /api/peso` e `PUT /api/peso/config`.
- Cartão ⚖️ em Hoje, visão de peso no Progresso (média semanal, gráfico SVG com
  períodos 8 semanas/6 meses/1 ano/Tudo, tabela semanal) e `pwa/peso.css`.
- Peso é `medida`: a última leitura do dia vale e **nunca** é somado em
  `progresso`, `stats`, `/semana` ou resumo.
- `sw.js` em **`habitos-v26`**. Não publicado.

## Atualização 09/12/2026 — Pixel/Moderno + ajuste fino

- Skins renomeadas: **Pixel** (antes Clássica) e **Moderno** (antes Diário).
  `data-skin="pixel|moderno"` e `data-modo="claro|escuro"`; preferências em
  `habitos.skin` e `habitos.modo`. Valores antigos (`classica`, `diario`,
  `habitos.tema`, `?tema=`) continuam aceitos e são migrados na abertura.
- Tokens `--d-*` → `--m-*`; arquivos `diario*.css` → `moderno*.css`; classe
  `so-diario` → `so-moderno`.
- Ajuste fino: caixas informativas com fundo/texto/borda definidos em par;
  paleta clara nova (`--m-fundo #D9E0E7`, `--m-card #F4F6F8`, borda
  `--m-borda #C3CCD6`) e borda de 1 px em todos os cards (sombra só no claro).
- `sw.js` em **`habitos-v25`**.
- Não publicado (`wrangler deploy` fica com o usuário).

## Atualização 09/12/2026 — skin "Diário" (escuro + claro)

- Segunda aparência completa convivendo com a Clássica: `data-skin="classica|diario"`
  e `data-tema="claro|escuro"` no `<html>`, decididos por `pwa/skin-boot.js`
  antes da primeira pintura (`habitos.skin` / `habitos.tema`; `?skin=` e `?tema=`
  como caminho de fuga).
- Novos arquivos: `pwa/styles/skins/{base,diario-tokens,diario}.css`,
  `pwa/skin-boot.js`, `pwa/aparencia-ui.js`, `docs/SKINS.md` e
  `tools/contraste_skins.py`; fontes Inter/Geist Mono self-hosted em
  `pwa/assets/fontes/` (OFL).
- Seção **Aparência** em Ajustes (visível nas duas skins). A Clássica segue
  idêntica: `theme.css`/`app.css`/`monitor.js` não foram tocados.
- `sw.js` em **`habitos-v24`** com os novos arquivos na casca.
- Não publicado ainda (`wrangler deploy` fica com o usuário, conforme o pedido).

## Atualização 08/12/2026 — monitor GPS, histórico independente, skins, simulação

- **Monitor de corrida/caminhada** (PWA): card na aba **Hoje** logo abaixo dos
  cartões de check, título “Monitorar corrida/caminhada!”, botão **Iniciar** /
  **Finalizar**. `watchPosition` com `enableHighAccuracy: true` (sem pausar),
  status “Buscando GPS...” → “Monitorando”, filtros (accuracy > 30 m e
  deslocamento < 3 m), timer ao vivo (tempo/distância/ritmo), **Wake Lock**
  (re-adquire em `visibilitychange`).
- Lógica isolada em `pwa/monitor.js` (`window.MonitorTreino`: `Rastreador`,
  distância haversine, ritmo, formatadores, `svgTrajeto`, `gpx`) — pronta para o
  futuro Foreground Service no APK.
- Ao **Finalizar**: POST `/api/treinos` com `started_at`, `ended_at` e
  `coords: [[lat, lng, epoch], ...]`. Worker recalcula duração/distância/ritmo;
  tabela nova `treino` (migração `0006`) com `local_date`, `duration_sec`,
  `distance_m`, `avg_pace_sec_per_km`, `coords` (JSON) e índice por dia.
- **Aba Progresso**: seletor ganhou a opção **🏃 Monitoramento de Corrida/Caminhada**
  (`TREINO_STATS_ID`). Heatmap de treinos por dia (níveis 0/2/4). Ao clicar no dia,
  cartão de resumo: título, `<svg>` do trajeto normalizado (sem mapa externo, cor
  do tema, linha sólida) + placa com Tempo/Distância/Ritmo, botão **Exportar GPX**
  (GPX 1.1 + `trkpt`/`time`, compatível Strava).
- **Skin (print personalizável)**: abaixo do cartão, seletor com 4 toggles
  (Etezinho, Fera, Robô, Pé Grande) → `estado.skinTreino` + persistência em
  `localStorage` (`habitos_skin_treino`). Visual padrão = cartão limpo (título +
  SVG + 3 números). Com skin = bichinho + plaquinha (`.treino-placa`) com tempo,
  distância e ritmo; SVG continua acima.
- **Histórico independente por pergunta**: `PATCH /api/habitos/:id` com texto novo
  numa pergunta `check` chama `habitos.substituirPergunta` → cria ID novo
  (desativando a antiga, que mantém lembretes e eventos), devolve
  `substituido: true`. `/api/stats` passou a listar perguntas inativas com
  `inativo: true` (histórico preservado acessível).
- **Visual “Sim”**: card verde limpo `✅ Confirmado` (sem “? Registrado hoje”);
  separadores `·`; textos corrigidos.
- **Botão “Simular Treino”** (só local): abaixo do card de GPS na aba Hoje, roda
  apenas em `localhost`/`127.0.0.1` e salva rota de exemplo (ida e volta no mesmo
  quarteirão, ~1,2 km / 8 min) via `POST /api/treinos`.

### Ajustes desta rodada (08/12/2026 à noite)

- **Layout mensal do calendário**: `.heatmap-grade.mensal` agora usa
  `grid-template-columns: repeat(7, 1fr)` + `width: 100%` (preenche o card),
  células 38px com `border-radius`, número do dia via `::before` com
  `content: attr(data-dia)`; colocação explícita `grid-row`/`grid-column` por
  slot (evita desalinho com fluxo row).
- **Correção “treinos sumiram”**: `renderHeatmapTreino` passou a usar strings de
  data consistentes (mês: `datasDoMes` → strings; ano: Set de strings) e a célula
  lê `porDia.get(dia)` / `fmtDataCurta(dia)` — antes `dia.data` era `undefined`
  e o dia com treino não era encontrado.
- **Correção visão anual (`undefined/undefined`)**: topo usava
  `dias[dias.length - 1].data` num array de strings → `fmtDataCurta(undefined)`.
  Agora usa strings diretas. Visão anual = stats.dias ∪ treinos (Set).
- **GPX**: `<time>` agora `toISOString().replace(/\.\d{3}Z$/, "Z")` (ISO 8601 sem
  ms, válido para Strava). Botão renomeado **“Exportar Rota / Strava (GPX)”**.
- **CSV**: botão renomeado **“Exportar Histórico (CSV)”** + novo botão
  **“Importar Histórico (CSV)”** (handler avisa que ainda não há endpoint).
- **Fundo de neve** desativado; temas só alteram `body`; lembretes com seletor de
  hábito ativo; título “Adicionar hábitos”; grade mensal sem scroll horizontal.

### Ajustes desta rodada (08/12/2026 à noite)

- **Unificação GPS ↔ Corrida**: `POST /api/treinos` grava, no mesmo batch
  transacional do treino, uma sessão de Corrida (`ses_gps_<treino>`): evento no
  pai `run_min` (minutos reais) e no filho `run_km` (km do GPS). A meta semanal
  de sessões conta o treino uma única vez; o histórico antigo não é tocado.
- **Aba Hoje**: cartão da Corrida mostra `✅ GPS: X km` com campo para corrigir
  a distância (`PATCH /api/events/:id { value }`); sem GPS, mantém o botão de
  sessão (50 min · 5 km) e ganhou caixa para digitar outra distância em km.
- **Calendário de treinos**: visão mensal em `repeat(7, 1fr)` (100% do card,
  células de 38px com o número do dia); correção do `undefined/undefined` na
  visão anual (arrays de strings); sem scroll horizontal.
- **Skin do print**: margem de 24px entre o SVG do trajeto e o mascote/placa.
- **Registros de hoje**: accordion recolhido por padrão (`▸`/`▾`).
- **Temas**: só o `body` muda (gradiente por tema); o `theme.css` não redefine
  mais a paleta de superfície e nenhum card/botão/texto é sobrescrito.
- **Limpeza**: botão "Simular Treino" removido; `sw.js` em `habitos-v18`.
- **Deploy**: versão `b5c3040b-b8e9-4873-bbde-22ceccb6d7f2` publicada em
  https://habitos.francoestaile.workers.dev (migração `0006` aplicada no D1
  remoto).

### Unificação definitiva Corrida ↔ GPS (deploy `91e221a3`)

- **Hábitos fixos**: `water` e `run_min` não podem ser desativados nem
  excluídos (`409` no backend); a aba Ajustes mostra o selo **fixo** no lugar
  dos botões. Alias único continua impedindo duplicata.
- **Monitoramento não é mais filtro**: removido o `__treinos__` do seletor de
  Progresso. Ao escolher **Corrida**, o mesmo calendário mostra registros
  antigos (5 km), manuais personalizados e treinos de GPS (os dias de treino
  ganham `data-treino`). Clicar num dia de GPS abre o Cartão de Resumo com SVG,
  skins/placa, **Exportar Rota / Strava (GPX)** e os registros do dia.
- **Aba Hoje (Corrida)**: botão **5 km** + campo de km personalizado; se já
  houve GPS no dia, mostra `✅ GPS: X km` com edição (`PATCH value`) e esconde o
  manual para não duplicar.
- **GPS grava 1 evento de km** (no hábito de unidade km) com
  `session_id = ses_gps_<treino>`; a meta semanal de sessões conta uma vez.
- **Calendário de quadradinhos** (todos os hábitos e treinos): visão mensal com
  grade de 7 colunas a 100% da largura e visão anual em 12 mini-meses, ambas
  **sem rolagem lateral**; navegação `<` `>` e botão mês/ano.
- `sw.js` em **`habitos-v19`**.

### Auto-save e recuperação do treino (09/12/2026)

- **Checkpoint contínuo** em `localStorage` (`treino_em_andamento`): a cada
  ponto de GPS aceito, a cada 10 s e ao esconder a aba, grava
  `habitId`, `startTime`, `lastUpdateTime`, `distanceKm`, `points` e
  `startPoint`. Só é apagado em Finalizar/Salvar com sucesso ou Descartar.
- **Recuperação na abertura**: compara a posição atual (timeout de 5 s) com
  `startPoint` por Haversine (raio 150 m) e abre um diálogo com
  Salvar agora / Continuar / Descartar (ou Continuar / Finalizar até aqui,
  quando longe). Sem GPS, mostra as opções em modo neutro.
- **Retomar** reaproveita `Rastreador.iniciar({ pontos, distanciaM, inicioMs })`:
  soma pontos/distância e recalcula o tempo decorrido; o salvamento usa o
  mesmo `POST /api/treinos` (alimenta Corrida, SVG e GPX).
- `sw.js` em **`habitos-v20`**.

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

## Atualização 02/12/2026 — /stats, heatmap, CSV, gestão no PWA e nota

- `/stats` e `/stats 30` no Telegram; `/api/stats?days=365` retorna série diária
  + totais por hábito (dias/semanas na meta, sequência, recorde). Sem tabela nova.
- Aba **Progresso** no PWA: seletor de hábito, cartões de resumo, heatmap de 365
  dias, detalhe ao tocar no dia. Botão **Exportar CSV** baixa
  `/api/export.csv?days=365` (BOM UTF-8).
- Aba **Ajustes** no PWA: criar/desativar hábito e editar lembretes (faixa ou
  horário único, ligar/desligar), usando as mesmas regras de `habitos.ts` e
  `lembretes.ts`.
- Nota/título opcional no registro: setinha “▸ nota” no cartão do PWA; Telegram
  aceita `/ler 20 Nome do Livro` (texto no fim vira nota). CSV ganhou coluna
  `nota`. `event.note` já existia no schema 0001 — **sem migração**.
- Unidades sugeridas no PWA/bot: `min, km, páginas, ml, vezes, repetições, séries`.
- Suítes novas/atualizadas: `teste_stats_local.py`, `teste_pwa_local.py` (nota,
  hábitos, lembretes, stats, export). Todas as suítes verdes antes do deploy.
- Contagens antes/depois do deploy: `event 53`, `checkin 13`, `reminder_log 6`,
  `reminder 13`, `habit 7`, `checkin_message 11`, `pending_input 0` (iguais).
- Deploy `b5738b67`; sem migração.

## Atualização 02/12/2026 — ajustes de meta semanal, edição e exclusão

- Hábitos (exceto água diária e pares por sessão/lembrete, como pedal) passam a
  suportar meta semanal por vezes (`target_mode=days`): cada dia com registro
  conta 1 vez na semana, sem mínimo de valor.
- Aba **Ajustes**: formulário cria/edita hábito (nome, unidade, valor padrão,
  tipo de meta: vezes por semana / por dia / por semana soma / sessões por
  semana / sem meta, emoji). Exclusão definitiva só se não houver eventos nem
  check-ins históricos; com histórico, API retorna 409 e a tela orienta desativar.
- API: `PATCH /api/habitos/:id` aceita campos de edição; `DELETE /api/habitos/:id`
  aplica a trava de histórico. Sem migração.
- Contagens antes/depois do deploy: `event 53`, `checkin 13`, `reminder_log 6`,
  `reminder 13`, `habit 9`, `checkin_message 11`, `pending_input 0` (iguais).
- Deploy `298d5820`; sem migração.

## Atualização 03/12/2026 — visual pixel art (Stardew)

- Visual “pixel aconchegante”: paleta pergaminho/madeira do `theme.css`,
  bordas/sombras em bloco, abas/títulos/selos com `Pixelify Sans`; corpo e
  números em fonte do sistema para legibilidade no Android.
- Hábitos mantêm **emojis padrão** (sem substituir por sprites de hábito).
- Mascotes só no login e em estados vazios. Ao registrar, toast pixel (~2,5s)
  com personagem aleatório e valor registrado (ex.: `+250 ml`, meta batida).
- Sem migração. Contagens antes/depois: `event 54`, `checkin 14`,
  `reminder_log 7`, `reminder 13`, `habit 9`, `checkin_message 12`,
  `pending_input 0` (iguais). Deploy `e44c28d2`.

## Atualização 03/12/2026 — fundo pixel snow

- Fundo animado WebGL2 (pixel snow) no app inteiro, discreto e leve: `variant=square`,
  cor creme quente `#FFF6DF`, opacity baixa, density baixa, DPR cap 1.5, sem
  interação de mouse, pausa em aba oculta e desliga em `prefers-reduced-motion`.
- Mantém paleta original pergaminho/madeira; body com base `--cor-pergaminho`,
  login sem fundo opaco para o efeito aparecer; cards/conteúdo permanecem legíveis.
- Arquivos: `pwa/pixel-snow.js`, `pwa/pixel-snow.css`, wiring em `index.html`,
  init em `app.js`, cache `habitos-v6` no `sw.js`.
- Sem migração. Contagens produção antes/depois: `event 55`, `checkin 15`,
  `reminder_log 8`, `reminder 13`, `habit 8`, `checkin_message 13`,
  `pending_input 0` (iguais). Deploy `d94cfba6`.

## Atualização 03/12/2026 — Silkscreen, números legíveis, data

- Título `Hoje` usa **Silkscreen** 26px, 400, sem suavização, self-hosted em
  `pwa/assets/fonts/` (woff2 400/700) com licença OFL em
  `pwa/assets/fonts/OFL-silkscreen.txt`; Google Fonts removido (offline).
- Regra de fonte: pixel só em títulos, nomes de hábitos, abas e decoração.
  Botões/textos com número usam fonte do sistema com tabular-nums (`.botao`,
  `.botao-fantasma`, `.selo`, `.stat-valor`, `.aviso`, `.semana-topo`, `.legenda`).
- Data do topo corrigida para minúscula pt-BR (`quarta-feira, 02/12`), sem
  `text-transform: capitalize`.
- Deploys: `49dce259` (v7, contraste snow/topo) e `59ea9cbd` (v8, esta mudança).
  Sem migração. Contagens produção antes/depois v8: `event 55, checkin 20,
  reminder_log 13, reminder 13, habit 8, checkin_message 18, pending_input 0`.

## Atualização 03/12/2026 — hábito por série (log_mode)

- Migração `0005_log_mode.sql`: `log_mode` (`value|set`) e `rep_presets` JSON em `habit`.
  Bookmark antes da migração remota: `0000007c-00000000-00005136-70d796f37b1335139fae268fb26490ca`.
- Modo por série: cada toque = 1 evento/série com `value=repetições`; agrupamento de exibição
  (`3 × 20 + 1 × 15 · 4 séries`); meta `days/week` conta dia com >=1 série.
- Halteres corrigido: `set`, `repetições`, default 20, presets `[10,12,15,20]`, meta 3 dias/semana.
- PWA: botões de repetição configuráveis, último usado destacado, input outro; Ajustes/criação
  com modo e presets. Telegram: `/halteres 20`, `/halteres` mostra botões, `/desfazer` apaga última série.
- Deploy v9 inicial `9266e76f` teve **JS quebrado** em `pwa/app.js` (chave `}` extra em `cartao()`,
  `SyntaxError: Illegal return statement`) — tela em branco. Rollback para v8 `59ea9cbd` feito.
  Fix publicado em `0baf9ee7` (v9 corrigido). Contagens antes/depois do fix: ver registro do deploy.
- **Aprendizado:** antes de publicar, rodar `node --check` em todos os `pwa/*.js` e smoke render
  (carregar `app.js` em Node com DOM mockado e renderizar card valor + por série).

## Atualização 03/12/2026 — paletas + sólidos (v10)

- Seletor de paleta discreto no topo (Original/Sky/Blush), persistido em `localStorage` (`habitos_tema`); pixel snow acompanha tema.
- Sky/Blush: degradê da paleta só no papel de parede; cartões/blocos/botões 100% sólidos, sem `rgba`/`opacity`/`backdrop-filter` por cima. Botões primários sólidos: Sky `#2A5CE6` + texto `#FFFFFF`, Blush `#4250D8` + texto `#FFFFFF`.
- Hábito 100%: sem borda/seleção verde no card; só barra verde + marca discreta (estrela) no canto interno.
- Datalist de unidade inclui `unidade`.
- Deploy `0656c4c4` (habitos-v10). Contagens produção antes/depois: `event 75, checkin 31, reminder_log 25, reminder 13, habit 9, checkin_message 29, pending_input 0` (iguais).

---

## 1. Estado agora

| Item | Valor |
|---|---|
| Pasta | `C:\Users\Robert Francoestaile\Documents\habitos-cloud` |
| URL | <https://habitos.francoestaile.workers.dev> |
| Worker | código novo publicado (set mode, Silkscreen, pixel snow, stats/CSV) |
| Cron | **ligado**: `*/10 * * * *` UTC = lembretes 09:00–20:50 + resumo de domingo |
| D1 | banco `habitos`, id `2c03bc48-d609-498b-b488-2cb1f6cfb28e` |
| Migrações | `0001`–`0005` aplicadas no local e no remoto |
| Deploy | `e44c28d2-7d94-49fe-b192-808185e4dd39` |
| Git | branch `main`, alterações desta fase prontas para commit |

Produção depois do deploy:

```
event = 54   checkin = 14   reminder = 13
reminder_log = 7   checkin_message = 12   habit = 9   pending_input = 0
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
| `/stats` | últimos 7 dias por hábito; `/stats 30` muda o período |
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
- **Hoje**: cartões com meta, barra e botões. Setinha “▸ nota” expande um campo
  opcional (título/nota) enviado com o registro. Hábito de par mostra “Sessão”.
- **Semana**: mesmo texto do `/semana`, com o horário do envio automático.
- **Progresso**: stats por hábito, heatmap de 365 dias, detalhe por dia e botão
  **Exportar CSV** (`/api/export.csv?days=365`, coluna `nota`).
- **Ajustes**: criar/desativar hábito e editar lembretes (faixa ou horário único,
  ligar/desligar), com as mesmas regras do bot.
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
python tools/teste_stats_local.py       # /api/stats, heatmap, /api/export.csv
python tools/teste_pwa_local.py         # login/cookie, hoje, hábitos, lembretes, stats, nota, assets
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
- Bloco C: login por cookie, tela Hoje/Semana/Progresso/Ajustes, manifest e
  service worker.
- `/stats`, heatmap de 365 dias, export CSV com `nota`, gestão de hábitos/
  lembretes no PWA e campo opcional de nota no registro (Telegram + PWA).

### Próximos

1. Fila offline no PWA: guardar POST em IndexedDB e reenviar com a mesma
   `idempotency_key` (UUID do cliente).
2. Ajuste de valores na tela (hoje só defaults); editar registro em vez de
   apagar e recriar.
3. Export semanal para CSV/Sheets sob demanda (resumo automático ou link).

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

**Fila offline do PWA** (primeiro item depois de stats/gestão).

- Guardar POSTs (`/api/events`, `/api/sessoes/...`) em IndexedDB quando offline.
- Reenviar ao voltar com a mesma `idempotency_key` (UUID gerado no cliente).
- UI: indicador “pendente de envio” e botão de tentar novamente.
- Sem migração: o servidor já é idempotente por `idempotency_key`.
- Critérios: registrar offline, fechar o PWA, reabrir online e ver o evento no
  servidor sem duplicar; suíte cobre retry e idempotência.

### Ideias na fila

- Editar valor/nota de um registro na tela.
- Exportar CSV/Sheets sob demanda ou semanal automático.

---

## 10. Pendências externas

- Revogar/apagar `credentials.json` e `token.json` do Google Fit antigo em
  `Documents\lembretes_diarios`.
- Decidir o dia do desligamento definitivo do `.pyw`.
- Kindle: a leitura passa a ser registrada "ao terminar o livro" quando a compra
  sair; até lá, `/ler N` cobre.
- Bookmark do Time Travel expira em ~7 dias (08/12/2026).
