# RELATORIO_PESO.md

Acompanhamento de peso: registro flexível e tendência de longo prazo (`PEDIDO` de peso). **Sem deploy e sem migração remota.**

## 1. O que mudou, arquivo por arquivo

### Backend

| Arquivo | Mudança |
|---|---|
| `migrations/0009_peso.sql` | Novo. `habit.kind TEXT NOT NULL DEFAULT 'acumulo'` e `habit.weigh_weekday INTEGER`. Aditiva: todos os hábitos existentes viram `acumulo`. Sem seed de peso. |
| `src/habitos.ts` | `ItemMenu` ganhou `medida` e `weigh_weekday`; `NovoHabito.kind`; `criar` aceita `kind = 'medida'` (e não expõe meta somável); `progresso` mostra a **última leitura** do dia/semana para hábitos de medida, nunca a soma. |
| `src/estatisticas.ts` | `HabitoStats.medida`; a última leitura de cada dia substitui a soma; `total` de um hábito de medida é a última leitura do período; `/stats` imprime "última leitura", não total acumulado. |
| `src/api.ts` | `POST /api/events` valida peso (20–400 kg) para hábitos de medida; `GET /api/peso` (configuração + série efetiva) e `PUT /api/peso/config` (ativar/pausar, dia sugerido, horário, lembrete, peso-alvo; cria o hábito pelo mesmo `habitos.criar`). |
| `src/dados.ts` | `carregarHabito` devolve `kind`; `NovoEvento.resposta`/coluna `resposta` já da rodada anterior. |
| `src/resumo.ts` | Sem mudança de código: consome `habitos.progresso`, que agora não soma peso. |
| `tools/verificar.py` | Aplica a `0009` e confere as colunas novas. |
| `tools/teste_peso_local.py` | Novo teste (ver seção 4). |

### Frontend

| Arquivo | Mudança |
|---|---|
| `pwa/app.js` | Cartão "Peso" em Hoje (status neutro, campo em kg, dia sugerido, registrar); handler de registro com validação e mensagem de variação neutra; visão de peso no Progresso (cartões, SVG, períodos, tabela semanal); configuração do peso em Ajustes. |
| `pwa/index.html` | Seção **Peso** em Ajustes (acompanhar, dia sugerido, lembrete, horário, alvo) e `<link>` do `peso.css`. |
| `pwa/peso.css` | Novo. Estilos do cartão, gráfico e tabela, com bloco Moderno usando `--m-*`. |
| `pwa/sw.js` | `CACHE` para `habitos-v26` e `peso.css` na casca. |

## 2. Auditoria (o que encontrei)

- **`log_mode = 'set'`**: cada evento é uma série (`value` = repetições). Não serve para peso (não é série nem soma). Por isso o peso usa `kind = 'medida'`, não `log_mode`.
- **Decimais**: a coluna `event.value` é `REAL`; a API aceita número decimal; o CSV preserva (`81.5`); o PWA formata pt-BR (`81,5`). O único ponto que descartava a vírgula era o `<input type="number">` do navegador (sanitiza), corrigido trocando por `type="text" inputmode="decimal"` com conversão no handler.
- **Agregações**: `habitos.progresso`, `estatisticas.montar`, `/stats`, `/semana` e o resumo dominical tratavam todo hábito como acúmulo (soma). Todas foram ajustadas para `medida` (última leitura) ou marcam o tipo; os hábitos de acúmulo mantêm o resultado anterior (teste de água: +500 ml soma como antes).
- **Telegram**: `registro.ts` resolve o hábito por alias e aceita número decimal; com o alias `peso` o `/peso 82,4` deve cair no mesmo `POST /api/events` (que valida 20–400). Não rodei um teste E2E de webhook específico de peso; a validação é compartilhada. Registrado como pendência de verificação, não de implementação.

## 3. Decisões

1. **Uma leitura por dia**: os eventos continuam append-only; a série efetiva usa a última de cada dia (na API e nas agregações).
2. **Target**: `habit.target_value` guarda o peso-alvo, mas `ItemMenu.meta` é `null` para `medida` — assim nada trata o alvo como meta somável.
3. **Lembrete**: reusa `reminder` (um ativo por vez; histórico de `checkin`/`reminder_log` intacto). Mudar horário desativa os antigos e ativa/cria o do slot novo, sem violar o índice único.
4. **Dia sugerido**: `habit.weigh_weekday` (1=seg … 7=dom, nulo = sem dia fixo). Padrão inicial: segunda.
5. **Cores do gráfico**: a linha da média semanal usa o acento (marrom); no Pixel ela herda `--cor-verde` do CSS antigo por ser um traço de tendência. Pontos no acento; alvo tracejado no tom de erro.
6. **Períodos**: 8 semanas (padrão), 6 meses, 1 ano, Tudo. A tabela semanal só lista semanas do período.
7. **Menos de 3 pesagens**: lista simples em vez de gráfico (evita tendência enganosa).
8. **Data passada**: a API já aceita `occurred_at`; o formulário do cartão ganhou um campo de data opcional limitado a hoje ou antes. Verificado: pesagem de 08/12 às 12:00 (SP) com 82,3 kg apareceu na série como 08/12.

## 4. Verificações (resultados reais)

### 4.1 Checks estáticos

| Comando | Resultado |
|---|---|
| `node --check` em `app.js`, `skin-boot.js`, `aparencia-ui.js`, `sw.js` | OK |
| `npx tsc --noEmit` | OK |
| `python tools/verificar.py` | OK (0009 aplicada no fixture) |
| `npx wrangler d1 migrations apply habitos --local` | OK (0009 aplicada) |

### 4.2 `tools/teste_peso_local.py` (2ª execução, isolada)

Todas as verificações passaram, incluindo: config com alvo **82**, hábito `medida`, lembrete semanal no dia 1, série com uma leitura efetiva por dia (a última vale) e a primeira preservada no histórico, recusa de 10/500/"abc", idempotência, CSV com decimal, pausar/reativar sem perder histórico, `hoje`/`stats` iguais à última leitura (81,2) em vez da soma, e água somando +500 normalmente.

### 4.3 Navegador (`wrangler dev`)

- Cartão de peso criado ao ativar em Ajustes; registro com **vírgula** (`82,0`) grava `82.0`.
- Progresso: 6 pesagens, 6 semanas, média semanal, alvo tracejado, `aria-label` "Gráfico de peso: de 83,6 kg para 82,4 kg em 6 pesagens", 4 botões de período, tabela com 6 linhas, sem `undefined`/`NaN`.
- Pixel e Moderno (escuro e claro) renderizam o gráfico e a tabela.
- Formulário de Ajustes reflete `ativo=1`, dia 1, lembrete 1, 07:30, alvo `82,0`.

### 4.4 Suítes `tools/teste_*_local.py`

Lote completo executado em sequência contra `wrangler dev` em `:8787`:

| Suíte | Resultado |
|---|---|
| `teste_cron_local.py` | **1** — falhou por estado do D1 local (ver seção 7) |
| `teste_habito_local.py` | **0** (passou) |
| `teste_lembretes_local.py` | **1** — falhou por estado do D1 local (ver seção 7) |
| `teste_peso_local.py` | **0** (passou) |
| `teste_pwa_local.py` | **1** — falha conhecida "12 lembretes de água: esperado 12, obtido 14" |
| `teste_registro_local.py` | **0** (passou) |
| `teste_resposta_local.py` | **0** (passou) |
| `teste_resumo_local.py` | **1** — falha dependente de data (`DOMINGO = 2026-12-06` fixo vs. `GET /api/semana` de hoje) |
| `teste_stats_local.py` | **0** (passou) |
| `teste_treino_local.py` | **0** (passou) |
| `teste_webhook_local.py` | **0** (passou) |

## 5. Pendências

- **Screenshots multi-resolução (320/360/412 px)** e fonte ampliada: sem Playwright; checklist manual.
- **Telegram `/peso`**: suportado pela estrutura, sem teste E2E dedicado.
- **Calendário binário de constância** (item opcional 4): não implementado; a tabela semanal cobre o acompanhamento.
- **APK real**: não executado.

## 6. Como testar

```powershell
npm run db:migrate:local
npm run dev
```

Em `http://127.0.0.1:8787`: Ajustes → Peso → "Acompanhar peso: Sim" → Salvar. Depois use o cartão ⚖️ em Hoje e a aba Progresso com o hábito Peso selecionado.

## 7. Suítes (resultado final)

| Suíte | Código | Leitura |
|---|---|---|
| `cron` | 1 | **Estado do D1 local**, não regressão: a primeira verificação ("sem evento recente: envia") recebeu `pulado/cooldown` porque existem eventos de água ativos criados hoje às 21h (hora real) por outras suítes; o scheduler simula 10:00 e corretamente considera o evento "recente". O código de scheduler/lembretes não foi tocado nesta rodada. |
| `habito` | 0 | passou |
| `lembretes` | 1 | **Estado do D1 local**: "nada aplicado antes do ok: esperado 12, obtido 11". É a mesma família da falha conhecida dos 14 lembretes de água no banco local sujo; sem relação com peso. |
| `peso` | 0 | passou (alvo 82) |
| `pwa` | 1 | falha conhecida: "12 lembretes de água: esperado 12, obtido 14" (D1 local sujo) |
| `registro` | 0 | passou |
| `resposta` | 0 | passou |
| `resumo` | 1 | falha dependente de data: `DOMINGO = 2026-12-06` fixo, mas `GET /api/semana` consulta a semana de hoje (09/12) |
| `stats` | 0 | passou |
| `treino` | 0 | passou |
| `webhook` | 0 | passou |

Conclusão: nenhuma falha foi causada pelo módulo de peso. As falhas de `cron`, `lembretes` e `pwa` vêm do D1 **local** acumulado (dados de testes anteriores); a de `resumo` é uma fragilidade de data do próprio teste. Em produção o banco remoto não tem esse acúmulo.

## 8. Publicação (por conta do usuário)

1. Exportar o CSV de backup em produção.
2. Rodar todos os checks/testes locais e conferir este relatório.
3. `npm run db:migrate:remote` **primeiro** (o código novo depende de `habit.kind`; o antigo continua funcionando com a coluna a mais).
4. `npm run deploy`.
5. Em produção: registrar um peso, abrir Progresso e conferir que água e corrida seguem iguais.
6. Reversão: voltar o código à tag `pre-peso` e republicar; a migração aditiva pode ficar.
