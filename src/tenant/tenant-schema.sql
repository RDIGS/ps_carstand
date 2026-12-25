-- Schema aplicado a CADA stand (schema_<uuid>), conforme secção 12.2 da
-- arquitetura. É executado pelo StandsService::provisionSchema logo após
-- `CREATE SCHEMA` + `SET search_path`, por isso as tabelas aqui não levam
-- qualificação de schema.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE vehicles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  matricula TEXT NOT NULL,
  marca TEXT NOT NULL,
  modelo TEXT NOT NULL,
  versao TEXT,
  data_primeira_matricula DATE,
  chassis TEXT,
  categoria TEXT,
  combustivel TEXT,
  cilindrada INTEGER,
  potencia_kw INTEGER,
  peso_tara INTEGER,
  peso_bruto INTEGER,
  cor TEXT,
  num_lugares INTEGER,
  kms INTEGER NOT NULL,
  preco_compra NUMERIC(10,2),
  preco_venda_recomendado NUMERIC(10,2),
  preco_venda_final NUMERIC(10,2),
  estado TEXT NOT NULL DEFAULT 'disponivel'
        CHECK (estado IN ('pendente_aprovacao','disponivel','reservado','vendido','rejeitado')),
  origem TEXT CHECK (origem IN ('manual','dua_ocr')),
  possivel_importado BOOLEAN DEFAULT FALSE,
  importado BOOLEAN DEFAULT FALSE,
  matricula_anterior TEXT,
  pais_origem_anterior TEXT,
  data_primeira_matricula_original DATE,
  criado_por UUID NOT NULL,
  aprovado_por UUID,
  data_entrada_stock DATE DEFAULT CURRENT_DATE,
  criado_em TIMESTAMPTZ DEFAULT now(),
  atualizado_em TIMESTAMPTZ DEFAULT now(),
  -- IUC e inspeção (2026-12-25) — preenchidos à mão pelo owner; entram no
  -- relatório CSV de GET /finance/relatorio-veiculos. Stands que já existiam:
  -- scripts/migracoes/20261225_iuc_inspecao.sql.
  iuc_data DATE,
  iuc_valor NUMERIC(10,2),
  inspecao_data DATE
);

CREATE INDEX idx_vehicles_estado ON vehicles(estado);
CREATE INDEX idx_vehicles_matricula ON vehicles(matricula);

CREATE TABLE vehicle_photos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id UUID REFERENCES vehicles(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  tipo TEXT CHECK (tipo IN ('dua_frente','dua_verso','foto_viatura','seguro','inspecao')),
  criado_em TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX idx_vehicle_photos_vehicle ON vehicle_photos(vehicle_id);

-- Fatura/comprovativo partilhável entre várias despesas (secção nova,
-- 2026-09-17, "fatura para várias despesas") — uma fatura de oficina pode
-- cobrir reparações em vários veículos, ou várias categorias no mesmo
-- veículo. `finance_entries`/`vehicle_expenses` referenciam esta tabela via
-- `invoice_id` opcional; quando preenchido, fornecedor/NIF/comprovativo da
-- linha vêm daqui (não são independentes). `valor_iva`/`taxa_iva` da fatura
-- não são divididos por linha — ficam só aqui.
CREATE TABLE invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fornecedor_nome TEXT,
  fornecedor_nif TEXT,
  data DATE DEFAULT CURRENT_DATE,
  valor_total NUMERIC(10,2),
  valor_iva NUMERIC(10,2),
  taxa_iva NUMERIC(4,2),
  comprovativo_url TEXT,
  criado_por UUID NOT NULL,
  criado_em TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE vehicle_expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id UUID REFERENCES vehicles(id) ON DELETE CASCADE,
  categoria TEXT CHECK (categoria IN ('reparacao','transporte','legalizacao','limpeza_detalhe','outro')),
  descricao TEXT,
  valor NUMERIC(10,2) NOT NULL,
  data DATE DEFAULT CURRENT_DATE,
  criado_por UUID NOT NULL,
  criado_em TIMESTAMPTZ DEFAULT now(),
  -- Comprovativo/fatura + rastreio de quem pagou (secção nova, 2026-09-07):
  -- `pago_por` é um UUID solto (sem FK — schemas de tenant não conseguem
  -- referenciar `public.people` entre schemas), `NULL` = pago diretamente
  -- pela empresa. `reembolsado` só é relevante quando `pago_por` está
  -- preenchido (colaborador pagou do próprio bolso, empresa deve-lhe).
  comprovativo_url TEXT,
  metodo_pagamento TEXT CHECK (metodo_pagamento IN ('numerario','transferencia','multibanco','cartao','cheque','outro')),
  pago_por UUID,
  reembolsado BOOLEAN NOT NULL DEFAULT false,
  -- Dados fiscais do comprovativo (secção nova, 2026-09-08) — pré-preenchidos
  -- pela leitura automática da fatura (OcrModule/InvoiceExtractionService),
  -- mas sempre editáveis à mão. É o que a contabilista precisa mesmo para
  -- lançar a despesa e deduzir IVA, não só o valor total.
  fornecedor_nome TEXT,
  fornecedor_nif TEXT,
  valor_iva NUMERIC(10,2),
  taxa_iva NUMERIC(4,2),
  -- Contas a pagar (secção nova, 2026-09-08): `pago = true` por omissão
  -- preserva o significado de sempre (uma despesa é algo que já aconteceu).
  -- `pago = false` + `data_vencimento` representa uma despesa futura ainda
  -- por pagar — excluída do cashflow/extrato até ser marcada como paga
  -- (summary()/evolution()/finance-statement.service.ts filtram sempre
  -- `pago = true`, senão uma despesa planeada mas não paga ainda inflacionava
  -- o cashflow do mês em que foi lançada).
  pago BOOLEAN NOT NULL DEFAULT true,
  data_vencimento DATE,
  -- Fatura partilhada (secção nova, 2026-09-17) — ver comentário em CREATE TABLE invoices.
  invoice_id UUID REFERENCES invoices(id) ON DELETE SET NULL
);

CREATE INDEX idx_vehicle_expenses_vehicle ON vehicle_expenses(vehicle_id);
CREATE INDEX idx_vehicle_expenses_invoice ON vehicle_expenses(invoice_id);

CREATE TABLE sales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id UUID REFERENCES vehicles(id),
  comprador_nome TEXT NOT NULL,
  comprador_nif TEXT NOT NULL,
  comprador_morada TEXT,
  comprador_cp TEXT,
  comprador_telefone TEXT,
  comprador_localidade TEXT,
  comprador_email TEXT,
  comprador_identificacao_tipo TEXT CHECK (comprador_identificacao_tipo IN ('bi','cc','titulo_residencia','outro')),
  comprador_identificacao_numero TEXT,
  preco_final NUMERIC(10,2) NOT NULL,
  vendedor_id UUID NOT NULL,
  comissao_vendedor NUMERIC(10,2),
  data_venda DATE DEFAULT CURRENT_DATE,
  doc_registo_compra_url TEXT,
  doc_responsabilidade_url TEXT,
  -- Q4 ("Sujeito Passivo") do DUA_Final (Modelo 1 RA do IRN) — quem aparece
  -- como vendedor legal no requerimento de registo automóvel. Nem sempre é o
  -- stand (às vezes o carro nunca chega a ser registado em nome do stand);
  -- por isso é escolhido em cada venda, não assumido.
  transmitente_e_stand BOOLEAN NOT NULL DEFAULT true,
  transmitente_nome TEXT,
  transmitente_nif TEXT,
  transmitente_morada TEXT,
  transmitente_cp TEXT,
  transmitente_localidade TEXT,
  transmitente_email TEXT,
  transmitente_identificacao_tipo TEXT CHECK (transmitente_identificacao_tipo IN ('bi','cc','titulo_residencia','outro')),
  transmitente_identificacao_numero TEXT,
  doc_dua_final_url TEXT,
  -- Digitalização do documento de identificação do comprador (secção 23) —
  -- só preenchido se o utilizador confirmar que as fotos já estavam
  -- cortadas/prontas; caso contrário as fotos são só transitórias (usadas
  -- para o OCR) e nunca chegam a ser guardadas aqui.
  identificacao_frente_url TEXT,
  identificacao_verso_url TEXT,
  identificacao_documento_combinado_url TEXT,
  estado TEXT DEFAULT 'concluida' CHECK (estado IN ('concluida','revertida')),
  criado_em TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX idx_sales_vehicle ON sales(vehicle_id);
CREATE INDEX idx_sales_vendedor ON sales(vendedor_id);

CREATE TABLE finance_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo TEXT CHECK (tipo IN ('receita','despesa')),
  -- Lista fixa (2026-07-27, ver src/finance/finance-categorias.ts) — antes
  -- era texto livre, e "Renda"/"renda"/"Aluguer" viravam categorias
  -- diferentes nos relatórios, impossibilitando agregação fiável.
  categoria TEXT CHECK (categoria IN (
    'renda','salarios','marketing','servicos_terceiros','impostos_taxas',
    'seguros','manutencao_instalacoes','comissoes_recebidas','financiamento','outro'
  )),
  valor NUMERIC(10,2) NOT NULL,
  descricao TEXT,
  data DATE DEFAULT CURRENT_DATE,
  criado_por UUID NOT NULL,
  criado_em TIMESTAMPTZ DEFAULT now(),
  -- Mesma extensão de vehicle_expenses (secção nova, 2026-09-07) + `recorrente`,
  -- usada pelo cron mensal (FinanceRecurringCron) para gerar automaticamente
  -- o lançamento do mês seguinte sem o utilizador ter de o repetir à mão.
  comprovativo_url TEXT,
  metodo_pagamento TEXT CHECK (metodo_pagamento IN ('numerario','transferencia','multibanco','cartao','cheque','outro')),
  pago_por UUID,
  reembolsado BOOLEAN NOT NULL DEFAULT false,
  recorrente BOOLEAN NOT NULL DEFAULT false,
  -- Mesma extensão de vehicle_expenses acima (dados fiscais do comprovativo).
  fornecedor_nome TEXT,
  fornecedor_nif TEXT,
  valor_iva NUMERIC(10,2),
  taxa_iva NUMERIC(4,2),
  -- Contas a pagar/receber — mesma extensão de vehicle_expenses acima.
  -- Aplica-se aos dois tipos (`receita`/`despesa`): uma receita pendente é
  -- "vou receber X até dia Y", uma despesa pendente é "vou ter de pagar X
  -- até dia Y".
  pago BOOLEAN NOT NULL DEFAULT true,
  data_vencimento DATE,
  -- Fatura partilhada (secção nova, 2026-09-17) — ver comentário em CREATE TABLE invoices.
  invoice_id UUID REFERENCES invoices(id) ON DELETE SET NULL
);

CREATE INDEX idx_finance_entries_invoice ON finance_entries(invoice_id);

CREATE TABLE market_estimates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id UUID REFERENCES vehicles(id) ON DELETE CASCADE,
  fonte TEXT CHECK (fonte IN ('standvirtual','olx','custojusto')),
  preco_medio NUMERIC(10,2),
  preco_min NUMERIC(10,2),
  preco_max NUMERIC(10,2),
  num_anuncios_comparados INTEGER,
  consultado_em TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX idx_market_estimates_vehicle ON market_estimates(vehicle_id);

-- Checklist de veículo (secção 25): o owner cria modelos reutilizáveis
-- (checklist_templates + itens) e aplica-os a um veículo — aplicar faz uma
-- CÓPIA para vehicle_checklist_items, nunca uma referência viva, para editar
-- o template depois não alterar retroativamente veículos já em preparação.
CREATE TABLE checklist_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nome TEXT NOT NULL,
  criado_por UUID NOT NULL,
  criado_em TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE checklist_template_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  checklist_template_id UUID REFERENCES checklist_templates(id) ON DELETE CASCADE,
  descricao TEXT NOT NULL,
  ordem INTEGER DEFAULT 0
);

CREATE INDEX idx_checklist_template_items_template ON checklist_template_items(checklist_template_id);

CREATE TABLE vehicle_checklist_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id UUID REFERENCES vehicles(id) ON DELETE CASCADE,
  descricao TEXT NOT NULL,
  concluido BOOLEAN DEFAULT FALSE,
  concluido_por UUID,
  concluido_em TIMESTAMPTZ,
  ordem INTEGER DEFAULT 0,
  origem_template_id UUID
);

CREATE INDEX idx_vehicle_checklist_items_vehicle ON vehicle_checklist_items(vehicle_id);

CREATE TABLE audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entidade TEXT NOT NULL,
  entidade_id UUID NOT NULL,
  acao TEXT NOT NULL,
  valor_anterior JSONB,
  valor_novo JSONB,
  feito_por UUID NOT NULL,
  criado_em TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX idx_audit_log_entidade ON audit_log(entidade, entidade_id);

-- CRM básico de interessados/leads: acompanhar quem mostrou interesse num
-- veículo (ou em geral) e o estado do contacto, antes de chegar a uma venda.
CREATE TABLE leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id UUID REFERENCES vehicles(id) ON DELETE SET NULL,
  nome TEXT NOT NULL,
  telefone TEXT,
  email TEXT,
  -- 'site' (2026-10-25): leads criadas ao aprovar um pedido de visita do site público.
  origem TEXT CHECK (origem IN ('telefone','whatsapp','presencial','standvirtual','olx','custojusto','site','outro')),
  estado TEXT DEFAULT 'novo' CHECK (estado IN ('novo','contactado','agendado','convertido','perdido')),
  notas TEXT,
  vendedor_id UUID,
  proximo_contacto DATE,
  criado_em TIMESTAMPTZ DEFAULT now(),
  atualizado_em TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX idx_leads_vehicle ON leads(vehicle_id);
CREATE INDEX idx_leads_estado ON leads(estado);

-- Calendário de equipa (secção nova, 2026-09-08) — eventos internos ao
-- stand (nunca entre stands diferentes, isso quebraria o isolamento entre
-- tenants). Um evento pode ficar solto (reunião genérica), ligado a um
-- veículo/lead (test-drive, entrega), ou sem ninguém convidado — nesse caso
-- funciona como uma tarefa do stand por fazer (`concluido` faz de "feito/
-- por fazer"), visível a toda a equipa no calendário do stand.
CREATE TABLE calendar_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  titulo TEXT NOT NULL,
  descricao TEXT,
  data_hora_inicio TIMESTAMPTZ NOT NULL,
  data_hora_fim TIMESTAMPTZ,
  vehicle_id UUID REFERENCES vehicles(id) ON DELETE SET NULL,
  lead_id UUID REFERENCES leads(id) ON DELETE SET NULL,
  criado_por UUID NOT NULL,
  concluido BOOLEAN NOT NULL DEFAULT false,
  -- UID do VEVENT de origem quando o evento veio de uma importação .ics
  -- (Google/iOS/Outlook) — NULL para eventos criados na app. Postgres trata
  -- NULLs como distintos num UNIQUE, por isso não precisa de índice parcial;
  -- serve só para o import não duplicar o mesmo evento em reimportações.
  external_uid TEXT UNIQUE,
  criado_em TIMESTAMPTZ DEFAULT now(),
  atualizado_em TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX idx_calendar_events_data ON calendar_events(data_hora_inicio);
CREATE INDEX idx_calendar_events_vehicle ON calendar_events(vehicle_id);
CREATE INDEX idx_calendar_events_lead ON calendar_events(lead_id);

-- Convite por pessoa — separado do evento em si porque o mesmo evento pode
-- ter vários convidados, cada um com o seu próprio estado de resposta.
-- `person_id` é um UUID solto (sem FK, mesmo motivo de `pago_por` em
-- finance_entries: schemas de tenant não conseguem referenciar
-- `public.people`) — validado como membro do stand no serviço, não na BD.
CREATE TABLE calendar_event_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID REFERENCES calendar_events(id) ON DELETE CASCADE,
  person_id UUID NOT NULL,
  estado TEXT NOT NULL DEFAULT 'pendente' CHECK (estado IN ('pendente','aceite','recusado')),
  respondido_em TIMESTAMPTZ,
  criado_em TIMESTAMPTZ DEFAULT now(),
  UNIQUE (event_id, person_id)
);

CREATE INDEX idx_calendar_participants_event ON calendar_event_participants(event_id);
CREATE INDEX idx_calendar_participants_person ON calendar_event_participants(person_id);

-- Pedidos de visita feitos por visitantes no site público do stand (secção
-- nova, 2026-10-25). Ficam 'pendente' até o owner (ou um colaborador, se o
-- owner ativou essa opção) aprovar ou rejeitar na app. Aprovar cria a lead e
-- o evento no calendário, cujos ids ficam aqui para rastreio. O stand
-- contacta o visitante por telefone/WhatsApp — não há envio de email.
-- `consentimento_em` regista quando o visitante aceitou o tratamento dos
-- dados (RGPD) — o formulário não deixa enviar sem isso.
CREATE TABLE visit_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id UUID REFERENCES vehicles(id) ON DELETE SET NULL,
  nome TEXT NOT NULL,
  telefone TEXT,
  email TEXT,
  data_hora TIMESTAMPTZ NOT NULL,
  mensagem TEXT,
  estado TEXT NOT NULL DEFAULT 'pendente' CHECK (estado IN ('pendente','aprovado','rejeitado')),
  respondido_por UUID,
  respondido_em TIMESTAMPTZ,
  calendar_event_id UUID REFERENCES calendar_events(id) ON DELETE SET NULL,
  lead_id UUID REFERENCES leads(id) ON DELETE SET NULL,
  consentimento_em TIMESTAMPTZ NOT NULL,
  criado_em TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX idx_visit_requests_estado ON visit_requests(estado);

-- Declarações do veículo emitidas (secção nova, 2026-10-26): compra (stand
-- compra ao cliente, ao inserir o veículo), venda (fluxo de venda, substitui o
-- antigo "Registo de Compra"), circulação e características (a pedido). Fica o
-- histórico para a ficha do veículo poder reabrir qualquer uma.
CREATE TABLE documentos_gerados (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id UUID REFERENCES vehicles(id) ON DELETE CASCADE,
  sale_id UUID REFERENCES sales(id) ON DELETE SET NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('compra','venda','circulacao','caracteristicas')),
  url TEXT NOT NULL,
  cliente_nome TEXT,
  criado_por UUID NOT NULL,
  criado_em TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX idx_documentos_gerados_vehicle ON documentos_gerados(vehicle_id);
