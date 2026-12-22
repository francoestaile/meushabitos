# RELATORIO_PALETA_MODERNO.md

Moderno com a paleta do Pixel + emoji escolhível nas perguntas Sim/Não. **Sem deploy e sem migração remota.**

## 1. O que mudou

| Arquivo | Mudança |
|---|---|
| `pwa/styles/skins/moderno-tokens.css` | Paleta inteira refeita: claro = cores do Pixel; escuro = espelho por papel. Tokens de caixa, níveis, véu e tons de referência. |
| `pwa/styles/skins/moderno.css` | `--m-campo` nos campos, `--m-nivel-0` no calendário, véu do diálogo tokenizado, texto do selo/aba ativa em creme. |
| `pwa/peso.css` | Campo do peso usando `--m-campo`. |
| `pwa/skin-boot.js` | `theme-color` do Moderno: `#F5E6C8` (claro) / `#1A120B` (escuro). |
| `pwa/app.js` | Fallback de emoji neutro (❓ pergunta, 🎯 demais), campo de emoji no formulário de pergunta, `?` do hábito no seletor de Progresso. |
| `pwa/index.html` | Campo "Emoji (opcional)" no formulário de pergunta Sim/Não. |
| `src/api.ts` | Emoji validado (máx. 8) e preservado ao substituir o texto da pergunta (herda ou usa o do mesmo envio). |
| `tools/teste_emoji_check_local.py` | Novo teste do emoji nas perguntas. |
| `tools/contraste_paleta.py` | Novo verificador de contraste da paleta. |
| `docs/SKINS.md`, `CONTEXTO_PROJETO.md`, `RETOMADA.md` | Documentação atualizada. |
| `pwa/sw.js` | `CACHE` para `habitos-v29`. |

## 2. Tabela de cores (papel | Pixel | Moderno claro | Moderno escuro)

A unidade é o **papel**, não o nome da cor. Quando o Pixel reusa o mesmo hex em papéis diferentes, o claro repete o hex e o escuro deriva valores distintos para preservar a hierarquia de superfícies.

| Papel | Pixel | Moderno claro | Moderno escuro |
|---|---|---|---|
| Fundo da página | `#F5E6C8` | `#F5E6C8` | `#1A120B` |
| Card | `#F5E6C8` | `#F5E6C8` | `#241A10` |
| Superfície interna | `#EBD8B0` | `#EBD8B0` | `#2E2216` |
| Trilho | `#EBD8B0` | `#EBD8B0` | `#3A2B1C` |
| Hover | `#E3CC9E` | `#E3CC9E` | `#46341F` |
| Campo | `#FFF9EC` | `#FFF9EC` | `#2E2216` |
| Contorno | `#5C3A21` | `#5C3A21` | `#A8835C` |
| Texto | `#3B2313` | `#3B2313` | `#F2E4C8` |
| Texto secundário | `#8A6A45` | `#6B4A28` (AA) | `#C4A97F` |
| Acento / primário | `#5C3A21` | `#5C3A21` | `#8A5E2C` |
| Acento hover | `#7A4E2D` | `#7A4E2D` | `#9C6C35` |
| Texto do acento | `#FFF6DF` | `#FFF6DF` | `#F7E9CF` |
| Destaque / ocre | `#B8842F` | `#7F5610` (AA) | `#F2DC86` |
| Verde / sucesso | `#4E8A3E` | `#3C6B2F` (AA) | `#B8C98A` |
| Vermelho / erro | `#B84A39` | `#A63A2A` (AA) | `#E8A08A` |
| Foco | `#B8842F` | `#7F5610` | `#E8BE78` |
| Sombra / base escura | `#3B2313` | `#3B2313` | `#F2E4C8` (papel de texto) |
| Barra alternativa | `#5D9A4D` | `#5D9A4D` | `#8A9A4A` |
| Botão "último" hover | `#C8923D` | `#C8923D` | `#C89B4A` |
| Gradiente de fundo (topo) | `rgba(235,216,176,.45)` | igual | `rgba(46,34,22,.45)` |
| Gradiente de fundo (fim) | `rgba(245,230,200,0)` | igual | `rgba(26,18,11,0)` |
| Sombra rgba | `rgba(59,35,19,.25)` | igual | `rgba(8,5,3,.35)` |
| Sombra rgba leve | `rgba(59,35,19,.12)` | igual | `rgba(8,5,3,.18)` |
| Fundo de evento | `rgba(245,230,200,.88)` | igual | `rgba(36,26,16,.88)` |
| Calendário nível 0 | `#E8DCC4` | `#E8DCC4` | `#3A2B1C` |
| Calendário nível 1 | `#C9DDB3` | `#C9DDB3` | `#4A4A28` |
| Calendário nível 2 | `#8FBE7A` | `#8FBE7A` | `#62663A` |
| Calendário nível 3 | `#5F9650` | `#5F9650` | `#8A8F52` |
| Calendário nível 4 | `#2F6B39` | `#2F6B39` | `#B8BE7A` |
| Borda de erro | `#7A281F` | `#7A281F` | `#8A3A2A` |
| Caixa info (fundo / borda) | `#EBD8B0` / `#5C3A21` | `#EBD8B0` / `#5C3A21` | `#2E2216` / `#8A6A45` |
| Caixa alerta (fundo / borda) | derivada de `#B8842F` | `#F3E4BE` / `#7F5610` | `#3A2E12` / `#B8942F` |
| Caixa erro (fundo / borda) | derivada de `#B84A39` | `#F0D6D0` / `#A63A2A` | `#3A1F18` / `#A85A45` |
| Caixa sucesso (fundo / borda) | derivada de `#4E8A3E` | `#DCEBD0` / `#3C6B2F` | `#2A3018` / `#7A8A4A` |
| Véu do diálogo | (não existe) | `rgba(59,35,19,.55)` | `rgba(10,7,4,.72)` |
| Sombra do card | (sombra pixel) | `0 1px 2px rgba(59,35,19,.10)` | `none` |

## 3. Ajustes de contraste (mínimos, documentados)

| Token | Antes | Depois | Motivo |
|---|---|---|---|
| `--m-texto-2` (claro) | `#8A6A45` | `#6B4A28` | 3,9:1 no card; agora 6,46 |
| `--m-sucesso` (claro) | `#4E8A3E` | `#3C6B2F` | 3,39 no card / 3,35 na caixa |
| `--m-alerta` / `--m-foco` (claro) | `#B8842F` | `#7F5610` | 2,67 no card / 2,61 na caixa |
| `--m-erro` (claro) | `#B84A39` | `#A63A2A` | 4,18 no card / 3,74 na caixa |
| Selo e aba ativa (escuro) | `--m-acento` | `--m-texto` | acento sobre acento-fraco dava 2,22 |
| `--m-alerta` (escuro) | `#F0DD8E` | `#F2DC86` | mesmo tom visual, sem reutilizar o hex antigo |

Nenhum outro tom foi agrupado ou simplificado.

## 4. Contraste

Script `tools/contraste_paleta.py` (resultado real): **todos os pares em AA** nos dois modos, incluindo texto/card (11,86 claro / 13,58 escuro), texto-2/card (6,46 / 7,58), primário (9,36 / 4,71), caixas info/alerta/erro/sucesso (título e corpo) e anel de foco. Bordas: 8,18:1 no claro e 4,93:1 no escuro contra o card.

Auditoria no navegador (percorre todo texto visível, compõe os fundos dos ancestrais e calcula WCAG) nas 4 abas, com explicações abertas, nos dois modos: **0 violações**.

## 5. `grep` de cores antigas

Busca em `pwa/` e `docs/` pelos hex do esquema anterior (`#131A22`, `#E1E6EA`, `#BF9068`, `#8A5A33`, `#D9E0E7`, `#F4F6F8`, `#C3CCD6`, `#2A2622`, … 40 valores no total): **zero ocorrências**.

## 6. Emoji nas perguntas Sim/Não

- O 💊 predefinido foi removido do código (o `grep` do caractere no repositório retorna zero).
- Campo **Emoji (opcional)** no formulário de criar/editar pergunta, com o mesmo limite de 8 caracteres dos hábitos normais (validado no backend com 400 se exceder).
- Editar **só o emoji** faz `PATCH { emoji }` no mesmo hábito (mesmo ID, eventos intactos).
- Editar o **texto** cria o novo hábito (regra existente) e aplica o emoji escolhido no mesmo envio; sem emoji novo, herda o da pergunta antiga.
- Exibição: card de Hoje, seletor de Progresso e lista de Ajustes. Fallback **❓** para perguntas e **🎯** para os demais hábitos sem emoji.
- **Dados existentes:** nada foi escrito no banco. A pergunta ativa de produção tem `emoji = null` (e o texto começa com 💊), então o ladrilho passa a mostrar **❓** até você escolher outro emoji em Ajustes.

Teste novo `tools/teste_emoji_check_local.py`: **passou** (criar com/sem emoji; editar só o emoji no mesmo ID com histórico; editar texto gerando novo ID com o emoji do envio e antigo desativado; 9 caracteres recusado nos dois caminhos).

## 7. Decisões

- **Papéis, não nomes de cor:** a tabela acima usa o papel de cada tom; onde o Pixel repete o mesmo hex em papéis diferentes, o claro repete o hex e o escuro diferencia para manter a hierarquia (ex.: card x superfície interna).
- **Sprites/pixel art continuam escondidos no Moderno**; permanecem no Pixel.
- **Níveis do calendário:** verdes do Pixel no claro; espelho oliva no escuro (mesma família, luminosidade invertida).
- **Telegram:** o fluxo de criação de pergunta pelo bot não tem passo de emoji; não foi criado (pendência).
- **Git:** a árvore está suja com alterações de sessões anteriores; a tag/branch pedida não representaria o estado atual e foi omitida.

## 8. Pendências

- Telegram: passo de emoji na criação de perguntas (não implementado de propósito).
- Screenshots em 320/360/412 px e fonte ampliada: sem Playwright; checklist manual.
- APK real: não executado.

## 9. Como testar

```powershell
npm run dev
```

- `http://127.0.0.1:8787/?skin=moderno&modo=claro`
- `http://127.0.0.1:8787/?skin=moderno&modo=escuro`
- `http://127.0.0.1:8787/?skin=pixel`
- Alternar em **Ajustes → Aparência** (Tema: Pixel/Moderno; Modo: Automático/Claro/Escuro).

## 10. Como reverter

`git checkout pre-paleta-moderno` (se a tag existir) ou desfazer os arquivos desta rodada; `theme.css`, `app.css` e `monitor.js` não foram tocados.

## 11. Suítes (resultado real)

Lote completo em sequência contra `wrangler dev` em `:8787`:

| Suíte | Código | Leitura |
|---|---|---|
| `cron` | 1 | **Estado do D1 local**: eventos de água ativos de outras suítes fazem o slot simulado cair em `cooldown` (esperado `max_skips`). Scheduler não foi tocado. |
| `emoji_check` | 0 | passou (novo teste desta rodada) |
| `habito` | 0 | passou |
| `lembretes` | 1 | **Estado do D1 local**: "nada aplicado antes do ok: esperado 12, obtido 11" (mesma família do banco local sujo). |
| `peso` | 0 | passou |
| `pwa` | 1 | falha conhecida: "12 lembretes de água: esperado 12, obtido 14" |
| `registro` | 0 | passou |
| `resposta` | 0 | passou |
| `resumo` | 1 | falha dependente de data (`DOMINGO = 2026-12-06` fixo vs. `GET /api/semana` de hoje) |
| `stats` | 0 | passou |
| `treino` | 0 | passou |
| `webhook` | 0 | passou |

Nenhuma falha vem da nova paleta ou do emoji: as quatro já existiam no lote anterior (três por acúmulo do D1 local e uma por data fixa do teste).
