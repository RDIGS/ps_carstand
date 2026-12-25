import { gerarCatalogoMeta, VeiculoCatalogo } from './catalogo-meta';

const BASE = 'https://ps-carstand-app.onrender.com';

const CARRO: VeiculoCatalogo = {
  id: '11111111-1111-1111-1111-111111111111',
  marca: 'BMW',
  modelo: 'Série 3',
  versao: '320d Pack M',
  kms: 120000,
  ano: 2019,
  combustivel: 'GASOLEO',
  potencia_kw: 140,
  cilindrada: 1995,
  cor: 'CINZENTO E OUTRAS',
  num_lugares: 5,
  categoria: null,
  preco: '24990.00',
  estado: 'disponivel',
  foto_capa: 'f-1',
  fotos: ['f-1', 'f-2', 'f-3'],
};

function linhas(csv: string): string[] {
  return csv.trim().split('\n');
}

describe('Feed do catálogo do WhatsApp (Meta)', () => {
  it('tem as colunas da especificação da Meta', () => {
    expect(linhas(gerarCatalogoMeta(BASE, 'pscarstand', []))[0]).toBe(
      'id,title,description,availability,condition,price,link,image_link,additional_image_link,brand',
    );
  });

  it('preço com ponto e EUR, usado, em stock, links e fotos pelo site (nunca o Storage)', () => {
    const [, linha] = linhas(gerarCatalogoMeta(BASE, 'pscarstand', [CARRO]));
    expect(linha).toContain('"24990.00 EUR"');
    expect(linha).toContain('"in stock",used');
    expect(linha).toContain(`${BASE}/pscarstand/v/${CARRO.id}`);
    expect(linha).toContain(`${BASE}/pscarstand/foto/f-1`);
    expect(linha).toContain(`"${BASE}/pscarstand/foto/f-2,${BASE}/pscarstand/foto/f-3"`);
    expect(linha).toContain('"BMW Série 3 320d Pack M"');
    expect(linha).not.toMatch(/supabase|sb:|stand_/i);
  });

  it('descrição em texto simples, sem maiúsculas a gritar nem links', () => {
    const [, linha] = linhas(gerarCatalogoMeta(BASE, 'pscarstand', [CARRO]));
    expect(linha).toContain('2019 · 120');
    expect(linha).toContain('Gasóleo · 1995 cm³ · 140 kW (190 cv) · Cinzento e outras · 5 lugares');
  });

  it('carros sem preço ou sem fotos ficam de fora (a Meta recusa-os)', () => {
    const csv = gerarCatalogoMeta(BASE, 'pscarstand', [
      { ...CARRO, id: 'sem-preco', preco: null },
      { ...CARRO, id: 'sem-fotos', fotos: [] },
      CARRO,
    ]);
    expect(linhas(csv)).toHaveLength(2);
    expect(csv).not.toContain('sem-preco');
    expect(csv).not.toContain('sem-fotos');
  });

  it('aspas no texto são escapadas', () => {
    const [, linha] = linhas(gerarCatalogoMeta(BASE, 'pscarstand', [{ ...CARRO, versao: '1.6 "Sport"' }]));
    expect(linha).toContain('"BMW Série 3 1.6 ""Sport"""');
  });
});
