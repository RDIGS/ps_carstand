import { rotulo, suavizar, VeiculoPublico } from './site-html';

// Feed do catálogo para a Meta (WhatsApp Business), 2026-12-25. O stand liga
// este endereço uma vez no Commerce Manager como "feed agendado" (substituição
// total): a Meta volta a buscá-lo sozinha e os carros que deixam de estar aqui
// (vendidos, reservados) saem do catálogo do WhatsApp.
// Colunas e formatos: especificação de catálogo da Meta — preço "15000.00 EUR"
// (ponto decimal, sem símbolo), condition "used", descrição em texto simples
// sem links, imagens JPEG/PNG.

export interface VeiculoCatalogo extends VeiculoPublico {
  fotos: string[]; // IDs de foto, a primeira é a capa
}

const CABECALHO = [
  'id',
  'title',
  'description',
  'availability',
  'condition',
  'price',
  'link',
  'image_link',
  'additional_image_link',
  'brand',
];

function campo(valor: string): string {
  // Fórmulas não interessam à Meta, mas o ficheiro também pode ser aberto num
  // Excel — mesma neutralização do resto dos CSV.
  const seguro = /^[=+\-@\t\r]/.test(valor) ? `'${valor}` : valor;
  return /[",\n\r\s]/.test(seguro) ? `"${seguro.replace(/"/g, '""')}"` : seguro;
}

function descricao(v: VeiculoPublico): string {
  const partes = [
    v.ano ? String(v.ano) : null,
    `${v.kms.toLocaleString('pt-PT')} km`,
    rotulo(v.combustivel),
    v.cilindrada ? `${v.cilindrada} cm³` : null,
    v.potencia_kw ? `${v.potencia_kw} kW (${Math.round(v.potencia_kw * 1.36)} cv)` : null,
    suavizar(v.cor),
    v.num_lugares ? `${v.num_lugares} lugares` : null,
  ].filter(Boolean);
  return partes.join(' · ');
}

/**
 * @param base endereço público do site (ex. https://ps-carstand-app.onrender.com)
 * Só entram carros com preço e pelo menos uma foto — a Meta recusa linhas sem eles.
 */
export function gerarCatalogoMeta(base: string, slug: string, veiculos: VeiculoCatalogo[]): string {
  const raiz = `${base}/${encodeURIComponent(slug)}`;
  const linhas = veiculos
    .filter((v) => v.preco != null && Number.isFinite(Number(v.preco)) && v.fotos.length > 0)
    .map((v) => {
      const titulo = [v.marca, v.modelo, v.versao].filter(Boolean).map((t) => suavizar(t as string)).join(' ').slice(0, 200);
      return [
        v.id,
        titulo,
        descricao(v) || titulo,
        'in stock',
        'used',
        `${Number(v.preco).toFixed(2)} EUR`,
        `${raiz}/v/${v.id}`,
        `${raiz}/foto/${v.fotos[0]}`,
        v.fotos
          .slice(1, 10)
          .map((f) => `${raiz}/foto/${f}`)
          .join(','),
        (suavizar(v.marca) ?? v.marca).slice(0, 100),
      ]
        .map(campo)
        .join(',');
    });
  return [CABECALHO.join(','), ...linhas].join('\n') + '\n';
}
