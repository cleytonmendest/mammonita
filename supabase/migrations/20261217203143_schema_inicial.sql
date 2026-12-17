-- =============================================================================
-- Schema inicial do app de controle de gastos (aprovado em 2026-12-17)
-- Postgres 17 no Supabase. Regras de negócio: docs/SPEC.md.
--
-- Convenções
--   * Toda tabela tem dono_id. O RLS só deixa cada pessoa ver e alterar o que
--     é dela (família no futuro).
--   * As chaves estrangeiras são compostas com dono_id: (dono_id, x_id). A
--     checagem de FK do Postgres ignora o RLS, então sem isso uma despesa sua
--     poderia apontar para a conta de outra pessoa.
--   * Quando uma FK só pode apontar para um tipo de conta (ex.: fatura só de
--     cartão), a tabela tem uma coluna gerada com o tipo esperado, e a FK
--     inclui o tipo. Assim o próprio banco recusa, sem trigger, uma fatura
--     ligada a uma conta corrente.
--   * Valores em reais, numeric(14,2). Datas de compra e de movimento são
--     `date` no fuso de São Paulo; horários são `timestamptz`.
--   * Saldo, total de fatura, orçamento e fluxo de caixa não são guardados:
--     são calculados a partir das despesas e dos movimentos (views, numa
--     próxima etapa).
-- =============================================================================


-- -----------------------------------------------------------------------------
-- Tipos
-- -----------------------------------------------------------------------------
create type public.tipo_conta as enum ('corrente', 'cartao', 'beneficio', 'dinheiro');
create type public.tipo_categoria as enum ('gasto', 'entrada');
create type public.forma_pagamento as enum
  ('debito', 'pix', 'boleto', 'credito', 'beneficio', 'dinheiro', 'nenhuma');
create type public.status_despesa as enum ('prevista', 'a_pagar', 'na_fatura', 'paga');
create type public.status_fatura as enum ('aberta', 'fechada', 'paga');
-- Estorno (dinheiro que volta, mas não é receita) e ajuste (correção de saldo)
-- entraram nas suas respostas; o spec original só tinha os três primeiros.
create type public.tipo_movimento as enum
  ('saida', 'entrada', 'transferencia', 'estorno', 'ajuste');
create type public.status_movimento as enum ('prevista', 'realizada');
create type public.direcao as enum ('saida', 'entrada');
create type public.classificacao_notificacao as enum ('transacao', 'informativo', 'duvida');
create type public.status_notificacao as enum ('nova', 'aprovada', 'descartada', 'duplicata');
create type public.autor as enum ('regra', 'ia', 'voce');

-- Tipo de conta que cada forma de pagamento exige. Usada nas colunas geradas
-- de despesa e conta_fixa, para a FK recusar, por exemplo, crédito numa
-- conta corrente.
create function public.tipo_conta_da_forma(f public.forma_pagamento)
returns public.tipo_conta
language sql
immutable
as $$
  select case f
    when 'credito'   then 'cartao'::public.tipo_conta
    when 'beneficio' then 'beneficio'::public.tipo_conta
    when 'dinheiro'  then 'dinheiro'::public.tipo_conta
    else 'corrente'::public.tipo_conta  -- débito, Pix, boleto e despesa livre
  end
$$;


-- -----------------------------------------------------------------------------
-- usuario: perfil de cada pessoa (criado sozinho no cadastro, ver trigger)
-- -----------------------------------------------------------------------------
create table public.usuario (
  id                   uuid primary key references auth.users (id) on delete restrict,
  nome                 text not null,
  -- Conta principal (regra 9). Fica vazia só até a primeira conta corrente
  -- ser cadastrada. Precisa ser conta corrente (FK com o tipo, mais abaixo).
  conta_principal_id   uuid,
  conta_principal_tipo public.tipo_conta generated always as ('corrente') stored,
  -- Acesso à IA pelo MCP. Só o dono tem true. Ninguém altera isto pelo app
  -- (ver permissões no fim); é ligado uma vez, direto no banco.
  acesso_ia            boolean not null default false,
  criado_em            timestamptz not null default now()
);


-- -----------------------------------------------------------------------------
-- Cadastros (regra 28: banco ou cartão novo é só cadastro)
-- -----------------------------------------------------------------------------
create table public.instituicao (
  id        uuid primary key default gen_random_uuid(),
  dono_id   uuid not null default auth.uid() references auth.users (id) on delete restrict,
  nome      text not null,                       -- ex.: Nubank, Itaú, iFood Benefícios
  criado_em timestamptz not null default now(),
  unique (dono_id, id),
  unique (dono_id, nome)
);

create table public.app_origem (
  id             uuid primary key default gen_random_uuid(),
  dono_id        uuid not null default auth.uid() references auth.users (id) on delete restrict,
  pacote_android text not null,                  -- ex.: com.nu.production
  nome           text not null,                  -- ex.: Nubank, Google Wallet
  instituicao_id uuid,                           -- vazio no Google Wallet, que serve vários bancos
  -- O app do celular baixa a lista dos apps ativos e só captura esses.
  ativo          boolean not null default true,
  criado_em      timestamptz not null default now(),
  unique (dono_id, id),
  unique (dono_id, pacote_android),
  foreign key (dono_id, instituicao_id) references public.instituicao (dono_id, id)
);

-- Saldo não é guardado: é a soma dos movimentos realizados. O saldo inicial,
-- informado no cadastro, vira um movimento do tipo ajuste.
create table public.conta (
  id                  uuid primary key default gen_random_uuid(),
  dono_id             uuid not null default auth.uid() references auth.users (id) on delete restrict,
  nome                text not null,             -- ex.: Nubank conta, Latam Pass, Carteira, iFood Alimentação
  tipo                public.tipo_conta not null,
  instituicao_id      uuid,                      -- vazio na conta de dinheiro
  -- Só cartão: dias de referência para criar as faturas. A data real de cada
  -- fatura fica na própria fatura, porque o banco muda o fechamento em
  -- feriado e fim de semana.
  dia_fechamento      smallint check (dia_fechamento between 1 and 31),
  dia_vencimento      smallint check (dia_vencimento between 1 and 31),
  -- Só cartão: conta que paga a fatura (regra 11). Vazio = conta principal do
  -- momento, então trocar a principal muda todos que seguem o padrão (regra 12).
  conta_pagadora_id   uuid,
  conta_pagadora_tipo public.tipo_conta generated always as ('corrente') stored,
  arquivada           boolean not null default false,  -- conta encerrada; o histórico fica
  criado_em           timestamptz not null default now(),
  unique (dono_id, id),
  unique (dono_id, id, tipo),
  unique (dono_id, nome),
  foreign key (dono_id, instituicao_id) references public.instituicao (dono_id, id),
  foreign key (dono_id, conta_pagadora_id, conta_pagadora_tipo)
    references public.conta (dono_id, id, tipo),
  check (case when tipo = 'cartao'
              then dia_fechamento is not null and dia_vencimento is not null
              else dia_fechamento is null and dia_vencimento is null end),
  check (tipo = 'cartao' or conta_pagadora_id is null),
  check (conta_pagadora_id <> id)
);

alter table public.usuario
  add foreign key (id, conta_principal_id, conta_principal_tipo)
  references public.conta (dono_id, id, tipo);

-- Finais de cartão: só os 4 dígitos, nunca o número completo. Um cartão pode
-- ter vários (físico, virtual, adicional), e todos caem nele. Servem para
-- reconhecer o cartão na notificação, principalmente na do Google Wallet, e
-- para cruzar duplicatas com o app do banco.
-- Apontam para a conta do cartão de crédito ou, num cartão só de débito, para
-- a conta corrente. Compra no débito com o final de um cartão de crédito sai
-- da corrente do mesmo banco.
-- O mesmo final em dois cartões é permitido (coincidência acontece); nesse
-- caso a notificação vai para dúvida.
create table public.cartao_final (
  id        uuid primary key default gen_random_uuid(),
  dono_id   uuid not null default auth.uid() references auth.users (id) on delete restrict,
  conta_id  uuid not null,
  final     char(4) not null check (final ~ '^[0-9]{4}$'),
  descricao text,                                -- ex.: virtual, adicional
  criado_em timestamptz not null default now(),
  unique (dono_id, id),
  unique (conta_id, final),
  foreign key (dono_id, conta_id) references public.conta (dono_id, id)
);

create table public.categoria (
  id               uuid primary key default gen_random_uuid(),
  dono_id          uuid not null default auth.uid() references auth.users (id) on delete restrict,
  nome             text not null,
  tipo             public.tipo_categoria not null,  -- gasto ou entrada (regra 21)
  orcamento_mensal numeric(14,2) check (orcamento_mensal >= 0),
  criado_em        timestamptz not null default now(),
  unique (dono_id, id),
  unique (dono_id, id, tipo),
  unique (dono_id, tipo, nome),
  check (tipo = 'gasto' or orcamento_mensal is null)
);


-- -----------------------------------------------------------------------------
-- Fatura e parcelamento
-- -----------------------------------------------------------------------------
create table public.fatura (
  id              uuid primary key default gen_random_uuid(),
  dono_id         uuid not null default auth.uid() references auth.users (id) on delete restrict,
  cartao_id       uuid not null,
  cartao_tipo     public.tipo_conta generated always as ('cartao') stored,
  -- Mês em que as compras desta fatura contam no orçamento (sempre dia 1).
  -- No crédito, o orçamento segue a fatura, à vista ou parcelado, e conta no
  -- MÊS DO VENCIMENTO, que é quando a fatura é paga. Ex.: cartão que fecha
  -- dia 25 e vence dia 5, compra em 20/12 → fatura vence 05/01 → janeiro.
  -- Usa o vencimento previsto pelo dia do cartão. Se o banco adiar o
  -- vencimento para o mês seguinte (feriado ou fim de semana), a fatura fica
  -- no mês original, e a data real vai em `vencimento`.
  mes_referencia  date not null check (extract(day from mes_referencia) = 1),
  -- Datas reais desta fatura. Compra feita antes de data_fechamento entra
  -- aqui; a partir dela, inclusive no próprio dia, vai para a próxima.
  data_fechamento date not null,
  vencimento      date not null,
  -- Sem pagamento parcial (regra 8). Fatura paga continua editável, e o
  -- movimento de pagamento acompanha o novo total.
  status          public.status_fatura not null default 'aberta',
  criado_em       timestamptz not null default now(),
  unique (dono_id, id),
  unique (dono_id, id, cartao_id),
  unique (dono_id, cartao_id, mes_referencia),
  unique (dono_id, cartao_id, data_fechamento),
  foreign key (dono_id, cartao_id, cartao_tipo) references public.conta (dono_id, id, tipo),
  check (vencimento > data_fechamento)
);

-- Compra parcelada (regra 16). Cada parcela é uma despesa (regra 15). Todas
-- as parcelas são criadas na hora da compra, já nas faturas futuras, para a
-- projeção dos próximos meses enxergar o que vem.
create table public.parcelamento (
  id              uuid primary key default gen_random_uuid(),
  dono_id         uuid not null default auth.uid() references auth.users (id) on delete restrict,
  cartao_id       uuid not null,
  cartao_tipo     public.tipo_conta generated always as ('cartao') stored,
  valor_total     numeric(14,2) not null check (valor_total > 0),
  num_parcelas    smallint not null check (num_parcelas between 2 and 99),
  data_compra     date not null,
  descricao       text,
  estabelecimento text,
  criado_em       timestamptz not null default now(),
  unique (dono_id, id),
  foreign key (dono_id, cartao_id, cartao_tipo) references public.conta (dono_id, id, tipo)
);


-- -----------------------------------------------------------------------------
-- Contas fixas (regras 17 a 20)
-- -----------------------------------------------------------------------------
create table public.conta_fixa (
  id             uuid primary key default gen_random_uuid(),
  dono_id        uuid not null default auth.uid() references auth.users (id) on delete restrict,
  nome           text not null,                  -- ex.: Aluguel, Escola, Salário
  -- saída gera uma despesa prevista por mês; entrada gera um movimento previsto
  direcao        public.direcao not null,
  valor_estimado numeric(14,2) not null check (valor_estimado > 0),
  dia_vencimento smallint not null check (dia_vencimento between 1 and 31),
  categoria_id   uuid not null,
  categoria_tipo public.tipo_categoria generated always as
    (case direcao when 'saida' then 'gasto'::public.tipo_categoria
                  else 'entrada'::public.tipo_categoria end) stored,
  forma          public.forma_pagamento not null,
  -- Conta que paga (saída) ou recebe (entrada). Vazio = conta principal do
  -- momento (regras 10 a 12). O tipo precisa combinar com a forma.
  conta_id       uuid,
  conta_tipo     public.tipo_conta generated always as (public.tipo_conta_da_forma(forma)) stored,
  ativa          boolean not null default true,
  criado_em      timestamptz not null default now(),
  unique (dono_id, id),
  foreign key (dono_id, categoria_id, categoria_tipo) references public.categoria (dono_id, id, tipo),
  foreign key (dono_id, conta_id, conta_tipo) references public.conta (dono_id, id, tipo),
  check (direcao = 'saida' or forma not in ('credito', 'boleto'))
);


-- -----------------------------------------------------------------------------
-- Despesa: o que foi gasto ou é devido. Alimenta o orçamento.
-- -----------------------------------------------------------------------------
create table public.despesa (
  id              uuid primary key default gen_random_uuid(),
  dono_id         uuid not null default auth.uid() references auth.users (id) on delete restrict,
  -- Positivo. Estorno é uma despesa própria, negativa, ligada à original por
  -- estorno_de. No crédito, o estorno entra na fatura aberta na data dele,
  -- como o banco faz.
  valor           numeric(14,2) not null,
  -- Sempre guardada. No orçamento, o crédito conta pelo mês de vencimento da
  -- fatura (fatura.mes_referencia); as outras formas contam por esta data.
  data_compra     date not null,
  -- Vazio = ainda sem categoria. Compra aprovada pela regra entra assim, e a
  -- IA ou você categoriza na auditoria.
  categoria_id    uuid,
  categoria_tipo  public.tipo_categoria generated always as ('gasto') stored,
  descricao       text,
  estabelecimento text,
  forma           public.forma_pagamento not null,
  -- Conta de onde o dinheiro sai: corrente (débito, Pix, boleto, livre),
  -- cartão (crédito), benefício ou dinheiro. O tipo é conferido pela FK.
  -- Despesa livre ("nenhuma") grava a conta principal do momento.
  -- Só pode ficar vazia enquanto a despesa está prevista ou a pagar.
  conta_id        uuid,
  conta_tipo      public.tipo_conta generated always as (public.tipo_conta_da_forma(forma)) stored,
  status          public.status_despesa not null,
  fatura_id       uuid,                          -- só no crédito; a FK exige fatura do mesmo cartão
  parcelamento_id uuid,
  numero_parcela  smallint check (numero_parcela >= 1),
  -- Prevista gerada por conta fixa (regra 17). Quando o lançamento real
  -- chega, a própria prevista vira o real (casamento, regra 19).
  conta_fixa_id   uuid,
  mes_conta_fixa  date check (extract(day from mes_conta_fixa) = 1),
  estorno_de      uuid,
  criado_em       timestamptz not null default now(),
  unique (dono_id, id),
  foreign key (dono_id, categoria_id, categoria_tipo) references public.categoria (dono_id, id, tipo),
  foreign key (dono_id, conta_id, conta_tipo) references public.conta (dono_id, id, tipo),
  foreign key (dono_id, fatura_id, conta_id) references public.fatura (dono_id, id, cartao_id),
  foreign key (dono_id, parcelamento_id) references public.parcelamento (dono_id, id),
  foreign key (dono_id, conta_fixa_id) references public.conta_fixa (dono_id, id),
  foreign key (dono_id, estorno_de) references public.despesa (dono_id, id),
  -- Negativo só no estorno.
  check ((estorno_de is null and valor > 0) or (estorno_de is not null and valor < 0)),
  check (estorno_de <> id),
  -- Estados possíveis por forma (regras 4 a 6).
  check (forma = 'credito' or status <> 'na_fatura'),
  check (forma <> 'credito' or status in ('prevista', 'na_fatura', 'paga')),
  -- Crédito fora de prevista sempre tem fatura, e só crédito tem fatura.
  check ((forma = 'credito' and status <> 'prevista') = (fatura_id is not null)),
  check (conta_id is not null or status in ('prevista', 'a_pagar')),
  check ((parcelamento_id is null) = (numero_parcela is null)),
  check (parcelamento_id is null or forma = 'credito'),
  check ((conta_fixa_id is null) = (mes_conta_fixa is null))
);

create unique index despesa_parcela_unica on public.despesa (dono_id, parcelamento_id, numero_parcela)
  where parcelamento_id is not null;
-- Uma prevista por conta fixa por mês: a rotina mensal pode rodar de novo sem duplicar.
create unique index despesa_conta_fixa_mes on public.despesa (dono_id, conta_fixa_id, mes_conta_fixa)
  where conta_fixa_id is not null;
create index despesa_data on public.despesa (dono_id, data_compra);
create index despesa_fatura on public.despesa (fatura_id) where fatura_id is not null;


-- -----------------------------------------------------------------------------
-- Movimento: dinheiro entrando ou saindo de uma conta. Alimenta o fluxo de
-- caixa (regra 14). Despesa no crédito não tem movimento; o dinheiro só sai no
-- pagamento da fatura (regras 1 e 7).
-- -----------------------------------------------------------------------------
create table public.movimento (
  id               uuid primary key default gen_random_uuid(),
  dono_id          uuid not null default auth.uid() references auth.users (id) on delete restrict,
  tipo             public.tipo_movimento not null,
  -- Sempre positivo; o sentido vem do tipo:
  --   saida: sai de conta_id
  --   entrada, estorno: entra em conta_id (estorno não conta como receita)
  --   transferencia: sai de conta_id e entra em conta_destino_id (regra 23)
  --   ajuste: corrige o saldo de conta_id; positivo aumenta, negativo diminui
  valor            numeric(14,2) not null,
  data             date not null,              -- quando o dinheiro saiu ou entrou de fato
  conta_id         uuid not null,
  conta_destino_id uuid,
  categoria_id     uuid,                       -- só em entrada (salário, freela, rendimentos...)
  categoria_tipo   public.tipo_categoria generated always as ('entrada') stored,
  fatura_id        uuid,                       -- pagamento de fatura (regra 7)
  despesa_id       uuid,                       -- saída de uma despesa que não é crédito, ou o estorno dela
  conta_fixa_id    uuid,                       -- entrada prevista gerada por conta fixa (regra 18)
  mes_conta_fixa   date check (extract(day from mes_conta_fixa) = 1),
  status           public.status_movimento not null default 'realizada',
  descricao        text,
  motivo           text,                       -- obrigatório no ajuste
  criado_em        timestamptz not null default now(),
  unique (dono_id, id),
  foreign key (dono_id, conta_id) references public.conta (dono_id, id),
  foreign key (dono_id, conta_destino_id) references public.conta (dono_id, id),
  foreign key (dono_id, categoria_id, categoria_tipo) references public.categoria (dono_id, id, tipo),
  foreign key (dono_id, fatura_id) references public.fatura (dono_id, id),
  foreign key (dono_id, despesa_id) references public.despesa (dono_id, id),
  foreign key (dono_id, conta_fixa_id) references public.conta_fixa (dono_id, id),
  check ((tipo = 'ajuste' and valor <> 0) or (tipo <> 'ajuste' and valor > 0)),
  check ((tipo = 'transferencia') = (conta_destino_id is not null)),
  check (conta_destino_id <> conta_id),
  check (categoria_id is null or tipo = 'entrada'),
  check (fatura_id is null or tipo = 'saida'),
  check (despesa_id is null or tipo in ('saida', 'estorno')),
  check (fatura_id is null or despesa_id is null),
  check (tipo <> 'ajuste' or motivo is not null),
  -- Só entrada de conta fixa nasce prevista; despesa prevista fica em despesa.
  check (status = 'realizada' or (tipo = 'entrada' and conta_fixa_id is not null)),
  check ((conta_fixa_id is null) = (mes_conta_fixa is null))
);

-- Uma despesa tem no máximo um movimento, e uma fatura tem um único
-- pagamento (sem pagamento parcial).
create unique index movimento_despesa_unico on public.movimento (despesa_id) where despesa_id is not null;
create unique index movimento_fatura_unico on public.movimento (fatura_id) where fatura_id is not null;
create unique index movimento_conta_fixa_mes on public.movimento (dono_id, conta_fixa_id, mes_conta_fixa)
  where conta_fixa_id is not null;
create index movimento_data on public.movimento (dono_id, data);
create index movimento_conta on public.movimento (conta_id, data);


-- -----------------------------------------------------------------------------
-- Captura de notificações
-- -----------------------------------------------------------------------------
-- Celular pareado. O token só aparece uma vez, na hora de parear; aqui fica
-- só o hash. Revogar = preencher revogado_em.
create table public.dispositivo (
  id                uuid primary key default gen_random_uuid(),
  dono_id           uuid not null default auth.uid() references auth.users (id) on delete restrict,
  nome              text not null,             -- ex.: S25+
  token_hash        text not null unique,      -- SHA-256 do token
  ultimo_contato_em timestamptz,               -- sinal de vida da captura
  revogado_em       timestamptz,
  criado_em         timestamptz not null default now(),
  unique (dono_id, id)
);

-- Caixa de entrada. Notificação nunca vira despesa direto (pipeline, item 1).
--   "não auditada" = status aprovada com decidido_por 'regra'
--   "dúvida"       = classificacao 'duvida' com status 'nova'
-- A auditoria da IA olha esses dois grupos.
create table public.notificacao (
  id                 uuid primary key default gen_random_uuid(),
  dono_id            uuid not null default auth.uid() references auth.users (id) on delete restrict,
  dispositivo_id     uuid,                      -- vazio quando colada à mão
  app_origem_id      uuid,
  pacote_android     text not null,             -- guardado mesmo se o app não estiver cadastrado
  -- Texto como apareceu (título + texto expandido). Nunca é apagado, nem nas
  -- descartadas.
  texto_original     text not null,
  dados_brutos       jsonb,                     -- todos os campos que o Android entregou
  recebida_em        timestamptz not null,      -- hora em que o Android criou a notificação
  chegou_em          timestamptz not null default now(),
  -- Gerada no celular. Reenvio da mesma notificação (falta de internet,
  -- atualização da notificação) não cria linha nova. Não confundir com a
  -- duplicata do Google Wallet, que é outra notificação.
  chave_idempotencia text not null,
  extraido           jsonb,                     -- o que o parser leu: valor, final, forma, estabelecimento
  classificacao      public.classificacao_notificacao not null,
  status             public.status_notificacao not null default 'nova',
  decidido_por       public.autor,
  motivo             text,
  decidido_em        timestamptz,
  -- Despesa ou movimento gerado. Na duplicata, aponta para a mesma despesa
  -- da notificação que prevaleceu (a do banco).
  despesa_id         uuid,
  movimento_id       uuid,
  duplicata_de       uuid,
  unique (dono_id, id),
  unique (dono_id, chave_idempotencia),
  foreign key (dono_id, dispositivo_id) references public.dispositivo (dono_id, id),
  foreign key (dono_id, app_origem_id) references public.app_origem (dono_id, id),
  foreign key (dono_id, despesa_id) references public.despesa (dono_id, id),
  foreign key (dono_id, movimento_id) references public.movimento (dono_id, id),
  foreign key (dono_id, duplicata_de) references public.notificacao (dono_id, id),
  check ((status = 'nova') = (decidido_por is null)),
  check (status = 'nova' or (motivo is not null and decidido_em is not null)),
  check ((status = 'duplicata') = (duplicata_de is not null)),
  check (duplicata_de <> id),
  check (status <> 'aprovada' or despesa_id is not null or movimento_id is not null)
);

create index notificacao_fila on public.notificacao (dono_id, status, classificacao);
create index notificacao_recebida on public.notificacao (dono_id, recebida_em);


-- -----------------------------------------------------------------------------
-- Metas (planejamento pelo MCP)
-- -----------------------------------------------------------------------------
create table public.meta (
  id         uuid primary key default gen_random_uuid(),
  dono_id    uuid not null default auth.uid() references auth.users (id) on delete restrict,
  nome       text not null,
  valor_alvo numeric(14,2) not null check (valor_alvo > 0),
  prazo      date,
  descricao  text,
  criado_em  timestamptz not null default now(),
  unique (dono_id, id)
);


-- -----------------------------------------------------------------------------
-- Histórico: toda escrita, de qualquer autor, com antes e depois.
-- Desfazer = gravar de volta o "antes"; essa escrita também entra aqui, com
-- `desfaz` apontando para a linha desfeita.
-- -----------------------------------------------------------------------------
create table public.historico (
  id            bigint generated always as identity primary key,
  dono_id       uuid not null references auth.users (id) on delete restrict,
  tabela        text not null,
  registro_id   uuid not null,
  operacao      text not null check (operacao in ('INSERT', 'UPDATE', 'DELETE')),
  antes         jsonb,                          -- linha inteira antes (vazio no INSERT)
  depois        jsonb,                          -- linha inteira depois (vazio no DELETE)
  autor         public.autor not null,
  motivo        text,
  cliente_oauth text,                           -- client_id do token, quando foi a IA
  desfaz        bigint references public.historico (id),
  feito_em      timestamptz not null default now()
);

create index historico_registro on public.historico (dono_id, tabela, registro_id, feito_em desc);


-- -----------------------------------------------------------------------------
-- Funções de apoio
-- -----------------------------------------------------------------------------

-- Quem pode acessar. Token com client_id vem do servidor OAuth do Supabase,
-- e o único cliente OAuth cadastrado é o Claude; esse token só passa se a
-- pessoa tiver acesso_ia. Login normal do app não tem client_id.
create function public.pode_acessar()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
     and (
       (auth.jwt() ->> 'client_id') is null
       or exists (select 1 from public.usuario u where u.id = auth.uid() and u.acesso_ia)
     )
$$;

-- Preenche o histórico. O autor vem do token, nunca de um parâmetro:
--   usuário logado com client_id → 'ia'; usuário logado sem client_id → 'voce'
--   sem usuário (webhook do celular, rotinas do pg_cron) → 'regra'
-- O motivo vem de `app.motivo`, que as funções das regras (próxima etapa)
-- preenchem. Escrita da IA sem motivo é recusada: na prática, a IA só
-- consegue escrever pelas funções, que exigem um motivo.
create function public.registrar_historico()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claims jsonb := auth.jwt();
  v_motivo text := nullif(current_setting('app.motivo', true), '');
  v_linha  jsonb;
  v_autor  public.autor;
begin
  if tg_op = 'UPDATE' and to_jsonb(old) = to_jsonb(new) then
    return null;  -- nada mudou
  end if;

  if tg_op = 'DELETE' then
    v_linha := to_jsonb(old);
  else
    v_linha := to_jsonb(new);
  end if;

  if coalesce(v_claims ? 'sub', false) then
    v_autor := case when v_claims ? 'client_id' then 'ia' else 'voce' end;
  else
    v_autor := 'regra';
  end if;

  if v_autor = 'ia' and v_motivo is null then
    raise exception 'Escrita da IA sem motivo (tabela %)', tg_table_name;
  end if;

  insert into public.historico
    (dono_id, tabela, registro_id, operacao, antes, depois, autor, motivo, cliente_oauth, desfaz)
  values (
    coalesce(v_linha ->> 'dono_id', v_linha ->> 'id')::uuid,
    tg_table_name,
    (v_linha ->> 'id')::uuid,
    tg_op,
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end,
    v_autor,
    v_motivo,
    v_claims ->> 'client_id',
    nullif(current_setting('app.desfaz', true), '')::bigint
  );
  return null;
end;
$$;

-- Cria o perfil quando alguém é cadastrado (por convite; cadastro aberto fica
-- desligado nas configurações do Supabase).
create function public.criar_usuario()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.usuario (id, nome)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'nome', new.email, 'Sem nome'));
  return new;
end;
$$;

create trigger ao_cadastrar after insert on auth.users
  for each row execute function public.criar_usuario();


-- -----------------------------------------------------------------------------
-- RLS e histórico em todas as tabelas com dono_id
-- -----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'instituicao', 'app_origem', 'conta', 'cartao_final', 'categoria', 'fatura',
    'parcelamento', 'conta_fixa', 'despesa', 'movimento', 'dispositivo',
    'notificacao', 'meta'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy dono on public.%I for all to authenticated
         using (dono_id = (select auth.uid()) and (select public.pode_acessar()))
         with check (dono_id = (select auth.uid()) and (select public.pode_acessar()))',
      t);
    execute format(
      'create trigger historico after insert or update or delete on public.%I
         for each row execute function public.registrar_historico()',
      t);
  end loop;
end;
$$;

alter table public.usuario enable row level security;
create policy proprio_ver on public.usuario for select to authenticated
  using (id = (select auth.uid()) and (select public.pode_acessar()));
create policy proprio_editar on public.usuario for update to authenticated
  using (id = (select auth.uid()) and (select public.pode_acessar()))
  with check (id = (select auth.uid()));
create trigger historico after insert or update or delete on public.usuario
  for each row execute function public.registrar_historico();

alter table public.historico enable row level security;
create policy proprio_ver on public.historico for select to authenticated
  using (dono_id = (select auth.uid()) and (select public.pode_acessar()));


-- -----------------------------------------------------------------------------
-- Permissões
-- -----------------------------------------------------------------------------
-- Ninguém sem login lê nada. O webhook do celular entra por uma função própria
-- (próxima etapa), que confere o token do aparelho.
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke execute on all functions in schema public from anon, public;
grant execute on function public.pode_acessar() to authenticated;
grant execute on function public.tipo_conta_da_forma(public.forma_pagamento) to authenticated;

-- O histórico é só leitura para todos; quem escreve nele é o trigger.
revoke insert, update, delete, truncate on public.historico from authenticated;

-- No perfil, a pessoa só muda o nome e a conta principal. acesso_ia fica fora
-- do alcance do app, então um familiar não consegue se dar acesso à IA.
revoke insert, update, delete, truncate on public.usuario from authenticated;
grant update (nome, conta_principal_id) on public.usuario to authenticated;
