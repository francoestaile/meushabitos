-- =============================================================================
-- 0006 — treinos monitorados pelo GPS do PWA (corrida / caminhada)
--
-- Cada linha e uma sessao concluida no botao "Finalizar". Os pontos ficam em
-- JSON no formato [[lat, lng, epoch_seg], ...], ja filtrados no cliente
-- (accuracy <= 30 m e deslocamento >= 3 m).
--
-- A distancia e o ritmo sao calculados no Worker a partir dos pontos; os
-- campos gravados existem para o heatmap/lista nao precisarem reabrir o JSON.
-- =============================================================================

CREATE TABLE treino (
  id                    TEXT PRIMARY KEY,
  local_date            TEXT NOT NULL,          -- 'YYYY-MM-DD' em America/Sao_Paulo
  started_at            INTEGER NOT NULL,       -- epoch em segundos
  ended_at              INTEGER NOT NULL,       -- epoch em segundos
  duration_sec          INTEGER NOT NULL,
  distance_m            REAL NOT NULL,
  avg_pace_sec_per_km   REAL,                   -- null quando a distancia e minima
  coords                TEXT NOT NULL,          -- JSON [[lat, lng, t], ...]
  created_at            INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX idx_treino_local_date ON treino(local_date);
