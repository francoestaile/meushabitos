# Skins do PWA

O PWA tem duas aparências que convivem no mesmo código:

| Tema | Descrição |
|---|---|
| **Pixel** (`pixel`) | Pixel art bege/marrom original. É o padrão. |
| **Moderno** (`moderno`) | A mesma paleta do Pixel, com tipografia moderna, cantos suaves e contornos finos. Tem **modo** escuro e claro. |

O Pixel continua sempre carregado e funcional; o Moderno é uma camada de sobreposição. Se qualquer arquivo novo falhar, o app cai na aparência Pixel.

## Atributos no `<html>`

- `data-skin="pixel" | "moderno"`
- `data-modo="claro" | "escuro"` (só tem efeito visual com `data-skin="moderno"`)

A preferência fica em `localStorage`:

- `habitos.skin` → `pixel` ou `moderno`
- `habitos.modo` → `auto`, `claro` ou `escuro`

O tema Pixel mantém a sua própria chave antiga (`habitos_tema`) intacta.

**Compatibilidade:** valores e parâmetros antigos continuam aceitos como apelidos: `classica` → `pixel`, `diario` → `moderno`, `?tema=` → `?modo=`, e a chave `habitos.tema` é migrada para `habitos.modo` na primeira abertura.

## Como trocar

1. **Na interface:** Ajustes → Aparência → **Tema** (Pixel/Moderno) e **Modo** (Automático/Claro/Escuro).
2. **Por URL (caminho de fuga):** `?skin=pixel`, `?skin=moderno`, `?modo=claro`, `?modo=escuro`, `?modo=auto`. A URL é aplicada, persistida e limpa em seguida.

## Arquivos

```
pwa/skin-boot.js                    decide tema/modo antes da primeira pintura
pwa/aparencia-ui.js                 liga a seção Aparência e o estado "digitando"
pwa/styles/skins/base.css           esconde .so-moderno fora do tema Moderno
pwa/styles/skins/moderno-tokens.css  fontes self-hosted + tokens --m-*
pwa/styles/skins/moderno.css        todos os estilos, escopados em html[data-skin="moderno"]
```

Elementos novos exclusivos do Moderno usam a classe `so-moderno` (e `aria-hidden="true"` quando decorativos).

## Trocar o padrão

O padrão é uma constante no topo de `pwa/skin-boot.js`:

```js
var SKIN_PADRAO = "pixel";
```

Trocar para `"moderno"` faz o Moderno ser a aparência inicial de quem nunca escolheu.

## Remover o tema Moderno por completo

1. Em `pwa/index.html`, remova os três `<link>` de `styles/skins/` e os `<script>` de `skin-boot.js` e `aparencia-ui.js`.
2. Remova a seção **Aparência** da aba Ajustes.
3. Apague `pwa/styles/skins/`, `pwa/skin-boot.js` e `pwa/aparencia-ui.js`.
4. Em `pwa/sw.js`, tire esses arquivos da casca e suba o `CACHE`.
5. As fontes em `pwa/assets/fontes/` podem ficar (não são usadas) ou ser removidas.

Alternativa via git: voltar à tag histórica da skin Pixel.

## Tokens

Os tokens ficam em `moderno-tokens.css`, com prefixo `--m-`.

- **Claro:** exatamente as cores do Pixel (`styles/theme.css`), copiadas como constantes.
- **Escuro:** espelhamento por papel da mesma paleta quente (superfícies em marrom escuro, texto/contornos em bege, destaque em amarelo queimado/oliva). Sem cinza-azulado, azul ou violeta.

| Papel | Pixel | Moderno claro | Moderno escuro |
|---|---|---|---|
| Fundo da página | `#F5E6C8` | `#F5E6C8` | `#1A120B` |
| Card | `#F5E6C8` | `#F5E6C8` | `#241A10` |
| Superfície interna | `#EBD8B0` | `#EBD8B0` | `#2E2216` |
| Trilho | `#EBD8B0` | `#EBD8B0` | `#3A2B1C` |
| Hover | `#E3CC9E` | `#E3CC9E` | `#46341F` |
| Campo | `#FFF9EC` | `#FFF9EC` | `#2E2216` |
| Texto | `#3B2313` | `#3B2313` | `#F2E4C8` |
| Texto secundário | `#8A6A45` | `#6B4A28` (AA) | `#C4A97F` |
| Contorno | `#5C3A21` | `#5C3A21` | `#A8835C` |
| Acento / primário | `#5C3A21` | `#5C3A21` | `#8A5E2C` |
| Acento hover | `#7A4E2D` | `#7A4E2D` | `#9C6C35` |
| Texto do acento | `#FFF6DF` | `#FFF6DF` | `#F7E9CF` |
| Sucesso | `#4E8A3E` | `#3C6B2F` (AA) | `#B8C98A` |
| Alerta | `#B8842F` | `#7F5610` (AA) | `#F2DC86` |
| Erro | `#B84A39` | `#A63A2A` (AA) | `#E8A08A` |
| Foco | `#B8842F` | `#7F5610` | `#E8BE78` |

O script `tools/contraste_paleta.py` valida os pares de texto e componentes. Os níveis do calendário usam a escala verde do Pixel no claro e um espelho oliva no escuro.

## APK (WebView)

Cores fixas para configurar splash, barra de status e barra de navegação nativas:

| Tema / modo | Splash / fundo | Barra de status / navegação |
|---|---|---|
| Moderno escuro | `#1A120B` | `#1A120B` |
| Moderno claro | `#F5E6C8` | `#F5E6C8` |
| Pixel | `#F5E6C8` | `#5C3A21` |

- O `manifest.webmanifest` **não muda dinamicamente** com o tema; ele mantém `background_color` e `theme_color` fixos. No APK, a cor nativa é configurada no projeto do APK (não pelo manifest).
- Use `viewport-fit=cover` (já está no HTML) e `env(safe-area-inset-*)` (já usado no CSS da skin).
- O `pwa/monitor.js` continua sem DOM de propósito, para ser reaproveitado por um Foreground Service no APK.
- Tudo é servido por caminhos relativos/do próprio Worker; não há CDN nem dependência de rede para renderizar.
