-- =============================================================================
-- 0009 - acompanhamento de peso (habito do tipo "medida")
--
-- `kind`:
--   'acumulo' (padrao) = comportamento de todos os habitos existentes:
--                         valores somam no dia/semana (ml, min, km, paginas).
--   'medida'           = leituras pontuais que NUNCA sao somadas (peso em kg).
--                         A ultima leitura do dia e a que vale.
--
-- `weigh_weekday`: dia sugerido para se pesar (1=segunda ... 7=domingo,
-- null = sem dia fixo). O peso-alvo opcional reusa `target_value`.
-- =============================================================================

alter table habit add column kind text not null default 'acumulo';
alter table habit add column weigh_weekday integer;
