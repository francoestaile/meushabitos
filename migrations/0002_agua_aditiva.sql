-- =============================================================================
-- 0002 — água aditiva + entrada pendente (ajuste do pedal)
--
-- `additive = 1` marca o check-in que aceita vários toques no mesmo lembrete.
-- Água é assim: 250 + 250 no mesmo minuto é legítimo. Pedal não: um toque
-- registra o treino e os seguintes são recusados como duplicata.
--
-- `pending_input` guarda o estado de "me manda os números" do ajuste do pedal.
-- Fica no banco de propósito: estado em memória foi o bug nº 2 do app antigo.
-- =============================================================================

ALTER TABLE reminder ADD COLUMN additive INTEGER NOT NULL DEFAULT 0;

UPDATE reminder SET additive = 1 WHERE habit_id = 'water';

CREATE TABLE pending_input (
  chat_id    TEXT PRIMARY KEY,
  checkin_id TEXT NOT NULL REFERENCES checkin(id),
  kind       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
