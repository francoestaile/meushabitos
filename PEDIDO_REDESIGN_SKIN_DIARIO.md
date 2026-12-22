# PEDIDO — Nova skin "Diário" (escuro + claro) convivendo com a skin "Clássica"

Repositório: **habitos-cloud**. Execute este pedido **inteiro, de ponta a ponta, em uma única passada**, sem pausar para aprovação. Quando uma decisão não estiver coberta aqui, escolha a opção mais conservadora, siga em frente e registre a decisão no relatório final (seção 11). Não faça perguntas.

---

## 0. Leitura obrigatória antes de qualquer edição

1. `CONTEXTO_PROJETO.md` (inteiro) e `RETOMADA.md`.
2. `pwa/index.html`, `pwa/styles/theme.css`, `pwa/styles/app.css`, `pwa/sw.js`, `pwa/manifest.webmanifest`.
3. `pwa/app.js` inteiro (como a UI é montada: template strings, IDs, classes, `data-*`, eventos) e `pwa/monitor.js` (somente leitura).
4. `tools/teste_*_local.py`: procure seletores, IDs, classes ou textos de UI dos quais os testes dependam.
5. Faça um `grep` por todas as chaves de `localStorage` e `sessionStorage` em uso, para não colidir com as novas.
6. Leia `src/sessao.ts` e o trecho de acesso de `src/api.ts`, `index.html` e `app.js` **somente para entender** como o app abre hoje (com ou sem tela de entrada). Não altere nada disso (ver seção 2).

Se o git estiver disponível: crie a tag `skin-classica-v1` no estado atual **antes de editar** e trabalhe numa branch `skin-diario`.

---

## 1. Objetivo

Criar uma segunda aparência completa para o PWA, chamada **Diário**, com variantes **escura** e **clara**, **sem alterar a aparência nem o comportamento da skin atual (Clássica)**. As duas devem coexistir no mesmo código para que eu alterne entre elas e teste no PWA, e depois a mesma interface deve funcionar dentro de um **APK** (WebView) com a mesma base de código.

É uma mudança **apenas visual** (CSS, mais marcação aditiva mínima). Todas as funcionalidades, fluxos e regras de negócio continuam exatamente como estão.

**Princípio do produto: "instalou, usou".** O app abre direto para o uso: sem tela de entrada, sem conta, sem cadastro, sem onboarding, sem tutorial. Isso vale hoje no PWA e deve valer depois no APK. Somente **Água** e **Corrida** vêm fixos; qualquer outro hábito é criado por quem usa o app, em Ajustes, com as mesmas unidades e metas que já existem. A redesign não pode introduzir nenhuma etapa entre abrir o app e usá-lo.

A skin Diário é calma, contemporânea, de superfícies tonais (profundidade por degrau de tom, sem bordas pesadas nem sombras), cantos suaves, números grandes como protagonistas e **emojis como ilustração** (seção 6.3).

---

## 2. Regras invioláveis

**Não editar, em hipótese alguma:**
- `src/**`, `migrations/**`, `wrangler.jsonc`, `package.json` (nenhuma dependência nova), `tools/**` (pode ADICIONAR um script novo, nunca alterar os existentes).
- `pwa/monitor.js` (nenhuma linha).
- `pwa/styles/theme.css` e `pwa/styles/app.css`: devem terminar **byte a byte idênticos** (`git diff --stat` não pode listá-los).
- Qualquer arquivo gerado por `tools/gerar_assets.py` e os assets existentes (sprites, ícones, Silkscreen, som).

**Só podem receber alterações ADITIVAS:** `pwa/index.html`, `pwa/app.js`, `pwa/sw.js`, `CONTEXTO_PROJETO.md`, `RETOMADA.md`.

**Em `app.js` e `index.html`:**
- Proibido renomear ou remover funções, classes, IDs, atributos `data-*`, chaves de storage (ex.: `treino_em_andamento`), listeners ou textos dos quais os testes dependam.
- Proibido mudar chamadas `/api/*`, payloads, ordem de operações, idempotência ou lógica de negócio.
- Permitido: adicionar classes, atributos e elementos-envoltório em templates **quando a skin precisar de estrutura que CSS sozinho não entrega**. Prefira CSS puro; cada edição em `app.js` deve ser mínima e seguida de `node --check pwa/app.js`.
- Todo elemento novo exclusivo da skin Diário recebe a classe `so-diario` e `aria-hidden="true"` quando for decorativo.

**Acesso e autenticação: fora do escopo, não tocar.** Não criar, remover, contornar, mover nem alterar qualquer tela, fluxo ou mecanismo de acesso, login, conta, cadastro ou autenticação (`sessao.ts`, cookie, `APP_TOKEN`, `Authorization`, o bloco de entrada do `index.html` e a lógica correspondente no `app.js`). Também é proibido adicionar telas novas de boas-vindas, conta ou configuração inicial. O comportamento de abrir direto no app, quando já é assim hoje, deve permanecer exatamente igual.

**Segurança e dados:** o token nunca vai para storage (continua só no cookie HttpOnly). Preferências de aparência são as únicas coisas novas em `localStorage`. Não rodar `npm run deploy`, nem migração `--remote`, nem nada contra produção.

**Se algo exigir mudança de backend, banco ou `monitor.js` para ficar pronto:** não faça. Pare **aquele item**, deixe-o documentado como pendência no relatório e conclua todo o resto.

---

## 3. Arquitetura de skins (como a nova coexiste com a antiga)

Princípio de segurança: **o CSS clássico continua sempre carregado**; a skin Diário é uma camada de sobreposição ativada por atributo. Se qualquer arquivo novo falhar, o app cai para a aparência Clássica e continua funcional.

**Atributos no `<html>`:**
- `data-skin="classica" | "diario"`
- `data-tema="claro" | "escuro"` (já resolvido; só tem efeito visual com `data-skin="diario"`)

**Arquivos novos (pasta `pwa/styles/skins/`):**
- `base.css`: regras neutras carregadas sempre. Ex.: `html:not([data-skin="diario"]) .so-diario { display: none !important; }`. É o único lugar que pode afetar a Clássica, e apenas para esconder elementos novos.
- `diario-tokens.css`: tokens (variáveis `--d-*`) para escuro e claro.
- `diario.css`: todos os estilos da skin, **todos os seletores prefixados** por `html[data-skin="diario"]` (e `html[data-skin="diario"][data-tema="claro"]` onde divergirem).

**Ordem de carga no `<head>`:** `theme.css` → `app.css` → `base.css` → `diario-tokens.css` → `diario.css`.

**Neutralizar a Clássica dentro do Diário** (somente por CSS escopado, sem `!important` sempre que possível): remover decoração pixel-art (sprites, `image-rendering: pixelated`, Silkscreen, bordas e sombras de pixel, fundos em imagem, neve), e redefinir cor, fonte, raio, espaçamento e fundo de cards, abas, botões, formulários e diálogo. Elementos de sprites ficam escondidos na skin Diário (não removidos do DOM).

**Script de inicialização `pwa/skin-boot.js`** (script clássico, **síncrono, no `<head>`, antes dos CSS**, sem dependências, no máximo ~80 linhas, sintaxe conservadora):
- Lê `habitos.skin` (`classica`|`diario`) e `habitos.tema` (`auto`|`claro`|`escuro`) do `localStorage` dentro de `try/catch`; se falhar, usa os padrões.
- Padrão de skin: **`classica`**, numa constante `SKIN_PADRAO` no topo (trocar o padrão no futuro = mudar uma linha). Padrão de tema: `auto`.
- Aceita `?skin=diario|classica` e `?tema=auto|claro|escuro` na URL: aplica, persiste e limpa a query com `history.replaceState`. Isso garante um **caminho de fuga**: `?skin=classica` sempre restaura a antiga.
- Resolve `auto` com `matchMedia('(prefers-color-scheme: dark)')` e escuta mudanças do sistema enquanto estiver em `auto`.
- Aplica `data-skin` e `data-tema` em `document.documentElement` **antes da primeira pintura** (sem flash).
- Atualiza `<meta name="theme-color">` conforme skin/tema (Diário escuro `#131A22`, Diário claro `#E4E9EE`; na Clássica, restaurar o valor original lido do HTML) e define `color-scheme` coerente.
- Expõe `window.Aparencia = { obter(), definirSkin(x), definirTema(x) }`.

**UI da escolha em `pwa/aparencia-ui.js`** (script clássico, carregado após `app.js`, para não mexer em `app.js`): liga os controles estáticos da seção Aparência (seção 7.4), chama `window.Aparencia` e reflete o estado. Também adiciona a classe `digitando` em `<html>` no `focusin` de `input/textarea/select` e a remove no `focusout` (com pequeno atraso), usada para esconder a barra de abas com o teclado aberto.

**O tema antigo (fundo do `body`):** continua intacto e válido na Clássica (regra 14 do contexto). Dentro do Diário ele é ignorado, e o controle antigo fica escondido apenas nessa skin. Não apague nem resete o valor guardado.

---

## 4. Tokens da skin Diário

Prefixo `--d-` (sem colisão com variáveis da Clássica). Valores iniciais; **valide contraste WCAG AA** (4,5:1 para texto normal, 3:1 para texto grande e componentes) com um script e ajuste o mínimo necessário, registrando no relatório.

| Token | Escuro | Claro |
|---|---|---|
| `--d-fundo` | `#131A22` | `#E4E9EE` |
| `--d-card` | `#1A242E` | `#F2F5F8` |
| `--d-card-2` | `#212D39` | `#E9EDF1` |
| `--d-trilho` (barras, pílulas, quadrado vazio) | `#243240` | `#D7DEE5` |
| `--d-hover` | `#2B3A4A` | `#DDE3E9` |
| `--d-texto` | `#E1E6EA` | `#1A2430` |
| `--d-texto-2` | `#8B99A6` | `#566574` |
| `--d-borda` | `rgba(225,230,234,.08)` | `rgba(26,36,48,.10)` |
| `--d-acento` (marrom) | `#BF9068` | `#8A5A33` |
| `--d-acento-hover` | `#CBA07A` | `#764A28` |
| `--d-acento-fraco` | `rgba(191,144,104,.16)` | `rgba(138,90,51,.14)` |
| `--d-no-acento` (texto sobre o acento) | `#24180F` | `#FBF3EA` |
| `--d-sucesso` / `--d-sucesso-fundo` | `#9BD6B0` / `rgba(155,214,176,.14)` | `#2F6F4A` / `rgba(47,111,74,.12)` |
| `--d-alerta` / `--d-alerta-fundo` | `#F0DD8E` / `rgba(240,221,142,.14)` | `#7A5C00` / `rgba(214,160,0,.16)` |
| `--d-erro` / `--d-erro-fundo` | `#F4A6A6` / `rgba(244,166,166,.14)` | `#A63A3A` / `rgba(200,70,70,.12)` |
| `--d-foco` (anel de foco) | `#CBA07A` | `#764A28` |

Nada de branco puro nem preto absoluto em nenhuma variante. **O acento é marrom** (não laranja nem damasco). O acento aparece só em: ação primária (no máximo uma por tela), item ativo da barra de abas, preenchimento de progresso e foco. Alerta e erro nunca dependem só de cor: sempre vêm com texto ou emoji.

**Forma e espaço:** raio de card 16 px, ladrilho/campo 12 px, pílula 999 px. Escala de espaçamento 4/8/12/16/20/24 px. Tudo em `rem` (respeitar fonte ampliada do sistema). Sem sombras (profundidade por tom), exceto o anel de foco.

**Tipografia:**
- Interface: **Inter**. Números e métricas: **Geist Mono**. Ambas OFL.
- **Self-hosted** em `pwa/assets/fontes/` (woff2, subconjunto latino + latino estendido, cobrindo pt-BR), com arquivos de licença junto. `font-display: swap`.
- **Proibido** link para Google Fonts ou qualquer CDN (quebra offline e APK). Se não conseguir baixar as fontes, use as pilhas de sistema (`system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` e `ui-monospace, "SF Mono", Menlo, Consolas, monospace`) e registre no relatório.
- Números: `font-variant-numeric: tabular-nums` em todo elemento numérico. Unidades menores e em tom secundário, ao lado do número. Valores hero em 36 px (cards) e até 60 px (monitor), usando `clamp()` para não estourar em telas de 320 px. **Não alterar a lógica de formatação** (pt-BR já tratado no JS).

---

## 5. Movimento

Entre 160 e 260 ms, easing de saída suave, sem rebote. Barra de progresso cresce; número muda sem efeito extra; um único pulso discreto quando uma meta é batida. Estado pressionado dos botões por troca de tom. Tudo envolvido em `@media (prefers-reduced-motion: reduce)` com animações desligadas. Evite `backdrop-filter`, `filter: blur` e animações contínuas (peso em WebView de aparelhos modestos).

---

## 6. Linguagem visual

### 6.1 Texto de interface (apenas strings novas)
Tom próximo e direto, sentença em minúsculas após a primeira palavra, sem exclamação em mensagens de sistema. Exemplos: "Aparência", "Skin", "Clássica", "Diário", "Tema", "Automático", "Claro", "Escuro". **Não reescreva textos existentes.**

### 6.2 Botões e campos
Um único formato em todo o app: altura mínima **44 px** (alvos de toque), raio de pílula para ações e 12 px para campos. Três níveis: **primário** (preenchimento `--d-acento`, texto `--d-no-acento`, no máximo um por tela/cartão), **secundário** (preenchimento `--d-trilho`) e **terciário/texto**. Ação destrutiva usa tom de erro, separada das demais. Campos com preenchimento `--d-card-2`, sem contorno pesado, foco com anel `--d-foco`. Estados desabilitado e de cooldown (água) continuam visíveis e explicados como hoje.

### 6.3 Emojis como ilustração (parte central da identidade)
- Cada hábito usa o emoji já cadastrado em `habit.emoji` (vindo da API). Fallbacks por `id`: água 💧, corrida 🏃, pedal 🚴, meditação 🧘, leitura 📖; qualquer outro sem emoji, 🎯.
- O emoji vive num **ladrilho fixo** de 40×40 px, raio 12 px, fundo `--d-card-2`, emoji a 22 px, `line-height: 1`, com a pilha `"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`. Tamanho fixo evita variação entre plataformas (iOS, Android, Windows).
- Usos: ladrilho em cada card de hábito e em cada linha do seletor de Progresso e de Ajustes; cabeçalhos de seção de Ajustes (🎨 Aparência, 🎯 Hábitos, ⏰ Lembretes, 💾 Backup); estados vazios (emoji de 40 px + frase + ação); barra de abas (☀️ Hoje, 📅 Semana, 📊 Progresso, ⚙️ Ajustes); estados de resposta (✅ Confirmado, ❌ Não, que já existem).
- Regras: emoji é decorativo (`aria-hidden="true"`), **nunca o único sinal** de um estado (sempre acompanhado de texto), e o app não grava nem altera emojis (apenas lê o que já existe). Não baixe fontes de emoji.

---

## 7. Telas

Em todas: mesmos dados, mesma ordem lógica, mesmas ações. Descreva e aplique apenas a camada visual.

### 7.0 Estrutura geral
- **Barra de abas fixa embaixo** (reposicionada por CSS, mantendo os elementos, papéis ARIA e handlers atuais): altura 64 px + `env(safe-area-inset-bottom)`, fundo `--d-card`, item ativo com ladrilho `--d-acento-fraco` e texto `--d-acento`. O conteúdo ganha `padding-bottom` para nunca ficar escondido. Com `html.digitando`, a barra se esconde.
- Cabeçalho de tela: data por extenso em tom secundário (usar o que o app já tem; se for preciso, `Intl.DateTimeFormat('pt-BR')` num elemento `so-diario`) e título grande.
- Largura de leitura confortável: em telas largas, centralizar com `max-width` de ~480 px.

### 7.1 Hoje
- Um card por hábito, na mesma ordem de hoje: ladrilho de emoji + nome; **valor atual grande em Geist Mono** com meta e unidade em tom secundário ("1.750 / 2.500 ml"); barra de progresso grossa (8 px, arredondada, `--d-acento`, que passa a `--d-sucesso` quando a meta é batida, usando o estado que o app já calcula; se não houver classe de estado, adicione `data-estado` aditivo sem alterar a lógica).
- **Água:** botões +250 e +500 ml em pílulas, com o cooldown atual preservado e legível.
- **Corrida:** meta de dias da semana em segmentos (um por dia de meta), botão rápido de 5 km e campo de km personalizado.
- **Cards Sim/Não:** pergunta + pílulas Sim/Não; respondido mostra "✅ Confirmado" ou "❌ Não" em faixa tonal de sucesso/erro.
- **Card "Monitorar corrida/caminhada"** continua logo após os cards Sim/Não.
- Estado vazio com emoji, frase e ação.
- **Primeiro uso:** quem instala o app vê só Água e Corrida (os dois hábitos fixos). Ao final da lista, se o usuário tem apenas esses dois, mostre um cartão discreto `so-diario` com emoji ➕ e a frase "Quer acompanhar outra coisa? Crie um hábito em Ajustes.", cujo botão apenas aciona a **mesma navegação de aba que já existe** (disparar o clique da aba Ajustes). Sem lógica nova, sem persistência, e o cartão desaparece sozinho quando houver outro hábito.

### 7.2 Semana
Auditar o que existe e reapresentar nos mesmos dados: dias da semana ISO (segunda a domingo) com progresso por dia e por hábito, em cards tonais, números tabulares e o dia atual destacado.

### 7.3 Progresso
- Preservar **o seletor de hábito** (incluindo perguntas Sim/Não inativas com a marca "inativo"), agora com ladrilho de emoji, e os botões e explicações (`?`) existentes, incluindo "Exportar histórico de [Hábito]".
- **Menu segmentado "Mês | Ano"** controlando a visualização em quadradinhos do hábito selecionado:
  - **Mês:** grade de 7 colunas (segunda a domingo), um quadradinho por dia, navegação entre meses, dia atual com contorno, toque no dia abre o mesmo detalhe que abre hoje.
  - **Ano:** os 12 meses em miniaturas de quadradinhos (3 por linha em 360 px), com toque no mês levando à visão Mês (se hoje o app usa outro desenho de ano, como faixa contínua de semanas, mantenha a estrutura atual e só reestilize, com rolagem horizontal suave).
  - Intensidade em 4 níveis derivados do acento (opacidades em torno de 18%, 38%, 62% e 100%) sobre `--d-trilho` para zero; legenda "menos ▢▢▢▢ mais"; totais em números tabulares. Cada quadradinho tem `aria-label`/`title` com data e valor (cor nunca é o único sinal).
- **Regra de backend:** audite se a API/`app.js` atual já entrega os dados necessários para as visões de mês e de ano. Se o **ano** ou o mês **não existir hoje** e exigir novo endpoint ou parâmetro, **não crie**; entregue o que for possível com chamadas já existentes e registre o item como pendência no relatório (seção 11).
- Só exiba métricas que a lógica atual já calcula. Não invente sequência, média ou total novo.

### 7.4 Ajustes (todos os detalhes, nenhuma função perdida)
Faça **primeiro um inventário completo** de cada controle, campo, ação, rótulo, `?`, confirmação, aviso e estado de Ajustes (em `index.html` e `app.js`), e **reproduza 100%** na nova skin. Organize em seções recolhíveis (`<details>/<summary>` ou o mecanismo já existente), abertas por padrão na primeira, com ladrilho de emoji:
1. **🎨 Aparência (nova, aditiva):** "Skin" com dois botões de rádio acessíveis (Clássica / Diário) e "Tema" com três (Automático / Claro / Escuro), com o tema desabilitado de forma explicativa quando a skin é Clássica. Esta seção aparece **também na Clássica**, estilizada só com classes que a Clássica já tem, para que seja possível voltar.
2. **🎯 Hábitos:** lista com ladrilho, nome e **resumo legível da configuração de cada hábito** (unidade, meta e período, modo `sum`/`sessions`/`days`, modalidade Sim/Não, janela de resposta, lembretes ativos, ativo/inativo, selo **fixo**). Cada linha expande para o **formulário completo com todos os campos editáveis de hoje** (alias, emoji, pergunta, metas, `rep_presets`, `log_mode`, janela de resposta, pares pai/filho etc.), com ações **exatamente como hoje**: Água e Corrida continuam sem desativar/excluir (apenas o selo "fixo"); editar o texto de uma pergunta Sim/Não continua criando novo hábito e desativando o antigo, com o mesmo aviso. Ações destrutivas no fim de cada expansão, em tom de erro.
3. **⏰ Lembretes:** faixa de horários, ligar/desligar e demais opções existentes.
4. **💾 Backup:** "Exportar Histórico (CSV)", "Importar Histórico (CSV)" (com o aviso atual) e o `?` explicativo.
5. Qualquer outra seção ou ação que já exista (sessão, sair, Telegram etc.) preservada.

### 7.5 Acesso (nenhuma tela nova, nenhuma mudança)
Não desenhe, crie nem especifique tela de login. **Audite apenas para informar:** verifique no código (`index.html`, `app.js`, `sessao.ts`, `api.ts`) se existe hoje algum bloco de entrada por token e em que condições ele aparece (por exemplo, só quando não há cookie válido). Registre o achado no relatório, na seção "Acesso".
- Se esse bloco existir no HTML/CSS, ele recebe somente os mesmos tokens da skin (cores, fonte, raio), para não ficar visualmente quebrado no tema novo caso apareça. Nada de redesenhar, mover ou mudar seu comportamento.
- Se não existir ou nunca aparecer para o usuário, não faça nada.

### 7.6 Monitor de GPS e diálogo de retomada
Reestilizar **sem tocar em `monitor.js` nem na lógica de auto-save** (`treino_em_andamento`):
- Estados **Parado** (primário "Iniciar"), **Buscando GPS...** (ponto pulsante em CSS), **Monitorando** (distância em destaque até 60 px, tempo e ritmo em ladrilhos secundários **somente se a lógica atual já os exibe**, botão primário "Finalizar") e **resumo** com o trajeto e o botão "Exportar Rota / Strava (GPX)".
- O **SVG do trajeto** é gerado por `svgTrajeto`: recolorir **somente por CSS** (início verde, fim vermelho, linha no acento, trecho de intervalo continua tracejado com opacidade reduzida), mantendo o contraste nos dois temas.
- **Diálogo de retomada** em formato de folha inferior no celular (centralizado e com `max-width` em tela grande), com as três variantes atuais (perto do início, longe, sem GPS) e as mesmas ações e ordem. Um único botão preenchido; "Descartar" como texto em tom de erro.
- Contraste máximo e alvos grandes nesta tela, pois é usada em movimento e ao sol.

---

## 8. Compatibilidade com APK (WebView)

Tudo deve funcionar igual no PWA instalado e dentro de um APK (Capacitor, TWA ou WebView própria), sem alterações de código no APK:
- Somente caminhos **relativos**; nada de URL absoluta; nenhuma dependência de CDN, fontes externas ou rede para renderizar.
- `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">` (acrescentar `viewport-fit=cover` se faltar) e uso de `env(safe-area-inset-*)` em cabeçalho, barra de abas, diálogo e botões fixos. Usar `100dvh` **com fallback** para `100vh`.
- `<meta name="color-scheme" content="dark light">` e `color-scheme` em CSS, para evitar o escurecimento algorítmico forçado do WebView.
- Sem interação dependente de `hover`; alvos de toque ≥ 44 px; `-webkit-tap-highlight-color` coerente; rolagem normal (sem rolagem aninhada).
- Conservadorismo de CSS: evitar `:has()`, container queries, CSS nesting, `@property`, `@layer` e `color-mix()` (ou ter fallback). Sem frameworks, sem build step.
- Preferências em `localStorage` (funciona em WebView). Nenhum uso de `navigator.standalone`/`display-mode` para decidir layout.
- Crie `docs/SKINS.md` com: como funcionam as skins e os atributos, como trocar o padrão (`SKIN_PADRAO`), como remover a skin Diário por completo, a tabela de tokens e **uma seção "APK"** com as cores fixas para configurar splash, barra de status e barra de navegação nativas por skin/tema (Diário escuro `#131A22`, Diário claro `#E4E9EE`, e a cor atual da Clássica), o aviso de que `manifest.webmanifest` não muda dinamicamente com o tema, e a lembrança de que o `monitor.js` continua sem DOM para o futuro Foreground Service.

---

## 9. Service Worker, cache e arquivos

- Incrementar `CACHE` em `sw.js` para o próximo `habitos-vNN` e **incluir na lista da casca** todos os arquivos novos: `skin-boot.js`, `aparencia-ui.js`, os três CSS de `styles/skins/`, as fontes e os arquivos de licença que o app carregue.
- `/api/*` e `/tg` continuam nunca cacheados. Não alterar estratégia de navegação (network-first).
- Conferir que `run_worker_first: true` serve os novos arquivos (incluindo `.woff2`) com os tipos corretos em `wrangler dev`.
- Atualizar `CONTEXTO_PROJETO.md` (nova estrutura de arquivos e a regra 14 reescrita: "na skin Clássica só o fundo do `body` muda por tema; a skin Diário usa tokens próprios com variantes escura e clara") e registrar uma entrada em `RETOMADA.md`.

---

## 10. Verificação (execute tudo e reporte o resultado real)

1. **Antes de editar**, se houver Playwright disponível (sem adicionar dependência ao projeto): capture screenshots de linha de base da Clássica nas 4 abas, no login, no monitor e no diálogo de retomada, em 360×800, 390×844 e 412×915. Se não houver, produza o checklist manual equivalente.
2. **Depois**, repita para: Clássica (deve ficar **visualmente idêntica**, exceto a seção Aparência em Ajustes), Diário escuro e Diário claro. Teste também 320 px de largura e fonte do sistema ampliada.
3. Comandos obrigatórios: `node --check` em **todos** os `pwa/*.js`, `npx tsc --noEmit`, `python tools/verificar.py`, e as suítes `tools/teste_*_local.py` contra `wrangler dev` em `:8787`, comparando com o estado anterior (a falha conhecida de pré-condição "12 vs 14 lembretes" em `teste_pwa_local.py` não é regressão; qualquer **outra** diferença é).
4. `git diff --stat` deve confirmar: `theme.css`, `app.css`, `monitor.js`, `src/**`, `migrations/**` e `tools/**` sem alterações.
5. Cenários funcionais por inspeção/teste: alternar skin e tema (persistência, `?skin=`, `?tema=`, modo automático acompanhando o sistema); registrar água com cooldown; registrar corrida de 5 km e km personalizado; responder Sim e Não; iniciar, finalizar e **recuperar** um treino pelo diálogo (três variantes); exportar CSV e GPX; editar, ativar/desativar hábito; offline (recarregar com o Service Worker ativo).
6. Contraste AA calculado por script para os pares de tokens críticos nos dois temas, com tabela no relatório.
7. Foco por teclado visível, `prefers-reduced-motion` respeitado, nenhum estado comunicado apenas por cor.

---

## 11. Entregáveis e relatório

Entregar: os arquivos novos e as edições aditivas descritas, `docs/SKINS.md` e um arquivo **`RELATORIO_REDESIGN.md`** com:
- O que foi feito, arquivo por arquivo, e o resultado de cada verificação da seção 10 (com saídas reais, nunca presumidas).
- Decisões tomadas onde o pedido não era explícito.
- **Pendências** (por exemplo, visão de ano que exigiria backend), com a causa exata e o que seria necessário.
- **Acesso:** o que o código faz hoje na abertura do app (existe ou não bloco de entrada por token, quando aparece, como o cookie persiste) e, **sem propor nem implementar nada**, o que isso implica para o objetivo "instalou, usou" num APK distribuído a outras pessoas. Hoje o projeto é descrito como de usuário único (um `APP_TOKEN`, um D1, um chat do Telegram). Registre isso como questão de arquitetura **fora do escopo visual**, para decisão separada.
- Como testar agora: `npm run dev`, abrir `http://127.0.0.1:8787/?skin=diario` e `?skin=classica`; como alternar em Ajustes → Aparência.
- Como **reverter**: remover os três `<link>` e o `<script>` de skins do `index.html`, ou `git checkout skin-classica-v1`.
- Mensagem de commit sugerida e o que eu preciso rodar antes de publicar (`npm run deploy` fica por minha conta).

---

## 12. Critérios de aceite

- Com `?skin=classica`, o app é **idêntico** ao atual em aparência e comportamento.
- Com `?skin=diario`, em escuro e em claro, todas as telas e fluxos funcionam como na Clássica, com a identidade descrita (acento marrom, tonal, emojis como ilustração, números tabulares).
- Progresso tem o menu Mês/Ano em quadradinhos (ou a pendência documentada com a causa), e Ajustes expõe **todos** os controles anteriores, mais a nova seção Aparência.
- O app continua abrindo direto no uso, exatamente como hoje: nenhuma tela de login, conta, cadastro ou onboarding foi criada, removida ou alterada, e quem tem só Água e Corrida vê o convite discreto para criar um hábito em Ajustes.
- Nenhuma alteração em backend, banco, `monitor.js`, regras de negócio ou arquivos protegidos; todos os checks e testes iguais ou melhores que o estado anterior.
- Funciona offline como PWA e não depende de rede nem de CDN, pronto para empacotar em APK.
