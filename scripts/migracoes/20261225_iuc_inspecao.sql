-- IUC e inspeção nos veículos (2026-12-25) — para os stands que já existiam
-- (os novos recebem as colunas por src/tenant/tenant-schema.sql).
-- Aditiva e repetível: só acrescenta colunas vazias, não mexe em dados.
-- Correr uma vez no SQL Editor do Supabase.
DO $$
DECLARE s TEXT;
BEGIN
  FOR s IN SELECT schema_name FROM public.stands LOOP
    EXECUTE format(
      'ALTER TABLE %I.vehicles
         ADD COLUMN IF NOT EXISTS iuc_data DATE,
         ADD COLUMN IF NOT EXISTS iuc_valor NUMERIC(10,2),
         ADD COLUMN IF NOT EXISTS inspecao_data DATE',
      s
    );
  END LOOP;
END $$;

-- Confirmação: deve mostrar 3 linhas por stand.
SELECT table_schema, column_name
FROM information_schema.columns
WHERE table_name = 'vehicles' AND column_name IN ('iuc_data', 'iuc_valor', 'inspecao_data')
ORDER BY table_schema, column_name;
