# habitos-cloud

Substituto do `lembretes_francoestaile.pyw`: Cloudflare Worker + D1 + cron, com
PWA e Telegram como clientes. Custo zero, sem servidor para manter.

O app antigo **nao foi tocado**. Ele continua rodando em
`Documents\lembretes_diarios` ate a fase 1 estar de pe.

## Fase 0 (concluida)

| Arquivo | O que faz |
|---|---|
| `tools/pixelart.py` | Paleta e desenho, copiados do `.pyw` sem PyQt. So Pillow |
| `tools/gerar_assets.py` | Gera sprites 272x256, icones 64x64, favicon, som e `theme.css` |
| `tools/importar_csv.py` | `historico_habitos.csv` -> `build/import.sql` idempotente |
| `tools/verificar.py` | Aplica schema + import num SQLite em memoria e confere os numeros |
| `migrations/0001_init.sql` | Schema do D1 (event/checkin/reminder + catalogos) |
| `src/index.ts` | Worker esqueleto com `/health` |
| `wrangler.jsonc`, `package.json`, `tsconfig.json` | Configuracao de dev e deploy |

Numeros do import real (22 a 29/11):

```
linhas lidas      : 58
eventos           : 41   (40 de agua + 1 pedal)
check-ins         : 2    (Pedalar (Compromisso) SIM e NAO)
ignorados (pulo)  : 14
respostas NAO     : 1
agua total        : 10.000 ml
pedal total       : 40 min em 1 sessao
```

`Pedalar (Compromisso)` **nao** vira evento, so check-in. Se virasse, o
dashboard contaria dois pedais no dia 28/11.

## Fase 1 (no ar)

| Arquivo | O que faz |
|---|---|
| `src/index.ts` | Router: `/health`, `/tg`, `/api/*`, assets |
| `src/tg.ts` | Webhook: comandos, botões, claim, passo 2, ajuste do pedal |
| `src/api.ts` | `POST /api/events`, `PATCH /api/events/:id` (Bearer) |
| `src/dados.ts` | Todo o SQL; escrita idempotente e soft delete |
| `migrations/0002_agua_aditiva.sql` | `reminder.additive` e `pending_input` |

Comandos do bot: `/hoje`, `/teste agua`, `/teste pedal`, `/desfazer`, `/ajuda`.

Regras que valem a pena lembrar:

- **Água é aditiva.** Cada toque em 250 ou 500 grava um evento; a chave
  `tg:cb:{callback_query.id}` protege só contra reentrega do *mesmo* toque.
- **Pedal é exclusivo.** O claim (`answered_at is null`) impede que dois toques
  virem dois treinos. Se o batch falhar, o claim é devolvido.
- **Compromisso não é atividade.** O SIM do "vai pedalar?" só agenda o passo 2;
  quem grava pedal é a confirmação.
- **Primeiro `/start` vincula o chat.** Depois disso, mensagem de outro chat é
  ignorada em silêncio.

Teste local do webhook (sem token real, contra `wrangler dev`):

```powershell
python tools/teste_webhook_local.py
```

Ele simula `/start`, dois toques de água, o par compromisso/confirmação do
pedal, `/desfazer` e a API. Confere tudo por diferença no banco.

## Rodar sem Cloudflare

```powershell
npm install
python tools/gerar_assets.py
python tools/importar_csv.py
python tools/verificar.py        # tudo confere?
```

`verificar.py` e a rede de seguranca: ele prova que o schema aceita o import,
que rodar o import duas vezes nao duplica nada e que o soft delete funciona.

Testado de ponta a ponta no D1 local:

```
npm run db:migrate:local   -> 20 comandos, migration 0001_init.sql aplicada
npm run db:import:local    -> 41 eventos + 2 check-ins
npm run dev                -> GET /health = {ok:true, habitos:7, ...}
```

E a duvida sobre integridade referencial ficou respondida: o D1 **aplica** FK.
Um `insert` com `habit_id` inexistente falha com
`SQLITE_CONSTRAINT_FOREIGNKEY`, sem precisar de `PRAGMA foreign_keys`.

## Ligar no Cloudflare (uma vez)

Precisa de conta em <https://dash.cloudflare.com/sign-up> — e-mail e senha, sem
cartao.

```powershell
npx wrangler login
npx wrangler d1 create habitos      # copie o database_id para o wrangler.jsonc
npm run db:migrate:local
npm run db:import:local
npm run dev                         # http://localhost:8787/health
```

Depois, para publicar:

```powershell
npm run db:migrate:remote
npm run db:import:remote
npm run deploy
```

## Segredos

Nunca no `wrangler.jsonc`, nunca no git.

```powershell
function Novo-Segredo {
  $b = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Fill($b)
  [Convert]::ToHexString($b).ToLower()
}

npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
npx wrangler secret put APP_TOKEN
npx wrangler secret put COOKIE_KEY
```

Local: copie `.dev.vars.example` para `.dev.vars` e preencha.

## Decisoes que estao no schema

- **Um evento por fato.** Pedal grava `bike_min` e `bike_km` com o mesmo
  `session_id`; o dashboard conta treinos com `count(distinct session_id)`.
- **Soft delete.** `deleted_at` em vez de `DELETE`; indices de leitura sao
  parciais (`where deleted_at is null`).
- **Origem por catalogo.** `source` e tabela, nao `CHECK`. Origem nova = um
  `INSERT`.
- **Compromisso != atividade.** `checkin` guarda a pergunta; `event` guarda o
  fato consumado.
- **Idempotencia.** `event.idempotency_key` e `UNIQUE`; o import usa
  `imp:{data}:{hora}:{habito}`, entao reexecutar e seguro.

## Fases 2 e 3 (no ar)

- Resposta por texto, `+30` (máx. 2), `/lembretes`, `/habito` e `/semana`.
- Resumo de domingo em `settings.report_slot`, deduplicado em `relatorio_semanal`.
- PWA em `/`: login por cookie HttpOnly, abas Hoje/Semana/Lembretes, manifest e
  service worker. O token nunca vai para o localStorage.
- Cron `*/10 * * * *` (UTC): lembretes na hora cheia + reenvio dos `+30`.

## Proximas fases

1. `/stats` + heatmap + gráfico por hora
2. Fila offline do PWA e edição de registro
3. Export semanal para o Sheets

O passo a passo atualizado fica em `RETOMADA.md`.
