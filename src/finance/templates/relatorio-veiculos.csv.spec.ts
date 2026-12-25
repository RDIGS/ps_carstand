import { generateRelatorioVeiculosCsv, RelatorioVeiculoLinha } from './relatorio-veiculos.csv';

const BASE: RelatorioVeiculoLinha = {
  matricula: 'AA-00-BB',
  marca: 'Audi',
  modelo: 'A3',
  estado: 'disponivel',
  iucData: '2027-03-15',
  iucValor: 145.5,
  inspecaoData: '2027-06-01',
  precoCompra: 15000,
  despesas: 750.25,
};

function linhas(csv: Buffer): string[][] {
  const texto = csv.toString('utf-8');
  expect(texto.startsWith('﻿')).toBe(true);
  return texto
    .slice(1)
    .split('\r\n')
    .map((l) => l.split(';'));
}

describe('Relatório de veículos (CSV para Excel)', () => {
  it('tem as datas do IUC e da inspeção, o valor do IUC e o total gasto (compra + despesas)', () => {
    const [cabecalho, carro] = linhas(generateRelatorioVeiculosCsv([BASE]));
    expect(cabecalho).toEqual([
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
    ]);
    expect(carro).toEqual(['AA-00-BB', 'Audi', 'A3', 'Disponível', '15/03/2027', '145,50', '01/06/2027', '15000,00', '750,25', '15750,25']);
  });

  it('campos por preencher ficam vazios; sem preço de compra o total são só as despesas', () => {
    const [, carro] = linhas(
      generateRelatorioVeiculosCsv([{ ...BASE, iucData: null, iucValor: null, inspecaoData: null, precoCompra: null }]),
    );
    expect(carro.slice(4)).toEqual(['', '', '', '', '750,25', '750,25']);
  });

  it('acaba com uma linha de totais', () => {
    const csv = linhas(generateRelatorioVeiculosCsv([BASE, { ...BASE, matricula: 'CC-11-DD', iucValor: 54.5, despesas: 0, precoCompra: 5000 }]));
    const total = csv[csv.length - 1];
    expect(total).toEqual(['TOTAL', '', '', '', '', '200,00', '', '20000,00', '750,25', '20750,25']);
  });

  it('neutraliza fórmulas e escapa o separador', () => {
    const [, carro] = linhas(generateRelatorioVeiculosCsv([{ ...BASE, marca: '=HYPERLINK("x")', modelo: 'Classe A' }]));
    expect(carro[1].startsWith(`"'=HYPERLINK`)).toBe(true);
  });
});
