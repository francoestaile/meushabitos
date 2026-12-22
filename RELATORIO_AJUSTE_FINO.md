# RELATORIO_AJUSTE_FINO.md

Ajuste fino do tema Moderno, conforme `AJUSTE_FINO_SKIN_MODERNO.md`. **Sem deploy.**

## 1. Renomeação (Pixel / Moderno)

| Antes | Depois |
|---|---|
| `data-skin="classica" \| "diario"` | `data-skin="pixel" \| "moderno"` |
| `data-tema` | `data-modo` |
| `habitos.tema` | `habitos.modo` (migrada e removida) |
| `?skin=classica \| diario`, `?tema=` | `?skin=pixel \| moderno`, `?modo=` (apelidos antigos aceitos) |
| `SKIN_PADRAO = "classica"` | `SKIN_PADRAO = "pixel"` |
| `diario*.css`, `--d-*`, `so-diario` | `moderno*.css`, `--m-*`, `so-moderno` |

- Compatibilidade e migração ficam em `pwa/skin-boot.js`: `classica`→`pixel`, `diario`→`moderno`, `?tema=`→`?modo=`, e valores antigos do storage são regravados nos novos.
- A interface passou a chamar a escolha de **Tema** (Pixel/Moderno) e a de claro/escuro de **Modo** (Automático/Claro/Escuro). Não existe controle visível chamado "Tema" na skin Pixel (o antigo é só um botão de paleta), então não foi preciso usar "Estilo".
- **Grep final** (`pwa/`, `docs/`): só restam ocorrências na tabela de apelidos do `skin-boot.js`. `RETOMADA.md` mantém a nota histórica.

## 2. Correção A — caixas informativas

- Tokens novos `--m-caixa-{info,alerta,erro,sucesso}` + borda, definidos em `moderno-tokens.css`.
- Pares explícitos em `moderno.css` para: explicações dos `?` (`#explicacao-*`, `#dica-progresso`, `#aviso-modo-pixel`), `#aviso` (variantes ok/erro), `#login-erro`, chips `confirmado`/`confirmado.nao`, selos, botões de hora, campos desabilitados e placeholders.
- O texto do corpo é sempre `--m-texto`/`--m-texto-2`; alerta/erro/sucesso aparecem só no emoji, borda e título.

## 3. Correção B — separação dos cards

- Paleta clara nova aplicada: `--m-fundo #D9E0E7`, `--m-card #F4F6F8`, `--m-card-2 #E8EDF1`, `--m-trilho #CDD5DD`, `--m-borda #C3CCD6`, `--m-texto-2 #4D5C6B`, `--m-sombra-card`.
- Todos os cards (hábitos, Ajustes, Progresso, Semana, monitor, diálogo, login) têm **borda de 1 px** `--m-borda` e raio 16 (ou 12 nos internos); **sombra só no modo claro**.
- Gap entre cards: 12 px. Barra de abas: `--m-card` com linha superior.
- Medido no navegador: card `#F4F6F8`, borda `#C3CCD6` 1 px, raio 16, sombra `0 1px 2px rgba(26,36,48,.1)`, fundo `#D9E0E7`, gap 12 px.

## 4. Contraste (WCAG)

Script novo `tools/contraste_moderno.py` (nenhum script existente alterado), resultado real: **34 pares, todos aprovados** (17 por modo). Mínimos: card/texto 14,48 no claro e 12,51 no escuro; caixa info/título 4,74 (claro) e 5,29 (escuro); aba ativa 4,71/4,76; razão de luminância fundo/card no claro **1,23** (mínimo 1,2).

Auditoria no navegador (percorre todo texto visível, compõe fundos dos ancestrais e calcula WCAG) nas 4 abas, com explicações abertas, nos dois modos: **0 violações** (antes das correções havia títulos e dicas com texto claro sobre bege herdado da skin Pixel).

## 5. Checks

| Check | Resultado |
|---|---|
| `node --check` nos 6 `pwa/*.js` | OK |
| `npx tsc --noEmit` | OK |
| `python tools/verificar.py` | OK |
| `python tools/contraste_moderno.py` | OK (34/34) |

Suítes (lote completo, backend inalterado): `cron`, `habito`, `lembretes`, `registro`, `resposta`, `stats`, `treino`, `webhook` passaram; `pwa` só na falha conhecida "12 vs 14 lembretes"; `resumo` falha por data fixa (`DOMINGO = 2026-12-06`) enquanto `GET /api/semana` usa hoje (2026-12-09) — não é regressão.

## 6. Decisões e pendências

- **Seções recolhíveis em Ajustes:** não implementadas nesta rodada (estrutura atual preservada e estilizada).
- **Screenshots multi-resolução / 320 px / fonte ampliada / APK / offline com SW:** não executados (sem Playwright, SW só em https). Checklist manual recomendado.
- **Git:** tag/pendências não criadas por a árvore estar suja com alterações de sessões anteriores.
- Testar: `npm run dev` → `?skin=moderno` / `?skin=pixel`, `?modo=claro|escuro`; alternar em Ajustes → Aparência.
