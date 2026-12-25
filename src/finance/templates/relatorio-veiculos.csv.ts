// Relatório de veículos (2026-12-25, pedido do utilizador): datas do IUC e da
// inspeção, valor do IUC e o total gasto em cada carro, para abrir em Excel.
// Ao contrário do extrato mensal, usa `;` e vírgula decimal: é o que o Excel
// em português espera ao abrir um CSV com duplo clique (com `,` ficava tudo
// numa só coluna).

export interface RelatorioVeiculoLinha {
  matricula: string;
  marca: string;
  modelo: string;
  estado: string;
  iucData: string | null; // ISO (AAAA-MM-DD)
  iucValor: number | null;
  inspecaoData: string | null; // ISO (AAAA-MM-DD)
  precoCompra: number | null;
  despesas: number;
}

const ESTADOS: Record<string, string> = {
  pendente_aprovacao: 'Pendente de aprovação',
  disponivel: 'Disponível',
  reservado: 'Reservado',
  vendido: 'Vendido',
  rejeitado: 'Rejeitado',
};

const CABECALHO = [
  'Matrícula',
  'Marca',
  'Modelo',
  'Estado',
  'Data do IUC',
  'Valor do IUC (€)',
  'Data da inspeção',
  'Preço de compra (€)',
  'Despesas (€)',
  'Total gasto (€)',
];

// Mesma mitigação de "CSV/Formula Injection" do extrato mensal: texto que
// comece por =/+/-/@ seria lido pelo Excel como fórmula.
const PREFIXO_FORMULA = /^[=+\-@\t\r]/;
function texto(valor: string): string {
  const seguro = PREFIXO_FORMULA.test(valor) ? `'${valor}` : valor;
  if (/[;"\n\r]/.test(seguro)) return `"${seguro.replace(/"/g, '""')}"`;
  return seguro;
}

function data(iso: string | null): string {
  if (!iso) return '';
  const [a, m, d] = iso.slice(0, 10).split('-');
  return d && m && a ? `${d}/${m}/${a}` : '';
}

function euros(valor: number | null): string {
  return valor == null ? '' : valor.toFixed(2).replace('.', ',');
}

/** Total gasto no carro = preço de compra + despesas registadas no veículo. */
export function totalGasto(l: RelatorioVeiculoLinha): number {
  return (l.precoCompra ?? 0) + l.despesas;
}

export function generateRelatorioVeiculosCsv(linhas: RelatorioVeiculoLinha[]): Buffer {
  const corpo = linhas.map((l) =>
    [
      texto(l.matricula),
      texto(l.marca),
      texto(l.modelo),
      ESTADOS[l.estado] ?? l.estado,
      data(l.iucData),
      euros(l.iucValor),
      data(l.inspecaoData),
      euros(l.precoCompra),
      euros(l.despesas),
      euros(totalGasto(l)),
    ].join(';'),
  );

  const soma = (f: (l: RelatorioVeiculoLinha) => number | null) => linhas.reduce((t, l) => t + (f(l) ?? 0), 0);
  const total = [
    'TOTAL',
    '',
    '',
    '',
    '',
    euros(soma((l) => l.iucValor)),
    '',
    euros(soma((l) => l.precoCompra)),
    euros(soma((l) => l.despesas)),
    euros(soma(totalGasto)),
  ].join(';');

  // BOM UTF-8 — sem isto o Excel abre os acentos corrompidos.
  return Buffer.from('﻿' + [CABECALHO.join(';'), ...corpo, '', total].join('\r\n'), 'utf-8');
}
