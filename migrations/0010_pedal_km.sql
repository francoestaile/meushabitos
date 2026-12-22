-- Converte o habito Pedal para registro livre apenas em km (sem 40 min / 10 km fixos).
-- Desativa o antigo pai `bike_min` (preservando historico em min separado) e
-- promove `bike_km` para habito independente `Pedal` com unidade `km`.

UPDATE habit
   SET active = 0,
       alias = NULL
 WHERE id = 'bike_min';

UPDATE habit
   SET label = 'Pedal',
       unit = 'km',
       default_value = NULL,
       parent_id = NULL,
       active = 1,
       alias = 'pedalar',
       emoji = '🚴'
 WHERE id = 'bike_km';

-- Desativa lembrete antigo de compromisso (40 min / 10 km) e remove qualquer
-- residuo de lembrete as 01:00 ligado ao Pedal.
UPDATE reminder
   SET active = 0
 WHERE id = 'bike-11' OR habit_id = 'bike_min';

DELETE FROM reminder
 WHERE habit_id IN ('bike_min', 'bike_km')
   AND slot = '01:00';
