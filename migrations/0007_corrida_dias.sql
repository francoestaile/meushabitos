-- Corrida passa a contar dias distintos na semana: 3 dias/semana.
-- Varios registros no mesmo dia (manha/tarde, GPS retomado) contam 1 dia;
-- a quilometragem do dia continua somando normalmente.
update habit
   set target_value = 3,
       target_period = 'week',
       target_mode = 'days'
 where id = 'run_min';
