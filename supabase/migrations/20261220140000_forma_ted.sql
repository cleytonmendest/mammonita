-- Forma "TED ou depósito", só da entrada (issue #29). Fica numa migração
-- própria porque o valor novo de um enum só pode ser usado depois que a
-- transação que o criou termina: quem o usa é 20261220140100_forma_da_entrada.

alter type public.forma_pagamento add value 'ted' after 'pix';
