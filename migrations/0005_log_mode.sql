-- 0005: modo de registro por série (log_mode) e presets de repetição.
-- log_mode: 'value' (padrão, atual) | 'set' (cada evento = 1 série; value = repetições)
-- rep_presets: JSON array de números, ex: [10,12,15,20] (usado em log_mode=set)

ALTER TABLE habit ADD COLUMN log_mode TEXT NOT NULL DEFAULT 'value';
ALTER TABLE habit ADD COLUMN rep_presets TEXT NOT NULL DEFAULT '[]';

-- Halteres: corrigir para modo por série, meta semanal por dias (mín. 3 dias/semana).
UPDATE habit
   SET log_mode = 'set',
       unit = 'repetições',
       default_value = 20,
       rep_presets = '[10,12,15,20]',
       target_mode = 'days',
       target_period = 'week',
       target_value = 3
 WHERE id = 'hb_X8HGQXQ9DNRQ';
