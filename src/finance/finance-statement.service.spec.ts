import { FinanceStatementService } from './finance-statement.service';
import { JwtPayload } from '../common/types/jwt-payload.interface';

const OWNER: JwtPayload = { sub: 'p-owner', standId: 's-1', schemaName: 'stand_teste', role: 'owner', nome: 'Dono' };

describe('Relatório de veículos', () => {
  let tenant: { query: jest.Mock };
  let storage: { upload: jest.Mock };
  let service: FinanceStatementService;

  beforeEach(() => {
    tenant = {
      query: jest.fn().mockResolvedValue([
        {
          matricula: 'AA-00-BB',
          marca: 'Audi',
          modelo: 'A3',
          estado: 'disponivel',
          iuc_data: '2027-03-15',
          iuc_valor: '145.50',
          inspecao_data: null,
          preco_compra: '15000.00',
          despesas: '500.00',
        },
      ]),
    };
    storage = { upload: jest.fn().mockResolvedValue('sb:stand_teste/finance/relatorios/veiculos.csv') };
    service = new FinanceStatementService(tenant as any, storage as any);
  });

  it('deixa de fora os vendidos e os rejeitados', async () => {
    await service.relatorioVeiculos(OWNER);
    const sql: string = tenant.query.mock.calls[0][1];
    expect(sql).toMatch(/estado NOT IN \('vendido', 'rejeitado'\)/);
  });

  it('grava o CSV no Storage do próprio stand e devolve o link', async () => {
    const r = await service.relatorioVeiculos(OWNER);
    const [caminho, buffer, tipo] = storage.upload.mock.calls[0];
    expect(caminho).toMatch(/^stand_teste\/finance\/relatorios\/veiculos-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(tipo).toBe('text/csv');
    expect((buffer as Buffer).toString('utf-8')).toContain('AA-00-BB;Audi;A3;Disponível;15/03/2027;145,50;;15000,00;500,00;15500,00');
    expect(r.csvUrl).toBe('sb:stand_teste/finance/relatorios/veiculos.csv');
  });
});
