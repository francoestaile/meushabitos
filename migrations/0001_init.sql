-- =============================================================================
-- habitos-cloud — schema inicial (D1 / SQLite)
-- Aplicar:  npx wrangler d1 migrations apply habitos --local
--           npx wrangler d1 migrations apply habitos --remote
--
-- Convencoes:
--   * timestampos em epoch UTC (INTEGER), exceto local_date (TEXT 'YYYY-MM-DD')
--   * local_date / local_hour sao calculados no Worker em America/Sao_Paulo
--   * exclusao sempre por soft delete (deleted_at), nunca DELETE
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Catalogo de origens: adicionar origem nova = INSERT, nunca migracao.
-- -----------------------------------------------------------------------------
CREATE TABLE source (
  id   TEXT PRIMARY KEY,
  note TEXT
);

INSERT OR IGNORE INTO source (id, note) VALUES
  ('telegram', 'bot do Telegram'),
  ('pwa',      'app web instalado'),
  ('pc',       'script Python antigo'),
  ('import',   'historico_habitos.csv');

-- -----------------------------------------------------------------------------
-- Habitos. `group_id` marca habitos gravados juntos na mesma sessao:
-- uma pedalada grava bike_min + bike_km com o mesmo session_id.
-- -----------------------------------------------------------------------------
CREATE TABLE habit (
  id            TEXT PRIMARY KEY,
  label         TEXT NOT NULL,
  unit          TEXT NOT NULL,
  default_value REAL,
  target_daily  REAL,
  group_id      TEXT,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  active        INTEGER NOT NULL DEFAULT 1
);

INSERT OR IGNORE INTO habit (id, label, unit, default_value, target_daily, group_id, sort_order, active) VALUES
  ('water',         'Água',            'ml',    250, 2500, NULL,   10, 1),
  ('bike_min',      'Pedal (min)',     'min',   40,  NULL, 'bike', 20, 1),
  ('bike_km',       'Pedal (km)',      'km',    10,  NULL, 'bike', 21, 1),
  ('run_min',       'Corrida (min)',   'min',   50,  NULL, 'run',  30, 1),
  ('run_km',        'Corrida (km)',    'km',     5,  NULL, 'run',  31, 1),
  ('meditation_min','Meditação',       'min',   10,  NULL, NULL,   40, 1),
  ('reading_pages', 'Leitura',         'páginas',10,  NULL, NULL,   50, 1);

-- -----------------------------------------------------------------------------
-- Fatos. Uma linha por registro; append-only (soft delete).
-- -----------------------------------------------------------------------------
CREATE TABLE event (
  id              TEXT PRIMARY KEY,
  habit_id        TEXT NOT NULL REFERENCES habit(id),
  value           REAL NOT NULL CHECK (value > 0),
  occurred_at     INTEGER NOT NULL,
  local_date      TEXT NOT NULL,
  local_hour      INTEGER NOT NULL,
  session_id      TEXT,
  source_id       TEXT NOT NULL REFERENCES source(id),
  idempotency_key TEXT NOT NULL UNIQUE,
  note            TEXT,
  created_at      INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER)),
  deleted_at      INTEGER
);

CREATE INDEX idx_event_dia    ON event(local_date, habit_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_event_sessao ON event(session_id)           WHERE session_id IS NOT NULL;
CREATE INDEX idx_event_ts     ON event(occurred_at)          WHERE deleted_at IS NULL;

-- -----------------------------------------------------------------------------
-- Regras de lembrete. O cron le esta tabela a cada hora cheia.
-- -----------------------------------------------------------------------------
CREATE TABLE reminder (
  id                TEXT PRIMARY KEY,
  habit_id          TEXT NOT NULL REFERENCES habit(id),
  prompt            TEXT NOT NULL,
  slot              TEXT NOT NULL,
  weekdays          TEXT NOT NULL DEFAULT '1234567',
  kind              TEXT NOT NULL DEFAULT 'simple',
  follow_up_minutes INTEGER,
  cooldown_minutes  INTEGER NOT NULL DEFAULT 45,
  max_skips         INTEGER NOT NULL DEFAULT 2,
  active            INTEGER NOT NULL DEFAULT 1
);

CREATE UNIQUE INDEX idx_reminder_slot ON reminder(habit_id, slot);

-- Agua: 12 slots, 09:00..20:00. Cooldown de 45 min (ultimo slot sempre envia).
INSERT OR IGNORE INTO reminder
  (id, habit_id, prompt, slot, weekdays, kind, follow_up_minutes, cooldown_minutes, max_skips)
VALUES
  ('water-09', 'water', 'Um gole de água agora? (250 ml)', '09:00', '1234567', 'simple', NULL, 45, 2),
  ('water-10', 'water', 'Um gole de água agora? (250 ml)', '10:00', '1234567', 'simple', NULL, 45, 2),
  ('water-11', 'water', 'Um gole de água agora? (250 ml)', '11:00', '1234567', 'simple', NULL, 45, 2),
  ('water-12', 'water', 'Um gole de água agora? (250 ml)', '12:00', '1234567', 'simple', NULL, 45, 2),
  ('water-13', 'water', 'Um gole de água agora? (250 ml)', '13:00', '1234567', 'simple', NULL, 45, 2),
  ('water-14', 'water', 'Um gole de água agora? (250 ml)', '14:00', '1234567', 'simple', NULL, 45, 2),
  ('water-15', 'water', 'Um gole de água agora? (250 ml)', '15:00', '1234567', 'simple', NULL, 45, 2),
  ('water-16', 'water', 'Um gole de água agora? (250 ml)', '16:00', '1234567', 'simple', NULL, 45, 2),
  ('water-17', 'water', 'Um gole de água agora? (250 ml)', '17:00', '1234567', 'simple', NULL, 45, 2),
  ('water-18', 'water', 'Um gole de água agora? (250 ml)', '18:00', '1234567', 'simple', NULL, 45, 2),
  ('water-19', 'water', 'Um gole de água agora? (250 ml)', '19:00', '1234567', 'simple', NULL, 45, 2),
  ('water-20', 'water', 'Um gole de água agora? (250 ml)', '20:00', '1234567', 'simple', NULL, 45, 2);

-- Pedal: pergunta de compromisso as 11:00; passo 2 chega 60 min depois.
-- Cooldown 0 porque existe um slot por dia.
INSERT OR IGNORE INTO reminder
  (id, habit_id, prompt, slot, weekdays, kind, follow_up_minutes, cooldown_minutes, max_skips)
VALUES
  ('bike-11', 'bike_min', 'E aí, vai pedalar hoje?', '11:00', '1234567', 'commitment', 60, 0, 0);

-- -----------------------------------------------------------------------------
-- Check-ins: cada mensagem enviada com botoes, e as respostas.
-- `answered_at IS NULL` e a trava contra toque duplo.
-- -----------------------------------------------------------------------------
CREATE TABLE checkin (
  id            TEXT PRIMARY KEY,
  reminder_id   TEXT REFERENCES reminder(id),
  habit_id      TEXT NOT NULL REFERENCES habit(id),
  local_date    TEXT NOT NULL,
  slot          TEXT,
  step          INTEGER NOT NULL DEFAULT 1,
  parent_id     TEXT REFERENCES checkin(id),
  due_at        INTEGER NOT NULL,
  sent_at       INTEGER,
  tg_message_id INTEGER,
  answer        TEXT,
  answered_at   INTEGER,
  answered_via  TEXT REFERENCES source(id),
  created_at    INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER))
);

CREATE UNIQUE INDEX idx_checkin_slot
  ON checkin(habit_id, local_date, slot, step) WHERE slot IS NOT NULL;

-- Fila do passo 2 (o "Pedalou?" que volta 60 min depois).
CREATE INDEX idx_checkin_fila
  ON checkin(due_at) WHERE sent_at IS NULL AND answer IS NULL;

-- -----------------------------------------------------------------------------
-- Trilha dos lembretes: enviado, pulado ou falhou. Sem isso, "por que nao
-- recebi?" nao tem resposta.
-- -----------------------------------------------------------------------------
CREATE TABLE reminder_log (
  id          TEXT PRIMARY KEY,
  reminder_id TEXT NOT NULL REFERENCES reminder(id),
  local_date  TEXT NOT NULL,
  slot        TEXT NOT NULL,
  status      TEXT NOT NULL,
  reason      TEXT,
  gap_minutes INTEGER,
  created_at  INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER))
);

CREATE UNIQUE INDEX idx_log_slot ON reminder_log(reminder_id, local_date, slot);

-- -----------------------------------------------------------------------------
-- Configuracao (linha unica).
-- -----------------------------------------------------------------------------
CREATE TABLE settings (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  timezone   TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
  tg_chat_id TEXT
);

INSERT OR IGNORE INTO settings (id, timezone, tg_chat_id)
VALUES (1, 'America/Sao_Paulo', NULL);
