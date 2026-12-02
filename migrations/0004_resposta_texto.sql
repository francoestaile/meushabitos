-- =============================================================================
-- 0004 — resposta por texto (e por botao) com janela de validade.
--
-- Duas ideias:
--   1. `checkin_message` liga QUALQUER mensagem do bot a um check-in. E o que
--      permite responder à mensagem do lembrete (quick reply do Android /
--      relogio) e saber de qual lembrete se trata.
--   2. A resposta so vale enquanto o lembrete esta ativo. A janela vem de
--      `habit.reply_window_minutes` (60 min por padrao) e e cortada pelo
--      proximo check-in enviado do mesmo habito.
--
-- `snoozes` e `last_snooze_key` guardam o "+30" sem estado em RAM:
--   * no maximo 2 adiamentos por check-in;
--   * o mesmo update reentregue nao adia duas vezes.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Janela configuravel por habito. 60 min e o valor aprovado; muda por SQL
--    (ou por /habito janela no futuro), sem deploy.
-- -----------------------------------------------------------------------------
ALTER TABLE habit ADD COLUMN reply_window_minutes INTEGER NOT NULL DEFAULT 60;

-- -----------------------------------------------------------------------------
-- 2. Mensagens do bot -> check-in.
--
-- `chat_id` + `message_id` e a chave que o Telegram usa. O backfill cobre os
-- lembretes ja enviados antes desta migracao.
-- -----------------------------------------------------------------------------
CREATE TABLE checkin_message (
  chat_id    TEXT NOT NULL,
  message_id INTEGER NOT NULL,
  checkin_id TEXT NOT NULL REFERENCES checkin(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER)),
  PRIMARY KEY (chat_id, message_id)
);

CREATE INDEX idx_checkin_message_checkin ON checkin_message(checkin_id);

INSERT OR IGNORE INTO checkin_message (chat_id, message_id, checkin_id, created_at)
SELECT s.tg_chat_id, c.tg_message_id, c.id, coalesce(c.sent_at, c.created_at)
  FROM checkin c
  JOIN settings s ON s.id = 1
 WHERE s.tg_chat_id IS NOT NULL
   AND c.tg_message_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 3. Adiamento (+30) no proprio check-in.
-- -----------------------------------------------------------------------------
ALTER TABLE checkin ADD COLUMN snoozes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE checkin ADD COLUMN last_snooze_key TEXT;
