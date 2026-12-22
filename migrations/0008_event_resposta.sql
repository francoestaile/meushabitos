-- Marca a resposta das perguntas sim/nao no proprio evento.
-- O CHECK (value > 0) da tabela permanece: o "Nao" grava value 1 com
-- resposta = 'nao' (o "Sim" fica com resposta nula, como sempre foi).
alter table event add column resposta text;
