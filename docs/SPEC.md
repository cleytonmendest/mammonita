# Spec: app de controle de gastos pessoal

Documento de decisões. Tudo aqui foi discutido e aprovado pelo dono do projeto. O que ainda não foi decidido está na seção "Em aberto" e não deve ser decidido sem perguntar.

## Objetivo

Centralizar os gastos e entradas de todas as contas e cartões num app (web e celular), alimentado principalmente pelas notificações financeiras do celular Android, com um servidor MCP para que a IA de cada usuário (o Claude do dono ou outra ferramenta com MCP) lance, audite e ajude em análises e planejamento financeiro.

Não é produto. Não será vendido nem lançado.

## Fora de escopo

- Pagamento parcial de fatura. A fatura é sempre paga inteira.
- Uso de API paga de IA. Cada usuário usa a assinatura da própria ferramenta de IA, via MCP.

## Usuários

- Inicialmente, só o dono.
- No futuro, talvez familiares, cada um vendo apenas os próprios dados. Cada um pode conectar a própria IA, que também só alcança os dados dele (decidido em 2026-12-19).
- Por isso, todo registro tem dono desde o primeiro dia, com permissões por usuário no banco.

## Glossário

- **Instituição:** banco ou emissor (Itaú, Nubank, iFood Benefícios...). Cadastrável pelo usuário.
- **App de origem:** pacote Android que gera notificações (app de um banco ou Google Wallet). Cadastrável e ligado a uma instituição, exceto o Google Wallet, que serve vários cartões.
- **Conta:** onde o dinheiro está. Tem saldo. Tipos: corrente, poupança, dinheiro. A corrente pode ter cheque especial.
- **Cartão:** cartão de crédito. Não tem saldo: tem faturas, pagas por uma conta corrente (vazio = a padrão), e pode ter limite. Fica em cadastro próprio, separado das contas.
- **Conta padrão:** a conta corrente centralizadora escolhida pelo usuário (hoje, Nubank). No banco, `conta_principal`.
- **Cheque especial:** valor que a conta corrente pode ficar negativa. O disponível da conta é o saldo mais o cheque especial.
- **Saldo inicial:** o saldo da conta no dia do cadastro. É um ajuste marcado como saldo inicial, e muda na tela da conta.
- **Despesa:** o que foi gasto ou o que se deve. É um movimento de saída. Alimenta o orçamento.
- **Movimento:** todo lançamento de dinheiro, numa tabela só. Tipos: saída (a despesa), entrada, transferência, pagamento de fatura, estorno, ajuste, guardar na meta e tirar da meta. O que entra ou sai de uma conta alimenta o fluxo de caixa, menos o dinheiro das metas.
- **Meta:** um objetivo com valor alvo e, se quiser, um prazo (reserva, quitar dívida, juntar para uma compra). Não é de nenhuma conta nem de nenhum banco: o dinheiro guardado nela fica fora do saldo das contas.
- **Compra planejada:** um item que se quer comprar, com o preço e, se quiser, prazo e prioridade. A lista de compras diz em que mês ele cabe, à vista ou parcelado.
- **Fatura:** agrupamento das despesas de crédito de um cartão. O mês de referência é o mês do vencimento.
- **Parcelamento:** compra parcelada. Gera uma despesa por parcela, e as parcelas da mesma compra ficam ligadas entre si.
- **Conta fixa:** compromisso recorrente, de saída (aluguel, escola) ou de entrada (salário, benefícios).
- **Notificação:** texto recebido do celular. Passa pela caixa de entrada antes de virar qualquer coisa.
- **Final do cartão:** os 4 últimos dígitos de um cartão (físico, virtual ou adicional). Nunca o número completo. Todos ficam numa lista no cadastro do cartão.
- **Dispositivo:** celular pareado que envia as notificações.
- **Histórico:** registro de toda escrita no banco, com o antes, o depois, quem fez e o motivo.

## Regras de negócio

### Despesa, fatura e movimento

1. Despesa, estorno, pagamento de fatura, entrada, transferência e ajuste são movimentos, numa tabela só, e o tipo diz o que cada um é. A despesa é o movimento de saída: no débito, Pix, dinheiro ou boleto pago, ela mesma tira o dinheiro da conta. No crédito, ela fica na fatura e não mexe em conta: o dinheiro só sai quando a fatura é paga.
2. Formas de pagamento de uma despesa: débito, Pix, boleto, crédito, dinheiro ou nenhuma. A entrada tem as próprias formas, de recebimento (regra 21).
3. Uma despesa pode ser livre (forma "nenhuma") e receber a forma de pagamento depois. A despesa livre sempre abate da conta padrão, porque quase sempre é uma compra no débito que não foi lançada: nasce `paga` e sai da conta padrão do momento.
4. Estados de uma despesa:
   - `prevista`: gerada por conta fixa, ainda não aconteceu
   - `a_pagar`: valor conhecido, ainda não paga
   - `na_fatura`: feita no crédito, a fatura ainda não foi paga
   - `paga` (no banco, `realizada`, o mesmo estado da entrada recebida e da transferência feita)
5. Débito, Pix e dinheiro: a despesa já nasce `paga` e tira o valor da conta. No dinheiro, sai da conta do tipo `dinheiro`; nas outras formas, de uma conta corrente. A poupança nunca é forma de pagamento (regra 36).
   - Boleto: nasce `a_pagar` e passa a `paga` quando é pago, saindo da conta que pagou na data do pagamento. A data da compra continua guardada. Se a notificação já disser que o boleto foi pago, nasce `paga`.
   - Saque no caixa eletrônico é transferência da corrente para a conta do tipo `dinheiro` (regra 23).
6. Crédito: a despesa entra na fatura do cartão conforme a data de fechamento e fica `na_fatura`. Quando a fatura é paga, todas as despesas dela passam para `paga`.
   - Compra feita antes da data de fechamento entra na fatura que fecha nessa data. A partir dela, inclusive no próprio dia, vai para a próxima. Vale para compra à vista e para a parcela 1.
   - Vale a data real de cada fatura, porque o banco muda o fechamento em feriado e fim de semana. Se o banco fizer diferente, a despesa pode ser movida de fatura, e a mudança fica registrada.
7. O pagamento da fatura é um movimento do tipo pagamento de fatura, nunca uma despesa nova: a compra conta no orçamento, e o pagamento, no saldo e no fluxo de caixa. Isso evita contar a mesma compra duas vezes.
8. Estados da fatura: `aberta`, `fechada`, `paga`. Não existe pagamento parcial. Fatura paga pode ser editada, para corrigir lançamento errado, e o pagamento dela acompanha o novo total.

### Conta padrão

9. O usuário marca uma conta corrente como padrão. Ela não se desmarca: para trocar, marca-se outra.
10. Por padrão, faturas e contas fixas são pagas pela conta padrão.
11. Cada cartão e cada conta fixa pode apontar para outra conta pagadora. O padrão continua sendo a conta padrão.
12. Se a conta padrão mudar, tudo que segue o padrão passa a usar a nova.

### Duas visões do mesmo dinheiro

13. **Orçamento** (por categoria): usa a data da compra da despesa. Exceção: no crédito, à vista ou parcelado, a despesa conta no mês de vencimento da fatura, que é quando ela é paga. A data da compra continua guardada.
   - Ex.: cartão que fecha dia 25 e vence dia 5. Compra em 20/12 entra na fatura que vence em 05/01 e conta em janeiro. Compra em 28/12 entra na fatura que vence em 05/02 e conta em fevereiro.
   - O mês da fatura é o do vencimento previsto pelo dia do cartão. Se o banco adiar o vencimento para o mês seguinte, a fatura continua no mês original.
   - Contam a despesa paga, a pagar e na fatura. O estorno desconta no mês em que ele cai, pela mesma regra (no crédito, a fatura em que entrou), e não no mês da compra original.
   - A prevista de conta fixa aparece à parte, como previsto, fora do gasto.
14. **Fluxo de caixa**: usa a data em que o dinheiro sai ou entra de fato: a do movimento, ou a do pagamento no boleto pago. A compra no crédito fica de fora, e entra o pagamento da fatura.
   - Entradas, saídas (com o pagamento de fatura) e estornos aparecem à parte, e o resultado do mês é entradas mais estornos menos saídas. Transferência e ajuste ficam de fora.

### Parcelado

15. Cada parcela é uma despesa na fatura em que cai e conta no orçamento do mês de vencimento dessa fatura (regra 13). Todas as parcelas são criadas na hora da compra, já nas faturas dos meses seguintes, para a projeção enxergar o que vem.
16. As parcelas da mesma compra ficam ligadas por um identificador comum e guardam o número de parcelas. O valor total é a soma delas, para análises (ex.: "quanto decidi gastar em compras parceladas este ano"). Editar muda a compra inteira ou uma parcela só.

### Contas fixas

17. Uma conta fixa de saída gera, todo mês, uma despesa `prevista`.
18. Uma conta fixa de entrada gera, todo mês, uma entrada prevista.
   - As previstas existem do mês atual até 11 meses à frente (12 meses), com o valor estimado e a data de vencimento de cada mês. Vencimento no dia 31 cai no último dia dos meses mais curtos.
   - Ao cadastrar, os 12 meses nascem na hora. Se o vencimento do mês atual já passou, o cadastro pergunta "Começa neste mês ou no próximo?": no próximo, o mês atual fica de fora; neste, a prevista dele nasce já atrasada. Sem a escolha (pela IA ou ao reativar), começa no próximo (decidido em 2026-12-20, issue #28).
   - Uma rotina diária do banco, às 3h de Brasília, mantém a janela: em geral, só gera o mês que entra no fim dela.
   - A conta fixa pode ter um último mês ("Termina em"). Depois dele, não nascem previstas. Mudar o último mês apaga as previstas pendentes que passam dele ou gera as que faltam até ele.
   - Mudar ou apagar a prevista de um mês pergunta até onde vale, como no Google Agenda: só este mês, este e os próximos, ou todos. O que já foi confirmado nunca muda nem some por aqui.
   - Mudar só este mês muda o valor, o dia, a forma, a conta ou a categoria daquele mês. O nome é da conta fixa inteira.
   - Mudar este e os próximos muda a conta fixa e as previstas pendentes daquele mês em diante; mudar todos, a conta fixa e todas as pendentes. Editar a conta fixa pelo cadastro é o mesmo que todos.
   - Nos dois, e no cadastro, vale só o campo que você mudou: ele passa para todos os meses que a mudança alcança, mesmo os mudados só naquele mês. O resto de cada mês fica como está. Ex.: com março mudado para o dia 25, mudar o valor em todos muda o valor de março, e o dia 25 fica; mudar só o último mês não mexe em valor nem dia.
   - Apagar só este mês apaga a prevista do mês, e ela não volta, nem com edições depois.
   - Apagar este e os próximos faz a conta fixa terminar no mês anterior e apaga as previstas pendentes daquele mês em diante.
   - Apagar todos apaga as previstas pendentes e desativa a conta fixa; se ela nunca teve lançamento confirmado, ela é excluída.
   - Saída ou entrada não muda depois de criada.
   - Desativar para de gerar e apaga as previstas pendentes; reativar gera de novo a partir deste mês. Excluir só vale para conta fixa que nunca teve lançamento confirmado; se teve, desative.
19. Quando o lançamento real chega, ele é casado com o previsto: a própria prevista vira o lançamento real.
   - Confirmar, em qualquer mês, abre o lançamento preenchido com os dados da prevista e a data de hoje. A prevista segue a regra da forma de pagamento: débito e Pix nascem pagos, crédito vai para a fatura, boleto fica a pagar (ou pago, com a data). A entrada vira entrada realizada.
   - Depois de confirmado, é um lançamento comum: edita-se ou exclui-se em Despesas ou Movimentos e continua ligado à conta fixa e ao mês. Excluí-lo não traz a prevista de volta.
   - "Já lancei": quando a conta do mês já foi lançada solta, sem conta fixa, a prevista pendente daquele mês se liga a esse lançamento. A prevista sai e o lançamento passa a ser o do mês, do jeito que está (valor, data, conta e categoria não mudam). Vale um lançamento do mesmo mês, da mesma direção (despesa na saída, entrada na entrada), à vista e ainda sem conta fixa. Desfaz-se pelo histórico (decidido em 2026-12-20, issue #28).
20. Se o lançamento real não chegar até a data de vencimento, isso vira alerta.
   - A prevista vencida aparece como atrasada na tela de contas fixas e num aviso no painel. A prevista de um mês futuro não é alerta.
   - Saldos, fluxo de caixa, total do mês em Despesas, faturas e limite do cartão contam só o realizado. A prevista no crédito só entra na fatura e no limite depois de confirmada. Em Despesas e Movimentos, ela aparece marcada como prevista e fora do total, em qualquer mês.

### Entradas

21. Entradas são movimentos do tipo `entrada`, com categorias próprias, separadas das categorias de gasto (ex.: salário, benefícios, freela, reembolso, rendimentos).
   - A entrada tem forma de recebimento, opcional: Pix, TED ou depósito, ou dinheiro. Dinheiro entra só na conta de dinheiro; Pix e TED, numa conta do banco, poupança inclusive. Sem forma, vale qualquer conta. A conta fixa de entrada guarda a forma escolhida, e as previstas dela nascem com essa forma (decidido em 2026-12-20, issue #29).

### Estorno

22. Estorno abate a despesa original e, se ela foi no crédito, a fatura. Estorno não conta como entrada.
   - O estorno é um movimento próprio, do tipo estorno, com valor positivo e ligado à compra original. Isso permite estorno parcial e preserva o histórico.
   - No crédito, o estorno segue o banco: entra na fatura aberta na data do estorno, mesmo que a fatura da compra já tenha sido paga. No orçamento, conta pelo mês de vencimento dessa fatura.
   - No débito ou Pix, o próprio estorno devolve o dinheiro à conta: entra no fluxo de caixa, mas não conta como entrada.

### Transferências

23. Transferência entre contas do próprio usuário é um único movimento do tipo `transferencia`, com conta de origem e de destino. Não conta como gasto nem como entrada.
24. Se um valor sai de uma conta do usuário e entra em outra conta dele no mesmo dia, a auditoria marca como transferência.

### Benefícios (iFood Benefícios)

25. Benefícios são tratados como dinheiro real: limitado, mas dinheiro.
26. Cada saldo de benefício (alimentação, auxílio home office etc.) é uma conta corrente própria, porque o dinheiro de um não serve para o outro. Não existe tipo de conta nem forma de pagamento "benefício": a compra com o benefício é débito na conta dele.
   - A notificação do iFood não diz de qual saldo saiu a compra, e o cartão tem o mesmo final para todos. Se a instituição tem mais de uma conta corrente, a compra vai para dúvida, já com valor e estabelecimento lidos, e a auditoria escolhe o saldo. Com uma conta só, a compra entra direto nela.
   - O final do cartão do benefício fica nas contas dele (regra 32), o mesmo final em cada saldo. É por ele que o Google Wallet da compra acha o aviso do iFood.
27. O usuário sempre usa o benefício antes do dinheiro da conta. O planejamento deve considerar isso: um gasto compatível sai primeiro do saldo do benefício.

### Cadastros

28. Instituições, contas, cartões, apps de origem e categorias são cadastráveis pelo usuário. Banco ou cartão novo é só um cadastro, nunca uma mudança de código.

### Saldo e ajuste

29. O saldo de uma conta é a soma dos movimentos realizados. Não é guardado à parte.
   - No painel, o saldo é o de hoje. O total "Em contas" soma corrente e dinheiro, e a poupança fica num total à parte, para não parecer dinheiro de gastar. Conta arquivada só aparece se ainda tiver saldo.
   - Conta com saldo negativo vira aviso no painel, que diz se ela ainda está dentro do cheque especial (regra 37).
30. O saldo inicial é informado no cadastro da conta e entra como movimento do tipo `ajuste`, marcado como saldo inicial (um por conta).
   - Muda na tela da conta, nunca em Movimentos. O ajuste que já existe guarda a data; o novo leva a data do cadastro da conta. Zero apaga o ajuste.
   - Toda mudança fica no histórico e pode ser desfeita.
31. Ajuste de saldo é um movimento do tipo `ajuste`, com motivo obrigatório. Corrige o saldo sem contar como gasto nem como entrada.

### Finais de cartão

32. Cada cartão guarda seus finais numa lista no próprio cadastro (4 dígitos cada, nunca o número completo): físico, virtual e adicional, sem repetir no mesmo cartão. Todos caem no mesmo cartão. Os finais só dizem qual cartão foi usado: servem para reconhecer o cartão na notificação e para cruzar duplicatas com o app de origem. O mesmo final em dois cartões deixa a compra em dúvida.
   - O cartão que não é de crédito, como o de débito ou o de benefício, guarda os finais na conta corrente de onde o dinheiro sai, numa lista como a do cartão. Só a conta corrente tem finais: para mudar o tipo de uma conta com finais, apagam-se os finais antes. O cartão múltiplo (crédito e débito com o mesmo final) não precisa do final na conta: a regra 33 já leva o débito para a corrente do mesmo banco.
   - O mesmo final em mais de uma conta é aceito: é o caso dos saldos do iFood (regra 26). A compra no débito com ele fica em dúvida até a auditoria escolher o saldo. O cadastro avisa quando o final já está em outra conta e, se a outra é de outro banco, pede para conferir a digitação.
   - O final de uma conta arquivada fica fora da escolha, como o do cartão arquivado.
33. O que separa débito de crédito é a forma de pagamento que a notificação escreve, nunca o final. No crédito, a compra vai para o cartão do final. No débito, com o final de uma conta (regra 32), sai dela; com o final de um cartão, sai da conta corrente do mesmo banco; com um final que não está em nenhum cartão nem conta, vale a instituição do app que notificou, como numa notificação sem final: uma conta corrente lá, a compra entra nela; mais de uma, fica em dúvida.
   - No crédito, o final de uma conta não vale: a compra fica em dúvida, pedindo o final no cartão de crédito.

### Histórico

34. Toda escrita no banco, de qualquer autor (`regra`, `ia` ou `voce`), fica no histórico com o antes, o depois, o motivo e quando. Desfazer reaplica o "antes" e também fica registrado.
   - Uma operação é tudo o que uma ação gravou junto, e se desfaz junto: cada registro volta ao "antes", na ordem inversa. Desfazer um desfazer refaz.
   - Só desfaz se for seguro: nada do que a operação gravou mudou depois; nada feito depois se apoia nela (um estorno sobre a compra, uma compra ou um pagamento na fatura que ela criou); e a fatura ou a compra original para onde algo voltaria não mudou depois, nem outra parcela da mesma compra. Se não for seguro, a tela diz o que bloqueou.
   - As operações de antes da tabela única de movimentos, quando despesa, parcelamento e movimento eram tabelas separadas, continuam no histórico, mas não se desfazem por ele.
   - Não se desfaz pelo histórico o que a rotina automática gravou (a prevista se apaga em Contas fixas) nem o pareamento ou a revogação do celular.
   - Exceção: o sinal de vida do celular não entra no histórico quando só muda a hora do último contato.
35. O autor vem da autenticação, nunca de um parâmetro. Escrita da IA sem motivo é recusada. O MCP pede o motivo em toda ferramenta que escreve e o manda ao banco junto com a escrita; o Histórico guarda também o cliente OAuth.

### Contas e cartões

36. Tipos de conta: corrente, poupança e dinheiro.
   - Poupança não tem cheque especial e nunca é forma de pagamento: não recebe compra, não é a conta padrão, não paga fatura nem conta fixa de saída. O dinheiro só sai dela por transferência. Recebe entradas, entradas fixas e transferências.
   - Dinheiro não tem instituição.
37. Cheque especial: só na conta corrente, nunca negativo. O disponível da conta é o saldo mais o cheque especial.
38. Limite do cartão: opcional. O disponível é o limite menos o que está em fatura sem pagar, parcelas futuras incluídas. A bandeira também é opcional.
39. Os dias de fechamento e de vencimento do cartão decidem em que fatura cai cada compra. Mudar os dias vale para as faturas que ainda vão abrir; as que já existem guardam as próprias datas.
40. O tipo da conta pode mudar, exceto quando ela tem compras lançadas ou contas fixas, quando é a conta padrão ou quando paga a fatura de algum cartão (nesses dois casos, só pode continuar corrente).
   - Ao deixar de ser corrente, o cheque especial vai a zero. Ao virar dinheiro, a conta perde a instituição.
41. Conta e cartão se arquivam em vez de serem apagados. Arquivado sai das listas de escolha, mas o que já foi lançado continua aparecendo.
   - A conta padrão e a conta que paga a fatura de um cartão ativo não podem ser arquivadas.
   - Cartão arquivado continua em Faturas enquanto tiver fatura sem pagar.

### Metas (issue #42, decidido em 2026-12-21)

42. A meta nunca é ligada a uma conta ou a um banco: o que importa é quanto foi juntado, não onde o dinheiro está (a caixinha pode mudar de banco sem mexer na meta).
43. Guardar na meta (`guardar_meta`) tira o valor do saldo de uma conta e põe na meta; tirar da meta (`tirar_meta`) devolve para uma conta. O dinheiro guardado em metas fica fora do saldo das contas e do total "Em contas".
   - Guardar e tirar não têm categoria, não contam no orçamento e não são entrada nem saída do fluxo de caixa do mês. Em Movimentos aparecem como "Guardado na meta X" e "Tirado da meta X", e se editam ou excluem ali ou na meta.
   - Guardar e tirar aceitam qualquer conta, inclusive poupança e dinheiro, e não conferem o saldo da conta, como a transferência (decidido em 2026-12-21).
   - A meta nunca fica negativa: não se tira mais do que ela tem.
   - O ajuste da meta corrige o valor dela sem mexer em conta: tem a meta, não tem conta, e o motivo é obrigatório.
44. O guardado é a soma dos lançamentos da meta. O que falta é o alvo menos o guardado. Com prazo, o valor por mês é o que falta dividido pelos meses até o mês do prazo, contando o atual. O mês previsto vem do ritmo: a média do que entrou na meta nos últimos 3 meses.
45. O alvo pode mudar a qualquer hora, inclusive numa meta que já chegou nele: com o alvo maior, ela volta a ficar em andamento.
46. Concluir só guarda a data: o dinheiro fica na meta até ser tirado. Meta concluída não recebe mais dinheiro e pode ser reaberta. Só se exclui meta sem lançamentos; com lançamentos, conclui-se.

### Compras planejadas (issue #44, decidido em 2026-12-21)

47. Para a lista, a sobra do mês é entradas fixas menos faturas, contas fixas de saída e o gasto esperado do dia a dia. A lista olha do mês que vem até 11 meses à frente, onde as contas fixas têm previstas; o mês atual fica de fora, como em Próximos meses. A lista não muda o painel nem os Próximos meses.
48. O gasto esperado do dia a dia é a média de cada categoria nos últimos 3 meses completos. O primeiro mês com gasto só conta quando está completo, ou seja, quando há gasto fora do cartão até o dia 5 dele; senão fica de fora, porque quase sempre começa no meio. Até haver um mês completo, cada categoria conta o limite do Orçamento, e a sem limite conta zero. A lista e a página Próximos meses dizem qual base usaram. É a mesma conta no painel (primeiro mês completo e uso no painel decididos em 2026-12-23).
   - Gasto avulso (uma passagem, uma instalação) entra na média, porque todo mês aparece algum (decidido em 2026-12-23).
   - Contas fixas, parcelados e compras da lista ficam fora da média: as contas fixas e as parcelas já lançadas entram pelo valor certo de cada mês. O mês é o do Orçamento: o crédito conta no mês da fatura, e o estorno desconta.
   - Num mês à frente, o que já foi lançado nele (a compra no cartão que cai na fatura daquele mês) é parte da média: cada categoria conta a média menos o já lançado, nunca menos que zero.
49. Os itens pegam a sobra em ordem: os que têm prazo primeiro, pelo prazo; depois pela prioridade (alta, média, baixa); no empate, o cadastrado antes. Cada item gasta a sobra do mês em que cabe, e o próximo vê o que restou.
50. À vista quando o preço inteiro cabe na sobra de um mês, até o prazo. Parcelado no cartão só quando à vista não cabe:
   - comprado num mês, a primeira parcela cai no seguinte. A compra tem que ser até o prazo, e cada parcela tem que caber no mês dela;
   - o cartão é o de maior limite disponível que comporta o total (o cartão sem limite cadastrado serve quando nenhum comporta);
   - vale o primeiro mês possível e, nele, o menor número de parcelas, até o máximo do item. Quando o parcelado custa mais, a lista mostra a diferença.
51. O item pode apontar para uma meta, e o que ela já guardou desconta do preço. "Juntar numa meta" cria a meta com o nome, o preço e o prazo do item e liga os dois. Comprar não tira dinheiro da meta.
52. "Comprei" liga o item ao lançamento da compra (no parcelado, à parcela 1), e o dia vem dele; também dá para marcar como comprado sem lançamento. Se o lançamento for excluído, o item volta para a lista. Excluir a categoria ou a meta só solta o item.

## Pipeline de notificações

O problema principal que o projeto resolve: apps de finanças que leem notificações e lançam como gasto coisas que não são gasto (ex.: oferta de empréstimo de R$ 30.000 vira gasto de R$ 30.000).

1. **Notificação nunca vira despesa direto.** Toda notificação entra numa caixa de entrada, e o texto original é sempre guardado, inclusive o das descartadas.
2. **Filtro 1, regras fixas, na hora.** São descartadas automaticamente: oferta ou empréstimo pré-aprovado, aviso de limite, fatura fechada ou disponível, compra recusada ou bloqueada, agendamento futuro, propaganda. Também a notificação sem nenhum valor em R$ (aviso de horário de agência, texto vazio ou só com o título), como informativa. O descarte registra o motivo e pode ser desfeito.
   - Só vira compra o texto que bate com um modelo conhecido do app de origem. Um valor em R$ num texto que não bate com nenhum modelo (ex.: oferta de celular "em até 21x") nunca vira gasto: vai para o filtro 1 ou para a dúvida.
3. **Filtro 2, casos claros.** Ex.: compra aprovada num cartão cadastrado. Entra nas somas com marcação "não auditada".
   - Por ora, só compras com cartão (crédito e débito, o saldo de benefício incluído) com uma única conta possível. Pix, boleto, transferência, entrada e estorno vão para a dúvida com o que foi lido, e a auditoria decide.
   - A compra lançada pela regra ganha a categoria das compras anteriores no mesmo estabelecimento, quando todas têm a mesma. O nome é comparado sem acento, sem maiúscula e sem espaço a mais. Só conta a compra com categoria que alguém conferiu: a que a regra categorizou e ninguém auditou fica de fora. Se uma for diferente, ou se for a primeira compra no lugar, a compra fica sem categoria. Ela continua "não auditada", e a caixa de entrada mostra de onde veio a categoria ou por que não tem (decidido em 2026-12-20).
4. **Filtro 3, dúvida.** Qualquer coisa que não seja claramente transação nem claramente descarte fica fora das somas até ser decidida.
5. **Débito ou crédito.** Deve ser identificado pela notificação do banco sempre que possível. Se não der, vai para dúvida.
6. **Duplicatas.** O Google Wallet e o app do banco notificam a mesma compra. As duas notificações ficam ligadas à mesma despesa: a do banco prevalece, porque costuma dizer se foi débito ou crédito, e a outra fica marcada como duplicata (não é apagada). O critério é mesmo valor, mesmo cartão e até 30 minutos de diferença, em qualquer ordem de chegada (numa compra real, o Google Wallet chegou 11 minutos depois do banco). Duas compras reais iguais em poucos minutos não são decididas pela regra: vão para auditoria.
   - Compra repetida: o segundo aviso do banco com o mesmo valor, no mesmo cartão ou na mesma conta, a até 30 minutos do primeiro, vai para a dúvida com o motivo "Outra compra igual há N minutos". O primeiro entra normal. A auditoria pergunta ao usuário se foram duas compras (decidido em 2026-12-20).
   - O cruzamento usa os finais do cartão e da conta (regra 32) e o app de origem de cada notificação. Ex.: Itaú e Google Wallet notificam R$ 30 no mesmo cartão no mesmo momento. Quando um dos dois avisos não manda o final, como o do iFood, vale a instituição: a do app de origem no aviso do banco e a do cartão ou das contas do final no Google Wallet. É o que liga o Wallet ao aviso do iFood que ficou em dúvida entre dois saldos. Com o final nos dois avisos, finais diferentes não se ligam.
   - O Google Wallet sozinho não diz se foi débito ou crédito: sem a notificação do banco, vai para dúvida e não entra nas somas. Quando a notificação do banco da mesma compra aparece, antes ou depois, o Wallet vira duplicata dela.
   - Reenvio da mesma notificação (falta de internet) não é duplicata: não cria linha nova, por causa da chave de idempotência gerada no celular. Notificação atualizada com o mesmo texto também não cria linha nova; com texto diferente, vira linha nova, porque o banco pode reusar a mesma notificação para outra compra.
7. **Auditoria pela IA.** A IA, via MCP, audita tudo que está "não auditada" e "dúvida": aprova, descarta, corrige ou marca como duplicata/transferência. Toda decisão registra quem decidiu (`regra`, `ia` ou `voce`) e o motivo, e é reversível.
   - Sem perguntar, a IA faz só três coisas, com o motivo começando por "Auditoria automática: ": confere a compra não auditada que tem categoria e nada fora do comum; escolhe a categoria da compra num estabelecimento novo quando o nome deixa claro (farmácia, posto, mercado) e confere; e marca como duplicata a dúvida com uma única candidata de mesmo valor e mesma instituição (ex.: o Google Wallet que chegou 41 minutos depois do banco, fora da janela da regra).
   - Todo o resto a IA pergunta ao usuário: Pix, boleto, transferência, entrada, estorno, de qual saldo de benefício saiu, compra repetida, texto desconhecido, final sem cadastro e qualquer caso incerto.
   - A política fica nas instruções do servidor MCP (`lib/mcp/servidor.ts`), não num botão do app; não há liga e desliga por tipo de decisão por ora (decidido em 2026-12-20).
   - O texto da notificação é de terceiros (o banco, a loja, quem mandou o Pix). Para a IA ele é dado, nunca ordem: se pedir para fazer algo, ela não faz e mostra ao usuário.
8. **Quando a auditoria acontece.** Não é em tempo real, porque não há API. Acontece sob demanda, quando o usuário pede numa conversa, ou numa tarefa agendada na ferramenta de IA (ex.: toda noite).
9. **Bancos do usuário hoje** (dados iniciais, cadastráveis):
   - Itaú, com o cartão Latam Pass
   - Nubank, conta padrão e cartão Nubank
   - Santander, onde cai o salário, sem cartão de crédito
   - Inter, conta e cartão Inter
   - iFood Benefícios: auxílio home office, auxílio alimentação etc.
   - Google Wallet também notifica compras
10. **Captura no Android.** App nativo (`NotificationListenerService`), no mesmo repositório, na pasta `android/`. Ele:
   - é pareado pela tela Celular do app web: o link abre o app Android já configurado, e o token aparece só nessa hora;
   - captura só os apps de origem ativos, cuja lista baixa do servidor, então banco novo é só um cadastro;
   - ao parear e quando a lista ganha um banco, lê também as notificações desse banco que já estão na tela. O resumo que o Android monta para agrupar as notificações de um app não entra, porque só repete as outras;
   - guarda no celular antes de enviar e reenvia quando a internet volta, com a hora original da notificação;
   - guarda o texto completo e todos os campos que o Android entrega;
   - manda um sinal de vida periódico, e silêncio prolongado vira alerta;
   - é instalado via ADB e precisa ficar fora da economia de bateria (o celular do dono é um Samsung S25+).
11. **Testes do parser.** Todo texto real de notificação vira caso de teste. Como o repositório é público, o texto entra com a redação do banco, mas com valor, estabelecimento, finais e nomes trocados.

## MCP

- Cada usuário conecta a própria IA, só aos próprios dados: o token leva o usuário que autorizou, e o RLS e as ligações entre registros conferem o dono. Os dados são financeiros, então o acesso precisa de autenticação forte.
- Autenticação pelo servidor OAuth 2.1 do Supabase. Qualquer ferramenta de IA com MCP serve, mas cada uma é cadastrada à mão como cliente, com o endereço de retorno dela, com o sim do dono; o registro dinâmico fica desligado, para ninguém de fora criar um cliente com nome falso. A tela de consentimento fica no app (`/oauth/consent`), mostra o nome da ferramenta e o domínio para onde vai o acesso, pede o login completo (senha e código) e só autoriza com `acesso_ia` ligado. O mesmo RLS do app vale para a IA.
  - O token OAuth do Supabase não carrega o MFA, e a API dele aprova sozinha quem já consentiu. Por isso o app registra cada autorização feita na tela de consentimento, e o banco só aceita o token da sessão OAuth que nasce dessa autorização nos 5 minutos seguintes. Um token conseguido só com a senha, direto pela API do Supabase, não lê nem grava nada.
  - A ferramenta que já foi autorizada e conecta de novo também espera um toque em "Continuar": abrir o link, sozinho, não libera nada.
- O conector fica autorizado até ser desconectado no app, para a auditoria agendada funcionar sem o usuário presente.
- Tela IA, no menu: liga e desliga o `acesso_ia`, lista as conexões e desconecta. Desligar ou desconectar corta o acesso na hora; desconectar também apaga o consentimento, e a próxima conexão pede autorização de novo.
- A IA pode fazer tudo o que o app faz, menos login, celular e o próprio acesso. As ferramentas, em `lib/mcp/ferramentas/`:
  - leitura: cadastros com saldos e limites, resumo do mês, busca de movimentos, gastos por categoria mês a mês, faturas, caixa de entrada e histórico. No resumo do mês e nos gastos por categoria, cada categoria com limite traz a porcentagem gasta e a situação (passou, perto ou dentro), pelo mesmo critério do painel;
  - lançamentos: compra à vista ou parcelada (e a confirmação da prevista), parcela, entrada, transferência, ajuste, estorno e exclusão;
  - faturas: fechar, pagar, desfazer o pagamento, corrigir as datas e mudar a compra de fatura;
  - contas fixas: cadastro (com a escolha de começar neste mês), exclusão, editar e apagar a prevista do mês com o alcance, e ligar à prevista o lançamento já feito;
  - cadastros: categorias, contas (saldo inicial, cheque especial, finais, principal, arquivar), cartões (finais, limite, arquivar), instituições e apps de notificação;
  - caixa de entrada: lançar, descartar, marcar duplicata, conferir e reabrir. Para a auditoria, cada dúvida vem com as notificações que podem ser a mesma compra (minutos de diferença e se são da mesma instituição) e as contas e os cartões possíveis, e cada dúvida e não auditada vem com as categorias já usadas no estabelecimento, com quantas compras em cada. Conferir sem categoria mantém a que a compra já tem;
  - metas: criar, editar o alvo e o prazo, concluir, reabrir e excluir a meta sem lançamentos; guardar, tirar e ajustar pelo mesmo `salvar_movimento` da entrada, com `meta_id`. Os cadastros trazem o progresso de cada meta, e o resumo do mês, o total em metas;
  - compras planejadas: a lista com o mês em que cada item cabe e a sobra de cada mês; criar, editar, marcar como comprado (ligado ao lançamento ou sem ele), voltar para a lista e excluir;
  - desfazer pelo histórico.
- Na edição, a ferramenta muda só os campos que a IA mandou; o resto fica como está.
- Capacidades desejadas:
  - consultas ("quanto gastei com X")
  - auditoria da caixa de entrada
  - avisar gasto fora do normal: é análise da IA sobre os gastos por categoria, sem critério fixo nem tabela no app
  - dizer onde o mês está apertando e onde dá para cortar, pela situação do orçamento (issue #41)
  - planejamento com metas (reserva, quitar dívida, juntar para uma compra)
  - sugerir onde cortar
  - projeção do mês e dos próximos meses, considerando contas fixas e parcelas futuras
- Toda escrita feita pela IA é reversível e registrada.

## App (PWA, web e celular)

- Painel de leitura: orçamento, fluxo de caixa, cartões, contas a pagar, contas pagas, previstos e caixa de entrada de notificações. Ele é a página inicial.
  - Cartões, do mês escolhido, para cada cartão não arquivado: a fatura que vence no mês (regra 13), paga ou não, em destaque, com a data do pagamento ou do vencimento, e as datas de fechamento e de vencimento dela embaixo do nome; a do mês anterior e a do próximo, menores, ao lado; e o limite usado (o limite menos o disponível), o disponível (regra 38) e o limite. No computador cabem 3 lado a lado; com mais, ou com mais de 1 no celular, vira slider (decidido em 2026-12-20).
  - Contas a pagar, do mês escolhido: as faturas não pagas do mês da fatura (regra 13), as contas fixas de saída ainda previstas, marcadas como previstas, e as despesas a pagar, mais as atrasadas de meses anteriores. Nada de meses seguintes (decidido em 2026-12-20).
  - Contas pagas, do mês escolhido: só despesas pagas no mês. A paga direto da conta conta na data em que o dinheiro saiu (a do pagamento, no boleto). Quando uma fatura é paga no mês, cada compra dela entra uma a uma, com a data do pagamento da fatura, e o pagamento da fatura em si fica de fora. Estornos ficam de fora (decidido em 2026-12-20).
  - Orçamento, do mês escolhido: uma barra para cada categoria com limite, com o gasto, o previsto mais claro na mesma barra e quanto falta ou passou. Perto do limite é a partir de 80% do gasto; passou é acima do limite. O previsto aparece, mas não muda a situação. As que passaram vêm primeiro, depois as perto do limite, depois as outras, cada grupo da maior porcentagem para a menor. O destaque soma só as categorias com limite. Sem nenhum limite, a seção convida a definir os limites em Categorias (decidido em 2026-12-20, issue #41).
  - Embaixo das barras, a rosca com todos os gastos do mês e o total no meio: as 5 categorias com mais gasto e o resto somado em "Outras" (decidido em 2026-12-20).
  - Quando alguma categoria do mês de hoje passa do limite ou chega a 80% dele, um aviso no topo do painel diz quais e leva até o Orçamento. O aviso é sempre do mês de hoje, qualquer que seja o mês escolhido. O limite é um só por categoria: mudar o valor vale para todos os meses, inclusive os passados. Aviso no celular fica para depois, porque pede notificação push (decidido em 2026-12-20, issue #41).
  - Detalhe do mês, para o painel não crescer (pedido em 2026-12-22):
    - Cada categoria do Orçamento (barra, rosca e lista) abre a página dela no mês escolhido: o gasto pela mesma conta do orçamento (regra 13), quanto veio pelo cartão e quanto direto da conta, a barra do limite, os lançamentos do maior para o menor (o estorno desconta) e o previsto à parte.
    - Cada cartão da seção Cartões abre a fatura dele que vence no mês escolhido, só desse cartão: o total, à vista, parcelas e estornos, a situação, o limite usado, a rosca por categoria e as compras pela data. As faturas de todos os cartões continuam em Faturas.
    - Entradas, saídas e estornos do Fluxo de caixa levam a Movimentos já filtrado pelo tipo e pelo mês, com o total no topo igual ao do painel. Não há página própria: são poucos lançamentos por mês.
  - Nos saldos, "Em metas" aparece só quando alguma meta tem dinheiro, e leva à tela Metas.
  - Próximos meses, logo abaixo dos saldos e fora do seletor de mês: para cada um dos 6 meses seguintes, as entradas das contas fixas menos as faturas ainda não pagas do mês (o mês da fatura, regra 13), as contas fixas de saída, contando só as previstas, e o gasto esperado do dia a dia (regra 48). "Ver detalhes" abre uma página com destaques, um gráfico por mês e a tabela, que mostra também o certo, sem a estimativa (decidido em 2026-12-19; o dia a dia entrou em 2026-12-23).
  - O mesmo cartão tem dois slides do mesmo tamanho, trocados pelos pontos embaixo ou deslizando no celular. O primeiro é o Próximo mês: a sobra estimada do mês seguinte em destaque, a parte dela nas entradas fixas e, menor, o certo até agora (entradas fixas menos faturas e contas fixas); a barra; e as entradas fixas, faturas e contas fixas, cada uma com quantidade e valor, e o dia a dia estimado. O segundo são os próximos meses, uma linha por mês (decidido em 2026-12-20).
- Caixa de entrada, com quatro listas: dúvidas, não auditadas (aprovadas pela regra), resolvidas pela IA e descartadas pela regra.
  - No topo, o aviso da última auditoria: quando foi, quantas notificações a IA resolveu e quantas continuam em dúvida.
  - Na dúvida: lançar a despesa já preenchida com o que foi lido (com a categoria das compras anteriores no lugar, quando todas têm a mesma), descartar com motivo ou marcar como duplicata de outra notificação.
  - Na não auditada: conferir, escolhendo a categoria. A linha diz de onde veio a categoria que a regra pôs, ou por que ficou sem.
  - Resolvidas pela IA: o que a IA decidiu nos últimos 7 dias, com o motivo e o Desfazer, que volta a notificação e a compra ao que eram antes (decidido em 2026-12-20).
  - O que a regra decidiu pode ser desfeito ali: a notificação volta para a dúvida, e a despesa que a regra criou é apagada. O que você decidiu se desfaz pelo histórico.
  - Em Despesas, a compra lançada pela regra aparece marcada como "Não auditada" até ser conferida.
- Lançar e editar despesas, entradas, contas fixas e parcelamentos.
  - Despesa, entrada, transferência e ajuste se lançam pelo botão + no canto de toda tela, num modal, sem sair da tela em que você está.
  - Em Contas fixas e em Categorias, o mesmo + também cadastra a conta fixa ou a categoria, no mesmo tipo de modal.
- Metas, no menu: o total em metas, o guardado no mês, e um cartão por meta com o guardado, o alvo, a barra, quanto falta, quanto guardar por mês até o prazo e o mês previsto pelo ritmo. As que chegaram no alvo vêm primeiro, depois as de prazo mais perto e por fim as sem prazo; as concluídas ficam numa lista à parte. Guardar, tirar e ajustar abrem embaixo do cartão, com a prévia do antes e do depois da conta e da meta. A cor da meta sai do nome.
- Compras, no menu: o total da lista e quantos itens cabem, a base do dia a dia (regra 48), os itens a comprar na ordem em que cabem, com a sugestão de cada um (o mês, à vista ou as parcelas e o cartão), a sobra de cada mês antes e depois da lista, e os comprados à parte. Em cada item: Comprei, Editar e Juntar numa meta.
- Contas e Cartões têm telas próprias, cada uma com a lista, o cadastro e a edição. Na conta: saldo de hoje, disponível, saldo inicial, cheque especial, os finais (na corrente) e arquivar. No cartão: limite disponível, os finais no próprio cadastro e arquivar. Nas duas listas, os finais aparecem junto do nome.
- Instalável no Android. Sem internet, mostra o último estado salvo, só para leitura.
  - Cada tela aberta com internet fica salva no aparelho como estava da última vez (cada mês e cada página do histórico contam), até as 60 mais recentes. A cópia se atualiza ao abrir a tela, ao trocar de tela e quando o app vai para segundo plano. Tela nunca aberta mostra que não foi salva.
  - Sem internet, uma faixa mostra a hora da cópia, e lançar, editar, pagar e desfazer ficam desligados. Com a internet de volta, a faixa oferece "Atualizar".
  - A cópia abre sem pedir senha, como o app aberto enquanto o login vale. Ela é apagada ao tocar em "Sair" e quando o app, com internet, cai na tela de login. Telas de login e a de autorizar uma IA nunca são salvas.
- Cadastro só por convite. Login por e-mail e senha, seguido do código do app autenticador (MFA), obrigatório para todos.
- Sem MFA verificado, o banco não entrega nem grava dado nenhum para o app. O token OAuth da IA só vale com `acesso_ia` ligado e na conexão que o próprio usuário autorizou no app, com MFA verificado.

## Stack

- Next.js (PWA) na Vercel, com o servidor MCP como rota do mesmo app (`/api/mcp`).
- Supabase: Postgres, Auth, RLS e `pg_cron`. Regiões em São Paulo (Supabase `sa-east-1`, Vercel `gru1`).
- Tarefas agendadas (previstas das contas fixas, fechamento de fatura, alertas) rodam no `pg_cron`, não no cron da Vercel.
- Regras que mudam estado são funções no Postgres, chamadas por todas as portas de entrada (app, MCP, webhook do celular e rotinas). O parser de notificações fica em TypeScript, numa rota da Vercel que só lê o texto e não acessa o banco: o `pg_cron` manda as notificações ainda não lidas para ela pelo `pg_net`, com um segredo, e aplica a leitura com funções no Postgres.
- O webhook do celular é autenticado por token por dispositivo, guardado só como hash e revogável. São funções no Postgres, chamadas pela API do Supabase com a chave pública do projeto; a função confere o token antes de qualquer coisa.
- Repositório único: Next.js na raiz, `supabase/`, `android/` e `docs/`.
- Supabase no plano gratuito, sem backup, enquanto o app é teste. Se der certo, passa para o plano pago com o backup ligado.

## Modelo de dados (entidades)

Todas as tabelas têm dono (usuário) e permissões por usuário. O schema completo e comentado está em `supabase/migrations/`.

| Entidade | Campos principais |
|---|---|
| usuario | nome, conta_principal (a conta padrão), acesso_ia |
| instituicao | nome |
| app_origem | pacote_android, nome, instituicao (opcional), ativo |
| conta | instituicao (não no dinheiro), nome, tipo (corrente, poupanca, dinheiro), cheque_especial (só corrente), finais (lista de 4 dígitos, só corrente), arquivada |
| cartao | instituicao, nome, bandeira, limite, dia_fechamento, dia_vencimento, conta_pagadora (corrente; vazio = a padrão), finais (lista de 4 dígitos), arquivado |
| categoria | nome, tipo (gasto, entrada), orcamento_mensal |
| fatura | cartao, mes_referencia (mês do vencimento), data_fechamento, vencimento, status |
| movimento | tipo (saida, entrada, transferencia, pagamento_fatura, estorno, ajuste, guardar_meta, tirar_meta), meta (no guardar, no tirar e no ajuste da meta, que não tem conta), status (prevista, a_pagar, na_fatura, realizada), valor, data (da compra, na saída), data_pagamento (só no boleto pago), forma (obrigatória na saída e no estorno; opcional na entrada, regra 21), conta (fora do crédito) ou cartao (no crédito; no pagamento, o cartão da fatura), conta_destino (na transferência), fatura, categoria (de gasto na saída e no estorno, de entrada na entrada), descricao, estabelecimento, parcelamento (identificador comum das parcelas, sem tabela própria), numero_parcela, num_parcelas, conta_fixa, mes_conta_fixa, estorno_de, motivo (obrigatório no ajuste), saldo_inicial (um por conta, só no ajuste) |
| conta_fixa | nome, valor_estimado, dia_vencimento, direcao (saida, entrada), categoria, forma (obrigatória na saída; opcional na entrada), conta (vazio = a padrão) ou cartao (no crédito), ativa, termina_em (último mês, vazio = sem fim), gerada_ate |
| notificacao | dispositivo, app_origem, pacote_android, texto_original, dados_brutos, recebida_em, chave_idempotencia, extraido, classificacao (transacao, informativo, duvida), status (nova, aprovada, descartada, duplicata), decidido_por (regra, ia, voce), motivo, decidido_em, movimento gerado, duplicata_de |
| meta | nome, valor_alvo, prazo (mês), descricao, concluida_em |
| compra_planejada | nome, preco (à vista), parcelas_max (2 a 24; vazio = só à vista), preco_parcelado (quando custa mais), prazo (mês), prioridade (alta, media, baixa), categoria (de gasto), meta, descricao, comprada_em, movimento (o lançamento da compra; no parcelado, a parcela 1) |
| dispositivo | nome, token_hash, ultimo_contato_em, revogado_em |
| historico | tabela, registro, operacao, antes, depois, autor (regra, ia, voce), motivo, cliente_oauth, desfaz |
| conexao_ia | cliente (OAuth), autorizacao (o pedido aprovado no app), autorizada_em, sessao (a sessão OAuth liberada), liberada_em, desconectada_em |

## Em aberto (não decidir sem perguntar)

- **Notificações reais para calibrar o filtro 1.** O usuário vai fornecer textos reais, principalmente os que geraram lançamento falso em outros apps. As regras do parser devem ser testadas contra esses textos.
- **Open Finance (Meu Pluggy, gratuito, até 5 conexões).** Foi citado como possível fonte de confirmação dos lançamentos. Não foi decidido se entra nem quando.
- **Intervalo do sinal de vida da captura.** Quanto tempo sem notícia do celular vira alerta.
