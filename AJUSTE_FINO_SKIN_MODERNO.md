# AJUSTE FINO — Legibilidade, separação dos cards e renomeação (Pixel / Moderno)

Repositório: **habitos-cloud**. Este pedido **continua** o `PEDIDO_REDESIGN_SKIN_DIARIO.md`, já executado. Execute **tudo, de ponta a ponta, sem pausar para aprovação**. Quando algo não estiver coberto, escolha a opção mais conservadora, siga em frente e registre a decisão no relatório. Não faça perguntas.

Todas as **regras invioláveis** do pedido anterior (seção 2) continuam valendo e ficam repetidas aqui:
- Não editar `src/**`, `migrations/**`, `wrangler.jsonc`, `package.json`, `tools/**` (só adicionar scripts novos), `pwa/monitor.js`, nem os arquivos gerados por `gerar_assets.py`.
- `pwa/styles/theme.css` e `pwa/styles/app.css` devem permanecer **byte a byte idênticos** aos originais (compare com a tag `skin-classica-v1`, se existir, ou com o primeiro commit antes da skin).
- `index.html`, `app.js` e `sw.js` só recebem mudanças aditivas ou de renomeação mecânica descritas abaixo. Nenhuma mudança de lógica, API, payload ou regra de negócio.
- **Nada de login, conta ou onboarding novos** e nenhuma alteração em acesso/autenticação. O app continua abrindo direto no uso.
- **NÃO fazer deploy**: nem `wrangler deploy`, nem `npm run deploy`, nem migração `--remote`. Pare ao terminar e entregue o relatório.

---

## 0. Antes de editar

1. Leia `RELATORIO_REDESIGN.md`, `docs/SKINS.md` e o estado atual de `pwa/styles/skins/*`, `pwa/skin-boot.js`, `pwa/aparencia-ui.js`.
2. Se houver Playwright disponível (sem adicionar dependência ao projeto), capture screenshots de **antes** (Pixel, Moderno escuro e Moderno claro; abas Hoje, Semana, Progresso, Ajustes; diálogo; avisos e explicações `?` abertos). Se não houver, faça o checklist manual equivalente.
3. Crie a tag `skin-moderno-pre-ajuste` no estado atual (se git estiver disponível) e trabalhe numa branch `ajuste-fino-moderno`.

---

## 1. Renomeação: "Clássica" vira **Pixel** e "Diário" vira **Moderno**

Os nomes **Clássica** e **Diário** não devem aparecer mais em nenhum texto visível do app.

**Textos na interface (Ajustes → Aparência):**
- A escolha entre as duas aparências passa a se chamar **Tema**, com as opções **Pixel** e **Moderno**.
- A escolha entre claro e escuro passa a se chamar **Modo**, com as opções **Automático**, **Claro** e **Escuro**.
- Se já existir em Ajustes um controle visível chamado exatamente "Tema" (o antigo seletor de fundo da skin Pixel), **não renomeie esse**: nesse caso chame a escolha Pixel/Moderno de **Estilo** e registre a decisão no relatório.

**Identificadores internos (renomeação mecânica, com compatibilidade):**

| Antes | Depois |
|---|---|
| `data-skin="classica"` / `"diario"` | `data-skin="pixel"` / `"moderno"` |
| `data-tema="claro\|escuro"` | `data-modo="claro\|escuro"` |
| `localStorage` `habitos.skin` | mesma chave, valores `pixel` / `moderno` |
| `localStorage` `habitos.tema` | `habitos.modo` (`auto`, `claro`, `escuro`) |
| URL `?skin=classica\|diario` | `?skin=pixel\|moderno` |
| URL `?tema=auto\|claro\|escuro` | `?modo=auto\|claro\|escuro` |
| `SKIN_PADRAO = 'classica'` | `SKIN_PADRAO = 'pixel'` |
| `pwa/styles/skins/diario.css` | `moderno.css` (usar `git mv`) |
| `pwa/styles/skins/diario-tokens.css` | `moderno-tokens.css` (usar `git mv`) |
| variáveis `--d-*` | `--m-*` |
| classe `so-diario` | `so-moderno` |

**Compatibilidade obrigatória (em `skin-boot.js`):** continuar aceitando os valores e parâmetros antigos como apelidos (`classica`→`pixel`, `diario`→`moderno`, `?tema=` como `?modo=`), e **migrar** valores antigos já salvos no `localStorage` para os novos, regravando-os. Quem já escolheu "Diário" no aparelho deve continuar no Moderno sem perceber a troca.

**Também atualizar:** `index.html` (os `<link>` e o texto da seção Aparência), `sw.js` (lista da casca com os novos nomes e **incremento de `CACHE`**), `docs/SKINS.md`, `CONTEXTO_PROJETO.md`, `RETOMADA.md`, comentários no código e o relatório.

**Verificação:** `grep -ri "diário\|diario\|clássica\|classica"` em `pwa/`, `docs/` e documentos do projeto. Só são aceitáveis ocorrências (a) na tabela de apelidos de compatibilidade do `skin-boot.js`, (b) no nome da tag git histórica e (c) em notas históricas do `RETOMADA.md`. Qualquer texto visível ao usuário com os nomes antigos é falha.

---

## 2. Correção A: legibilidade das caixas informativas (modo escuro, e conferir também o claro)

**Problema relatado:** no modo escuro, textos informativos aparecem dentro de uma **caixa marrom clara com fonte clara/branca**, quase ilegível. O texto deve acompanhar a caixa, e a leitura tem que ficar boa.

**Causa provável:** a skin sobrescreveu a **cor do texto** mas não o **fundo** (ou o contrário) de elementos informativos que a Pixel define em bege/marrom claro. A regra daqui em diante: **todo componente que a skin Moderno reestiliza tem fundo, texto e borda definidos juntos, como um par**; nunca herdar apenas um dos dois da Pixel.

**Procedimento:**
1. **Inventário.** Liste todas as classes e elementos do `app.css` e do HTML/JS que definam `background` e/ou `color` e que sejam textos informativos ou de estado: avisos, dicas, notas, explicações dos `?` (popover/tooltip/área expansível), mensagens de status e de erro, banners de alerta, toasts, aviso de importação de CSV, textos do diálogo de retomada, resumo do treino, selos (`fixo`, `inativo`), chips, linhas expandidas em Ajustes, campos desabilitados e placeholders.
2. **Definição explícita no Moderno** de fundo, texto e borda para cada um, usando as variantes abaixo.
3. **Regra de texto:** o corpo do texto usa sempre `--m-texto` (ou `--m-texto-2` para apoio); as cores de alerta, erro e sucesso aparecem **apenas** no título, na borda e no emoji da caixa, nunca como cor do parágrafo inteiro.

**Variantes de caixa (valores iniciais, a validar):**

| Variante | Escuro: fundo / borda | Claro: fundo / borda | Título e emoji |
|---|---|---|---|
| Informação (marrom suave) | `#2A2622` / `#4A3F34` | `#EFE6DC` / `#D6C4B0` | `--m-acento` |
| Alerta | `#2E2A1A` / `#554B22` | `#F6EFD2` / `#DCCB8A` | alerta (`#F0DD8E` escuro, `#7A5C00` claro) |
| Erro | `#33201F` / `#5A3434` | `#F8E4E4` / `#E2B8B8` | erro (`#F4A6A6` escuro, `#A63A3A` claro) |
| Sucesso | `#1D2B24` / `#2F5040` | `#E1F0E7` / `#B3D6C0` | sucesso (`#9BD6B0` escuro, `#2F6F4A` claro) |

Texto do corpo: `#E1E6EA` no escuro e `#1A2430` no claro. Raio 12 px, padding 12–16 px. Toda caixa tem texto explicando o estado (o emoji sozinho não basta).

**Verificação automática de contraste (obrigatória):**
- Com Playwright, em **Moderno escuro e claro**, nas 4 abas e com explicações `?`, diálogo, avisos e estados abertos: percorra todos os elementos de texto visíveis, calcule o fundo efetivo compondo os fundos dos ancestrais (tratando transparência) e a razão de contraste WCAG com a cor do texto.
- **Limites:** 4,5:1 para texto normal e 3:1 para texto grande (≥ 24 px, ou ≥ 18,66 px em negrito). Textos desabilitados e placeholders devem manter ao menos 3:1.
- Zero violações. Ajuste o mínimo de token ou regra necessário e liste cada correção.
- Sem Playwright: gere um script que calcule os pares de tokens e faça uma tabela **por componente** (fundo, texto, razão) no relatório, mais um checklist manual de telas.

---

## 3. Correção B: separação entre os hábitos no modo claro

**Problema relatado:** no modo claro, os hábitos da aba Hoje se misturam num grande bloco que incomoda a vista. Precisa haver definição clara entre eles.

**Causa:** o card e o fundo da página estão quase do mesmo tom, sem borda nem espaço marcante.

**Nova paleta do Moderno claro (substitui os valores anteriores):**

| Token | Valor |
|---|---|
| `--m-fundo` | `#D9E0E7` |
| `--m-card` | `#F4F6F8` |
| `--m-card-2` | `#E8EDF1` |
| `--m-trilho` | `#CDD5DD` |
| `--m-hover` | `#DDE3E9` |
| `--m-borda` | `#C3CCD6` |
| `--m-texto` | `#1A2430` |
| `--m-texto-2` | `#4D5C6B` |
| `--m-sombra-card` | `0 1px 2px rgba(26,36,48,.10)` |

Os demais tokens claros (acento marrom, no-acento, alerta, erro, sucesso) permanecem, sujeitos à verificação de contraste da seção 2.

**Regras de composição (nos dois modos, com ênfase no claro):**
- **Um card por hábito**, cada um com seu próprio contêiner arredondado (raio 16 px), **borda de 1 px** `--m-borda` e, **somente no modo claro**, a sombra sutil `--m-sombra-card` (única exceção à regra "sem sombras", só para destacar o card).
- **Espaço entre cards de 12 a 16 px**, sempre com o fundo da página visível entre eles. Nenhum fundo compartilhado entre cards vizinhos.
- Divisórias dentro do card apenas como linha fina `--m-borda`.
- Razão de luminância entre `--m-fundo` e `--m-card` de pelo menos **1,2:1** no claro (conferir por script) e borda visível a olho nu.
- O mesmo tratamento em **Semana, Progresso e Ajustes** (cada hábito da lista de Ajustes é um card separado), e no card do monitor e dos Sim/Não.
- No modo escuro, manter o visual atual e apenas garantir que a borda de 1 px (`--m-borda`) também separe os cards, sem sombra.
- Barra de abas inferior: fundo `--m-card` com linha superior `--m-borda`, para separar do conteúdo nos dois modos.

---

## 4. Verificação final

1. `node --check` em **todos** os `pwa/*.js`, `npx tsc --noEmit`, `python tools/verificar.py`, e as suítes `tools/teste_*_local.py` contra `wrangler dev` em `:8787` (a falha conhecida "12 vs 14 lembretes" em `teste_pwa_local.py` não é regressão; qualquer outra diferença é).
2. `git diff --stat` confirmando que `theme.css`, `app.css`, `monitor.js`, `src/**`, `migrations/**` e `tools/**` não mudaram.
3. Testes de fluxo: alternar Tema (Pixel/Moderno) e Modo (Automático/Claro/Escuro), persistência, apelidos antigos na URL (`?skin=diario`, `?tema=escuro`) e **migração de valores já salvos**; registrar água, corrida e Sim/Não; treino de GPS com o diálogo de retomada; CSV e GPX; offline com o Service Worker.
4. O Pixel deve continuar visualmente idêntico ao estado anterior (comparar com os screenshots de antes, exceto o novo texto da seção Aparência).
5. **Incrementar `CACHE` em `sw.js`** e conferir que todos os arquivos renomeados estão na lista da casca.

---

## 5. Entregáveis

- Arquivos alterados e renomeados descritos acima, `docs/SKINS.md` atualizado.
- **`RELATORIO_AJUSTE_FINO.md`** com: o que mudou arquivo por arquivo; o resultado real de todas as verificações; a **tabela de contraste** (componente, fundo, texto, razão, aprovado) para Moderno escuro e claro; o resultado do `grep` dos nomes antigos; screenshots de antes e depois quando possível; decisões tomadas; pendências; como testar (`npm run dev`, `?skin=moderno`, `?skin=pixel`, `?modo=claro`, `?modo=escuro`) e como reverter (`git checkout skin-moderno-pre-ajuste`).
- **Sem deploy.** A publicação fica por conta do usuário.

---

## 6. Critérios de aceite

- Nenhum texto visível menciona "Clássica" ou "Diário"; a escolha mostra **Pixel** e **Moderno** (Tema, ou Estilo se houver conflito) e **Automático / Claro / Escuro** (Modo); preferências antigas migram sozinhas.
- Nenhuma caixa ou texto informativo do Moderno falha nos limites de contraste, no escuro e no claro, comprovado por tabela ou script.
- No modo claro, cada hábito da aba Hoje (e das demais abas) é um card claramente separado, sem efeito de "grande bloco".
- Pixel, backend, banco, `monitor.js`, acesso e regras de negócio permanecem intactos, e todos os checks passam como antes.
