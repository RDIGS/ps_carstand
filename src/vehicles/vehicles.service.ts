import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { VehiclesRepository } from './vehicles.repository';
import { AuditService } from '../audit/audit.service';
import { StorageService } from '../storage/storage.service';
import { CreateVehicleDto } from './dto/create-vehicle.dto';
import { UpdateVehicleDto, CAMPOS_EDITAVEIS_POR_VENDEDOR } from './dto/update-vehicle.dto';
import { CreateExpenseDto } from './dto/create-expense.dto';
import { UpdateExpenseDto } from './dto/update-expense.dto';
import { JwtPayload } from '../common/types/jwt-payload.interface';
import { DOCUMENTO_TIPOS, DocumentoTipo } from './documento-tipo';

const ESTADOS_VISIVEIS_VENDEDOR = ['disponivel', 'reservado', 'pendente_aprovacao'];

// Aviso proativo (não bloqueante, mesmo padrão da subscrição/versão): sinal
// simples de que há stock parado a precisar de atenção (preço, promoção).
const DIAS_STOCK_PARADO = 60;

@Injectable()
export class VehiclesService {
  constructor(
    private readonly repo: VehiclesRepository,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  async list(user: JwtPayload, estadoQuery: string | undefined, page: number, limit: number) {
    let estados = estadoQuery ? estadoQuery.split(',').map((e) => e.trim()) : ['disponivel', 'reservado'];

    // Vendedor nunca vê "vendido", mesmo que peça explicitamente no filtro (secção 4/12.4).
    if (user.role === 'vendedor') {
      estados = estados.filter((e) => ESTADOS_VISIVEIS_VENDEDOR.includes(e));
      if (estados.length === 0) estados = ['disponivel', 'reservado'];
    }

    const { rows, totalItems } = await this.repo.findMany(user.schemaName, { estados, page, limit });
    return {
      data: rows.map((r: Record<string, unknown>) => this.paraResposta(user, r)),
      page,
      total_pages: Math.max(1, Math.ceil(totalItems / limit)),
      total_items: totalItems,
    };
  }

  async getStockAlerts(user: JwtPayload) {
    const veiculosParados = await this.repo.countStockParado(user.schemaName, DIAS_STOCK_PARADO);
    return { veiculos_parados: veiculosParados, limite_dias: DIAS_STOCK_PARADO };
  }

  // Preço de compra, despesas e margem são informação só de owner (mesma
  // regra de GET :id/expenses e do Financeiro) — para vendedores nem saem do
  // servidor, não basta a app escondê-los. Margem prevista = preço pedido −
  // compra − despesas; sem preço pedido ou de compra fica null.
  paraResposta(user: JwtPayload, row: Record<string, unknown>) {
    const { despesas_total, ...resto } = row;
    if (user.role !== 'owner') {
      delete resto.preco_compra;
      return resto;
    }
    const despesas = Number(despesas_total ?? 0);
    const pedido = row.preco_venda_recomendado;
    const compra = row.preco_compra;
    const margem = pedido != null && compra != null ? Number(pedido) - Number(compra) - despesas : null;
    return { ...resto, despesas_total: despesas, margem_prevista: margem };
  }

  // GET /vehicles/:id — findOne() continua a ser o usado internamente.
  async detalhe(user: JwtPayload, id: string) {
    const vehicle = await this.findOne(user, id);
    if (user.role !== 'owner') return this.paraResposta(user, vehicle);
    const despesas = await this.repo.despesasTotal(user.schemaName, id);
    return this.paraResposta(user, { ...vehicle, despesas_total: despesas });
  }

  async findOne(user: JwtPayload, id: string) {
    const vehicle = await this.repo.findById(user.schemaName, id);
    if (!vehicle) throw new NotFoundException({ error: 'nao_encontrado', message: 'Veículo não encontrado.' });

    if (user.role === 'vendedor' && !ESTADOS_VISIVEIS_VENDEDOR.includes(vehicle.estado)) {
      throw new NotFoundException({ error: 'nao_encontrado', message: 'Veículo não encontrado.' });
    }
    return vehicle;
  }

  async create(user: JwtPayload, dto: CreateVehicleDto, explicitId?: string) {
    const stand = await this.prisma.stand.findUniqueOrThrow({ where: { id: user.standId } });

    if (user.role === 'vendedor' && !stand.vendedorPodeAdicionar) {
      throw new ForbiddenException({
        error: 'sem_permissao',
        message: 'Só o owner pode adicionar veículos neste stand.',
      });
    }

    const precisaAprovacao = user.role === 'vendedor' && stand.vendedorPrecisaAprovacao;
    const estadoInicial = precisaAprovacao ? 'pendente_aprovacao' : 'disponivel';

    const vehicle = await this.repo.insert(user.schemaName, explicitId ?? null, dto, user.sub, estadoInicial);
    if (!vehicle) {
      throw new BadRequestException({
        error: 'veiculo_ja_confirmado',
        message: 'Este veículo já foi confirmado anteriormente.',
      });
    }

    await this.audit.log(user.schemaName, {
      entidade: 'vehicle',
      entidadeId: vehicle.id,
      acao: 'criado',
      valorNovo: vehicle,
      feitoPor: user.sub,
    });

    return vehicle;
  }

  async update(user: JwtPayload, id: string, dto: UpdateVehicleDto) {
    const stand = await this.prisma.stand.findUniqueOrThrow({ where: { id: user.standId } });
    const existing = await this.findOne(user, id);

    let fields: Record<string, unknown> = {
      versao: dto.versao,
      cor: dto.cor,
      kms: dto.kms,
      preco_compra: dto.precoCompra,
      preco_venda_recomendado: dto.precoVendaRecomendado,
      data_primeira_matricula: dto.dataPrimeiraMatricula,
      num_lugares: dto.numLugares,
      importado: dto.importado,
      iuc_data: dto.iucData,
      iuc_valor: dto.iucValor,
      inspecao_data: dto.inspecaoData,
    };

    if (user.role === 'vendedor') {
      if (!stand.vendedorPodeEditarPrecoKms) {
        throw new ForbiddenException({
          error: 'sem_permissao',
          message: 'Só o owner pode editar preço/kms neste stand.',
        });
      }
      // Vendedor só pode alterar os campos explicitamente permitidos (secção 4).
      const camposDto: Record<string, unknown> = { kms: dto.kms, precoVendaRecomendado: dto.precoVendaRecomendado };
      fields = {};
      for (const campo of CAMPOS_EDITAVEIS_POR_VENDEDOR) {
        if (camposDto[campo] !== undefined) {
          fields[this.toSnakeCase(campo)] = camposDto[campo];
        }
      }
    }

    fields = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));

    const updated = await this.repo.update(user.schemaName, id, fields);
    await this.audit.log(user.schemaName, {
      entidade: 'vehicle',
      entidadeId: id,
      acao: 'atualizado',
      valorAnterior: existing,
      valorNovo: updated,
      feitoPor: user.sub,
    });
    return updated;
  }

  // Owner only — permite corrigir um veículo adicionado por engano. A FK de
  // sales.vehicle_id (sem cascade) bloqueia sozinha qualquer veículo com
  // histórico de vendas, mesmo revertidas; aqui só traduzimos esse erro do
  // Postgres (23503) numa mensagem percetível.
  async remove(user: JwtPayload, id: string) {
    const vehicle = await this.findOne(user, id);
    try {
      await this.repo.remove(user.schemaName, id);
    } catch (err) {
      if ((err as { code?: string }).code === '23503') {
        throw new BadRequestException({
          error: 'veiculo_tem_historico',
          message: 'Não é possível eliminar este veículo: já tem um histórico de vendas associado.',
        });
      }
      throw err;
    }

    await this.audit.log(user.schemaName, {
      entidade: 'vehicle',
      entidadeId: id,
      acao: 'removido',
      valorAnterior: vehicle,
      feitoPor: user.sub,
    });
  }

  async approve(user: JwtPayload, id: string) {
    const vehicle = await this.findOne(user, id);
    if (vehicle.estado !== 'pendente_aprovacao') {
      throw new BadRequestException({ error: 'estado_invalido', message: 'Este veículo não está pendente de aprovação.' });
    }
    const updated = await this.repo.setEstado(user.schemaName, id, 'disponivel', {
      estadoEsperado: 'pendente_aprovacao',
      aprovadoPor: user.sub,
    });
    if (!updated) {
      throw new BadRequestException({ error: 'estado_invalido', message: 'Este veículo não está pendente de aprovação.' });
    }
    await this.audit.log(user.schemaName, { entidade: 'vehicle', entidadeId: id, acao: 'aprovado', valorNovo: updated, feitoPor: user.sub });
    return updated;
  }

  async reject(user: JwtPayload, id: string) {
    const vehicle = await this.findOne(user, id);
    if (vehicle.estado !== 'pendente_aprovacao') {
      throw new BadRequestException({ error: 'estado_invalido', message: 'Este veículo não está pendente de aprovação.' });
    }
    const updated = await this.repo.setEstado(user.schemaName, id, 'rejeitado', {
      estadoEsperado: 'pendente_aprovacao',
      aprovadoPor: user.sub,
    });
    if (!updated) {
      throw new BadRequestException({ error: 'estado_invalido', message: 'Este veículo não está pendente de aprovação.' });
    }
    await this.audit.log(user.schemaName, { entidade: 'vehicle', entidadeId: id, acao: 'rejeitado', valorNovo: updated, feitoPor: user.sub });
    return updated;
  }

  async setReservado(user: JwtPayload, id: string, reservado: boolean) {
    const vehicle = await this.findOne(user, id);
    const estadoAtual = vehicle.estado;
    const novoEstado = reservado ? 'reservado' : 'disponivel';
    const estadoEsperado = reservado ? 'disponivel' : 'reservado';

    const transicaoValida =
      (reservado && estadoAtual === 'disponivel') || (!reservado && estadoAtual === 'reservado');
    if (!transicaoValida) {
      throw new BadRequestException({
        error: 'estado_invalido',
        message: `Não é possível marcar como ${novoEstado} a partir de "${estadoAtual}".`,
      });
    }

    const updated = await this.repo.setEstado(user.schemaName, id, novoEstado, { estadoEsperado });
    if (!updated) {
      throw new BadRequestException({
        error: 'estado_invalido',
        message: `Não é possível marcar como ${novoEstado} a partir de "${estadoAtual}".`,
      });
    }
    await this.audit.log(user.schemaName, {
      entidade: 'vehicle',
      entidadeId: id,
      acao: 'estado_alterado',
      valorAnterior: { estado: estadoAtual },
      valorNovo: { estado: novoEstado },
      feitoPor: user.sub,
    });
    return updated;
  }

  // `pago_por` é um UUID solto (sem FK, ver tenant-schema.sql) — sem isto
  // aceitava qualquer UUID de `public.people`, mesmo de alguém sem ligação
  // nenhuma a este stand (achado de baixa gravidade da auditoria de
  // segurança). Mesma verificação em `FinanceService`.
  private async assertPagoPorValido(standId: string, pagoPor?: string | null): Promise<void> {
    if (!pagoPor) return;
    const membro = await this.prisma.standMember.findFirst({ where: { personId: pagoPor, standId } });
    if (!membro) {
      throw new BadRequestException({
        error: 'pago_por_invalido',
        message: 'A pessoa selecionada não faz parte da equipa deste stand.',
      });
    }
  }

  // Fatura partilhada (secção nova, 2026-09-17, "fatura para várias
  // despesas") — quando `invoiceId` vem preenchido, fornecedor/NIF/
  // comprovativo da despesa vêm sempre da fatura (fonte única de verdade),
  // ignorando quaisquer campos equivalentes enviados diretamente no DTO.
  // Mesmo padrão de FinanceService.resolveFatura.
  private async resolveFatura(
    schemaName: string,
    invoiceId?: string,
  ): Promise<{ fornecedorNome: string | null; fornecedorNif: string | null; comprovativoUrl: string | null } | null> {
    if (!invoiceId) return null;
    const invoice = await this.repo.findInvoiceById(schemaName, invoiceId);
    if (!invoice) {
      throw new NotFoundException({ error: 'fatura_nao_encontrada', message: 'Fatura não encontrada.' });
    }
    return { fornecedorNome: invoice.fornecedor_nome, fornecedorNif: invoice.fornecedor_nif, comprovativoUrl: invoice.comprovativo_url };
  }

  async addExpense(user: JwtPayload, vehicleId: string, dto: CreateExpenseDto) {
    await this.findOne(user, vehicleId);
    await this.assertPagoPorValido(user.standId, dto.pagoPor);
    const fatura = await this.resolveFatura(user.schemaName, dto.invoiceId);
    const expense = await this.repo.addExpense(
      user.schemaName,
      vehicleId,
      {
        ...dto,
        fornecedorNome: fatura ? fatura.fornecedorNome ?? undefined : dto.fornecedorNome,
        fornecedorNif: fatura ? fatura.fornecedorNif ?? undefined : dto.fornecedorNif,
        comprovativoUrl: fatura ? fatura.comprovativoUrl : undefined,
      },
      user.sub,
    );
    await this.audit.log(user.schemaName, {
      entidade: 'vehicle_expense',
      entidadeId: expense.id,
      acao: 'criado',
      valorNovo: expense,
      feitoPor: user.sub,
    });
    return expense;
  }

  async listExpenses(user: JwtPayload, vehicleId: string) {
    await this.findOne(user, vehicleId);
    return this.repo.listExpenses(user.schemaName, vehicleId);
  }

  async updateExpense(user: JwtPayload, vehicleId: string, expenseId: string, dto: UpdateExpenseDto) {
    await this.findOne(user, vehicleId);
    const existing = await this.repo.findExpenseById(user.schemaName, vehicleId, expenseId);
    if (!existing) throw new NotFoundException({ error: 'nao_encontrado', message: 'Despesa não encontrada.' });
    await this.assertPagoPorValido(user.standId, dto.pagoPor);

    const updated = await this.repo.updateExpense(user.schemaName, expenseId, {
      categoria: dto.categoria,
      descricao: dto.descricao,
      valor: dto.valor,
      data: dto.data,
      metodo_pagamento: dto.metodoPagamento,
      pago_por: dto.pagoPor,
      reembolsado: dto.reembolsado,
      fornecedor_nome: dto.fornecedorNome,
      fornecedor_nif: dto.fornecedorNif,
      valor_iva: dto.valorIva,
      taxa_iva: dto.taxaIva,
      pago: dto.pago,
      data_vencimento: dto.dataVencimento,
    });
    await this.audit.log(user.schemaName, {
      entidade: 'vehicle_expense',
      entidadeId: expenseId,
      acao: 'atualizado',
      valorAnterior: existing,
      valorNovo: updated,
      feitoPor: user.sub,
    });
    return updated;
  }

  async removeExpense(user: JwtPayload, vehicleId: string, expenseId: string) {
    await this.findOne(user, vehicleId);
    const existing = await this.repo.findExpenseById(user.schemaName, vehicleId, expenseId);
    if (!existing) throw new NotFoundException({ error: 'nao_encontrado', message: 'Despesa não encontrada.' });

    await this.repo.removeExpense(user.schemaName, expenseId);
    await this.audit.log(user.schemaName, {
      entidade: 'vehicle_expense',
      entidadeId: expenseId,
      acao: 'removido',
      valorAnterior: existing,
      feitoPor: user.sub,
    });
  }

  async uploadExpenseComprovativo(user: JwtPayload, vehicleId: string, expenseId: string, foto: Buffer) {
    await this.findOne(user, vehicleId);
    const existing = await this.repo.findExpenseById(user.schemaName, vehicleId, expenseId);
    if (!existing) throw new NotFoundException({ error: 'nao_encontrado', message: 'Despesa não encontrada.' });

    const url = await this.storage.upload(
      `${user.schemaName}/vehicles/${vehicleId}/expenses/${expenseId}/comprovativo.jpg`,
      foto,
      'image/jpeg',
    );
    return this.repo.updateExpense(user.schemaName, expenseId, { comprovativo_url: url });
  }

  async removeExpenseComprovativo(user: JwtPayload, vehicleId: string, expenseId: string) {
    await this.findOne(user, vehicleId);
    const existing = await this.repo.findExpenseById(user.schemaName, vehicleId, expenseId);
    if (!existing) throw new NotFoundException({ error: 'nao_encontrado', message: 'Despesa não encontrada.' });

    return this.repo.updateExpense(user.schemaName, expenseId, { comprovativo_url: null });
  }

  // Só chamado quando o utilizador confirma que as fotos do DUA já estavam
  // cortadas/prontas (mesma regra do CC, secção 23) — caso contrário nunca é
  // chamado e as fotos do DUA nunca chegam a ser guardadas, só os dados
  // extraídos preencheram o formulário do veículo.
  async addDuaPhotos(user: JwtPayload, vehicleId: string, frente: Buffer, verso: Buffer) {
    await this.findOne(user, vehicleId);

    const [frenteUrl, versoUrl] = await Promise.all([
      this.storage.upload(`${user.schemaName}/vehicles/${vehicleId}/dua-frente.jpg`, frente, 'image/jpeg'),
      this.storage.upload(`${user.schemaName}/vehicles/${vehicleId}/dua-verso.jpg`, verso, 'image/jpeg'),
    ]);

    const [frentePhoto, versoPhoto] = await Promise.all([
      this.repo.addPhoto(user.schemaName, vehicleId, frenteUrl, 'dua_frente'),
      this.repo.addPhoto(user.schemaName, vehicleId, versoUrl, 'dua_verso'),
    ]);

    return [frentePhoto, versoPhoto];
  }

  // Galeria de fotos do veículo (distinta das fotos do DUA) — usada em
  // anúncios/banners, nunca a mesma coisa que a digitalização do documento.
  async listGalleryPhotos(user: JwtPayload, vehicleId: string) {
    await this.findOne(user, vehicleId);
    return this.repo.listPhotos(user.schemaName, vehicleId, 'foto_viatura');
  }

  async addGalleryPhoto(user: JwtPayload, vehicleId: string, foto: Buffer) {
    await this.findOne(user, vehicleId);
    const url = await this.storage.upload(
      `${user.schemaName}/vehicles/${vehicleId}/gallery/${randomUUID()}.jpg`,
      foto,
      'image/jpeg',
    );
    return this.repo.addPhoto(user.schemaName, vehicleId, url, 'foto_viatura');
  }

  async removeGalleryPhoto(user: JwtPayload, vehicleId: string, photoId: string) {
    await this.findOne(user, vehicleId);
    const existing = await this.repo.findPhotoById(user.schemaName, vehicleId, photoId);
    if (!existing || existing.tipo !== 'foto_viatura') {
      throw new NotFoundException({ error: 'nao_encontrado', message: 'Foto não encontrada.' });
    }
    await this.repo.removePhoto(user.schemaName, photoId);
  }

  // Documentos do veículo (seguro/inspeção) — anexáveis no ato da compra ou
  // depois, cada tipo é a sua própria mini-galeria (ver comentário no
  // controller). Sem data de validade por agora, pedido explícito do
  // utilizador.
  async listDocuments(user: JwtPayload, vehicleId: string) {
    await this.findOne(user, vehicleId);
    const [seguro, inspecao, duaFrente, duaVerso] = await Promise.all([
      this.repo.listPhotos(user.schemaName, vehicleId, 'seguro'),
      this.repo.listPhotos(user.schemaName, vehicleId, 'inspecao'),
      this.repo.listPhotos(user.schemaName, vehicleId, 'dua_frente'),
      this.repo.listPhotos(user.schemaName, vehicleId, 'dua_verso'),
    ]);
    return { seguro, inspecao, dua_frente: duaFrente, dua_verso: duaVerso };
  }

  async addDocument(user: JwtPayload, vehicleId: string, tipo: DocumentoTipo, foto: Buffer) {
    await this.findOne(user, vehicleId);
    const url = await this.storage.upload(
      `${user.schemaName}/vehicles/${vehicleId}/documents/${randomUUID()}.jpg`,
      foto,
      'image/jpeg',
    );
    return this.repo.addPhoto(user.schemaName, vehicleId, url, tipo);
  }

  async removeDocument(user: JwtPayload, vehicleId: string, photoId: string) {
    await this.findOne(user, vehicleId);
    const existing = await this.repo.findPhotoById(user.schemaName, vehicleId, photoId);
    if (!existing || !DOCUMENTO_TIPOS.includes(existing.tipo as DocumentoTipo)) {
      throw new NotFoundException({ error: 'nao_encontrado', message: 'Documento não encontrado.' });
    }
    await this.repo.removePhoto(user.schemaName, photoId);
  }

  private toSnakeCase(camel: string): string {
    return camel.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
  }
}
