import { IsBoolean, IsDateString, IsInt, IsNumber, IsOptional, IsString, Min } from 'class-validator';

// Campos que o vendedor pode editar quando `vendedor_pode_editar_preco_kms = true`.
// Sem precoCompra: o preço de compra é só para owners (nem o veem).
export const CAMPOS_EDITAVEIS_POR_VENDEDOR = ['precoVendaRecomendado', 'kms'] as const;

export class UpdateVehicleDto {
  @IsOptional()
  @IsString()
  versao?: string;

  @IsOptional()
  @IsString()
  cor?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  kms?: number;

  @IsOptional()
  @IsNumber()
  precoCompra?: number;

  @IsOptional()
  @IsNumber()
  precoVendaRecomendado?: number;

  @IsOptional()
  @IsString()
  dataPrimeiraMatricula?: string;

  @IsOptional()
  @IsInt()
  numLugares?: number;

  @IsOptional()
  @IsBoolean()
  importado?: boolean;

  // IUC e inspeção — `null` limpa o campo (a app manda sempre as 3 chaves).
  @IsOptional()
  @IsDateString({ strict: true })
  iucData?: string | null;

  @IsOptional()
  @IsNumber()
  @Min(0)
  iucValor?: number | null;

  @IsOptional()
  @IsDateString({ strict: true })
  inspecaoData?: string | null;
}
