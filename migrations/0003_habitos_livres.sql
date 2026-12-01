-- =============================================================================
-- 0003 — habitos livres: alias, grupos por parent, metas por periodo,
--        entrada pendente generalizada e resumo semanal.
--
-- Ideia central: `habit` passa a carregar tudo que o app precisa saber para
-- registrar e medir um habito sem codigo novo. Nada aqui muda `event`: o
-- modelo de fatos ja atende registro livre, par (km+min) e check-in.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Habito: como ele aparece e como ele e medido.
--
-- `parent_id` substitui `group_id` na leitura: `run_min` e o habito do menu,
-- `run_km` e filho dele. `group_id` fica no banco por enquanto (coluna morta)
-- e sai numa limpeza futura, para esta migracao nao depender de DROP COLUMN.
-- -----------------------------------------------------------------------------
ALTER TABLE habit ADD COLUMN alias         TEXT;
ALTER TABLE habit ADD COLUMN emoji         TEXT;
ALTER TABLE habit ADD COLUMN parent_id     TEXT REFERENCES habit(id);
ALTER TABLE habit ADD COLUMN target_value  REAL;
ALTER TABLE habit ADD COLUMN target_period TEXT;  -- 'day' | 'week'
ALTER TABLE habit ADD COLUMN target_mode   TEXT;  -- 'sum' | 'sessions'

CREATE UNIQUE INDEX idx_habit_alias ON habit(alias) WHERE alias IS NOT NULL;
CREATE INDEX idx_habit_parent ON habit(parent_id) WHERE parent_id IS NOT NULL;

-- Corrida e pedal sao pares: minutos no habito pai, km no filho.
UPDATE habit SET parent_id = 'run_min'  WHERE id = 'run_km';
UPDATE habit SET parent_id = 'bike_min' WHERE id = 'bike_km';

-- Atalhos do Telegram. O alias e unico e so existe no habito que aparece
-- no menu; filhos de par nao tem alias.
UPDATE habit SET alias = 'agua',    emoji = '💧' WHERE id = 'water';
UPDATE habit SET alias = 'pedalar', emoji = '🚴' WHERE id = 'bike_min';
UPDATE habit SET alias = 'correr',  emoji = '🏃' WHERE id = 'run_min';
UPDATE habit SET alias = 'meditar', emoji = '🧘' WHERE id = 'meditation_min';
UPDATE habit SET alias = 'ler',     emoji = '📖' WHERE id = 'reading_pages';

-- -----------------------------------------------------------------------------
-- 2. Metas: de `target_daily` para (valor, periodo, modo).
--
--   sum      -> soma os valores do periodo (ml, paginas)
--   sessions -> conta sessoes distintas (treinos), ignorando se o dia teve
--               um ou dois eventos do mesmo par
--
-- `target_daily` continua no banco, mas o codigo novo nao le mais.
-- -----------------------------------------------------------------------------
UPDATE habit
   SET target_value  = target_daily,
       target_period = 'day',
       target_mode   = 'sum'
 WHERE target_daily IS NOT NULL;

UPDATE habit SET target_value = 3,  target_period = 'week', target_mode = 'sessions'
 WHERE id = 'run_min';
UPDATE habit SET target_value = 20, target_period = 'day',  target_mode = 'sum'
 WHERE id = 'reading_pages';

-- -----------------------------------------------------------------------------
-- 3. pending_input deixa de depender de um check-in.
--
-- Antes: chat -> check-in do pedal esperando "min km".
-- Agora: chat -> qualquer fluxo esperando texto (valor livre, ajuste do pedal,
-- assistente de habito novo). SQLite nao remove NOT NULL, entao recria.
-- -----------------------------------------------------------------------------
CREATE TABLE pending_input_novo (
  chat_id    TEXT PRIMARY KEY,
  checkin_id TEXT REFERENCES checkin(id),
  habit_id   TEXT REFERENCES habit(id),
  kind       TEXT NOT NULL,
  step       TEXT,
  payload    TEXT,
  created_at INTEGER NOT NULL
);

INSERT INTO pending_input_novo (chat_id, checkin_id, habit_id, kind, step, payload, created_at)
SELECT chat_id, checkin_id, NULL, kind, NULL, NULL, created_at FROM pending_input;

DROP TABLE pending_input;
ALTER TABLE pending_input_novo RENAME TO pending_input;

-- -----------------------------------------------------------------------------
-- 4. Resumo semanal: uma linha por semana ISO enviada, para o cron de domingo
--    nao repetir o resumo se rodar duas vezes.
-- -----------------------------------------------------------------------------
CREATE TABLE relatorio_semanal (
  semana     TEXT PRIMARY KEY,  -- ISO, ex: '2026-W49'
  local_date TEXT NOT NULL,     -- domingo de referencia
  sent_at    INTEGER NOT NULL,
  resumo     TEXT
);

-- -----------------------------------------------------------------------------
-- 5. Horario do resumo configuravel. O dia continua domingo; so a hora muda.
--    O cron (fase 2) le este valor a cada hora e so envia quando bate.
-- -----------------------------------------------------------------------------
ALTER TABLE settings ADD COLUMN report_slot TEXT NOT NULL DEFAULT '22:00';
