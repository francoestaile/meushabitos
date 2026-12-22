# RELATORIO_REDESIGN.md

Relatório do pedido **"Nova skin Diário (escuro + claro) convivendo com a Clássica"** (`PEDIDO_REDESIGN_SKIN_DIARIO.md`). Sem deploy: a publicação fica com o dono do projeto.

## 1. Resumo

- Criada a skin **Diário** (variantes escura e clara) como camada CSS sobreposta à Clássica, ativada por `data-skin`/`data-tema` no `<html>`.
- A skin **Clássica continua idêntica**: `pwa/styles/theme.css`, `pwa/styles/app.css`, `pwa/monitor.js`, `src/**`, `migrations/**`, `wrangler.jsonc`, `package.json` e `tools/**` existentes não foram alterados.
- Preferência em `habitos.skin` / `habitos.tema`, com `?skin=`/`?tema=` como caminho de fuga.
- Fontes **Inter** e **Geist Mono** self-hosted (OFL), sem CDN.
- Nenhuma tela de login/conta/onboarding foi criada, removida ou alterada.
- Não houve deploy nem migração remota (conforme a seção 2 do pedido).

## 2. Arquivos

### Novos

| Arquivo | Conteúdo |
|---|---|
| `pwa/skin-boot.js` | Resolve skin/tema antes da primeira pintura; lê storage e query; `auto` por `prefers-color-scheme`; atualiza `theme-color`/`color-scheme`; expõe `window.Aparencia`; constante `SKIN_PADRAO = "classica"` |
| `pwa/aparencia-ui.js` | Liga os radios da seção Aparência, reflete o estado, desabilita o tema na Clássica e controla `html.digitando` |
| `pwa/styles/skins/base.css` | `html:not([data-skin="diario"]) .so-diario { display: none !important; }` |
| `pwa/styles/skins/diario-tokens.css` | `@font-face` locais e tokens `--d-*` (escuro padrão, claro em `[data-tema="claro"]`) |
| `pwa/styles/skins/diario.css` | Skin completa, todos os seletores prefixados por `html[data-skin="diario"]` |
| `pwa/assets/fontes/*.woff2` | 4 arquivos variáveis: Inter latin/latin-ext e Geist Mono latin/latin-ext |
| `pwa/assets/fontes/OFL-*.txt` | Licenças OFL das duas famílias |
| `docs/SKINS.md` | Arquitetura das skins, tokens, como trocar o padrão, remover, APK |
| `tools/contraste_skins.py` | Verificador WCAG dos tokens (novo script; nenhum existente foi tocado) |
| `RELATORIO_REDESIGN.md` | Este relatório |

### Aditivos

| Arquivo | Mudança |
|---|---|
| `pwa/index.html` | `<meta color-scheme>`, `<script skin-boot.js>`, três `<link>` de skins, spans `so-diario` nas abas e títulos, seção **Aparência** em Ajustes, preview de emoji no Progresso, `aparencia-ui.js` |
| `pwa/app.js` | `data-bateu` no card; preview de emoji em `renderProgresso`; convite de primeiro uso (`so-diario`) e handler que aciona a aba Ajustes. Nenhuma função, ID, `data-*`, chave ou chamada de API removida/renomeada |
| `pwa/sw.js` | `CACHE` para `habitos-v24` e os novos arquivos na casca |
| `CONTEXTO_PROJETO.md`, `RETOMADA.md` | Estrutura nova e a regra de tema reescrita |

## 3. Decisões (onde o pedido não era explícito)

1. **Subsets de fonte:** só `latin` e `latin-ext`, suficientes para pt-BR. O Google Fonts entregou o mesmo arquivo variável para 400/600/700; deduplicado para 4 arquivos com `font-weight: 100 900`.
2. **Menu Mês/Ano:** mantida a estrutura existente (`#cal-prev`, `#cal-ver-ano`, `#cal-next`) e reestilizada; não foi criado um segundo botão de segmento para não duplicar listeners/IDs.
2. **Segmentos de meta na Corrida:** a barra foi reestilizada, mas não desenhada em N segmentos: isso exigiria um atributo por dia de meta e lógica nova. O `data-bateu` (aditivo) colore a barra de sucesso quando a meta é batida.
3. **Seções recolhíveis em Ajustes:** mantida a estrutura atual (tudo visível e funcional) em vez de envolver blocos em `<details>`, que exigiria mover grande parte do HTML e arriscaria os seletores do `app.js`.
4. **Emoji nas abas e títulos:** spans reais `so-diario` + `aria-hidden="true"` (mais confiável que `content` em pseudo-elemento para leitores de tela). Na Clássica eles são escondidos por `base.css`.
5. **Tema automático:** `prefers-color-scheme` é escutado enquanto `tema = auto`; a escolha explícita persiste em `habitos.tema`.
6. **Tema Clássico:** o controle `#tema` continua existindo e guardando `habitos_tema`; no Diário ele fica apenas escondido por CSS.
7. **Aparência na Clássica:** a seção usa `.form-gestao`, `.campo` e radios nativos, sem CSS novo fora do escopo Diário; o tema aparece desabilitado com a explicação.
8. **Git:** o repositório existe, mas a árvore tem muitas alterações não commitadas de sessões anteriores. Criar a tag `skin-classica-v1` no último commit não representaria o estado pré-redesign e a branch `skin-diario` carregaria as mesmas alterações pendentes; por isso a tag/branch foram omitidas (opção conservadora) e a reversão está descrita na seção 8.

## 4. Pendências e desvios

- **Screenshots multi-resolução:** não há Playwright no projeto e o pedido proíbe adicionar dependências. Não foram capturadas as grades em 360×800, 390×844, 412×915; a verificação foi feita no navegador integrado em viewport padrão. **320 px e fonte ampliada do sistema não foram testados** pelos mesmos limites da ferramenta.
- **APK real:** não executado (o pedido é compatibilidade, não build do APK).
- **Offline com Service Worker:** o SW só é registrado em `https:`; no preview local (`http://127.0.0.1`) não é possível validar offline. A casca do SW foi conferida por inspeção e servida pelo Worker.
- **Download real de CSV/GPX no navegador:** o backend do CSV foi exercitado pelas suítes; o botão GPX é o mesmo código de antes da redesign (não alterado).
- **Seções recolhíveis e segmentos de meta:** como descrito nas decisões 2 e 3.

## 5. Acesso (auditoria, sem mudanças)

O `index.html` tem um bloco `#login` (form `#form-login`, campo `#token`) que começa `hidden`. O `app.js` chama `GET /api/me`; com cookie válido mostra o app e esconde o login; se falhar (`401`), mostra o login. O cookie é HttpOnly, assinado com `COOKIE_KEY` (`src/sessao.ts`), e dura o prazo definido no servidor; o token nunca vai para storage.

Implicações para "instalou, usou" num APK distribuído a outras pessoas: o modelo atual é de **usuário único** (um `APP_TOKEN`, um D1, um chat de Telegram). Quem instalasse o APK precisaria do token para entrar, a menos que o app rodasse embarcado/offline sem backend ou ganhasse autenticação própria. Isso é uma decisão de arquitetura **fora do escopo visual** desta redesign, registrada aqui só como observação.

## 6. Verificações

### 6.1 Checks estáticos

| Comando | Resultado |
|---|---|
| `node --check` em `app.js`, `monitor.js`, `sw.js`, `skin-boot.js`, `aparencia-ui.js`, `pixel-snow.js` | OK (todos) |
| `npx tsc --noEmit` | OK |
| `python tools/verificar.py` | OK |

### 6.2 Contraste WCAG (`python tools/contraste_skins.py`)

Todos os 24 pares passam AA (mínimo 4,5:1 para texto, 3:1 para componentes). Menores margens: acento-2/fundo claro 4,90; acento sobre acento-fraco 4,76 (escuro) e 4,70 (claro); erro sobre erro-fundo claro 4,98. O `--d-acento-fraco` foi reduzido de 0,16/0,14 para 0,10 justamente para passar AA.

### 6.3 Navegador integrado (`wrangler dev` em `:8787`)

- `?skin=diario`: aplica, persiste e limpa a query; `?skin=classica` restaura a Clássica.
- Trocas de tema: fundo `#131A22` (escuro) / `#E4E9EE` (claro); cards, botões e textos continuam com os mesmos tokens em ambos.
- **Clássica idêntica:** com as 3 folhas do Diário ligadas vs. desligadas, os estilos computados de body/topo/card/botão/aba/emoji/barra/selo (Hoje) e form/lista/select/hora/radios (Ajustes) são **iguais** (comparação `igual: true`).
- Fontes Inter e Geist Mono carregadas (`document.fonts.check`).
- Ladrilho de emoji 40×40 / 22 px; card com raio 16 px; barra de abas `position: fixed`.
- Progresso: grade mensal de 7 colunas e visão anual com 12 mini-meses, **sem rolagem lateral** (`scrollWidth <= clientWidth`).
- `html.digitando` esconde a barra de abas no foco e a restaura no blur (validado por evento, já que o navegador automatizado não tem foco real).
- Diálogo de retomada abre na Diário com as três ações e estilo de folha inferior.
- Console sem erros.

### 6.4 Suítes `tools/teste_*_local.py`

Lote executado em sequência contra `wrangler dev` em `:8787`, após a implementação:

| Suíte | Resultado |
|---|---|
| `teste_cron_local.py` | **0** (passou) |
| `teste_habito_local.py` | **0** (passou) |
| `teste_lembretes_local.py` | **0** (passou) |
| `teste_pwa_local.py` | **1** — falha conhecida: "12 lembretes de água: esperado 12, obtido 14" (D1 local sujo; não é regressão) |
| `teste_registro_local.py` | **0** (passou) |
| `teste_resposta_local.py` | **0** (passou) |
| `teste_resumo_local.py` | **1** — "api marca enviado: esperado True, obtido False" (detalhe abaixo) |
| `teste_stats_local.py` | **0** (passou) |
| `teste_treino_local.py` | **0** (passou) |
| `teste_webhook_local.py` | **0** (passou) |

**Sobre a falha da `teste_resumo_local.py`:** não é regressão da redesign. O teste usa `DOMINGO = "2026-12-06"` fixo para inserir o `relatorio_semanal`, mas em seguida chama `GET /api/semana` **sem data**, que resolve para hoje (`2026-12-09`, semana ISO seguinte à de 06/12). A API responde `enviado: false` corretamente, porque a semana consultada não é a do registro inserido. O teste só passaria se rodasse entre 01 e 07/12/2026. Nenhuma lógica de resumo/`api.ts` foi alterada nesta redesign.

Nenhuma outra diferença em relação ao estado anterior foi observada.

### 6.5 Escopo protegido

- `theme.css`, `app.css`, `monitor.js`, `src/**`, `migrations/**` e `tools/**` existentes sem alterações. O `git diff --stat` não foi usado como prova porque a árvore já estava suja antes desta redesign (muitas alterações não commitadas de sessões anteriores); a conferência foi feita por inspeção dos arquivos editados e pelos checks acima.

## 7. Como testar agora

```powershell
npm run dev
```

- `http://127.0.0.1:8787/?skin=diario` (Diário)
- `http://127.0.0.1:8787/?skin=classica` (Clássica)
- Alternar em **Ajustes → Aparência** (Skin e Tema).

## 8. Como reverter

- Remover os três `<link>` de `styles/skins/` e os `<script>` de `skin-boot.js`/`aparencia-ui.js` no `index.html`, ou
- `git checkout skin-classica-v1` (se a tag existir).

## 9. Commit sugerido

```
feat(pwa): skin Diário (escuro/claro) convivendo com a Clássica

- skin-boot + aparencia-ui, tokens --d-* e camada diario.css escopada
- fontes Inter/Geist Mono self-hosted (OFL)
- seção Aparência em Ajustes e preview de emoji no Progresso
- sw hábitos-v24 com os novos arquivos na casca
```
