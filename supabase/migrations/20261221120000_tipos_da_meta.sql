-- Guardar e tirar dinheiro de uma meta (issue #42). Fica numa migração própria
-- porque o valor novo de um enum só pode ser usado depois que a transação que o
-- criou termina: quem os usa é 20261221120100_metas.

alter type public.tipo_movimento add value 'guardar_meta';
alter type public.tipo_movimento add value 'tirar_meta';
