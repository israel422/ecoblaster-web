import { neon } from "@neondatabase/serverless";

// Serviço feito por empresa de fora (KLC — outra empresa que ajuda nas obras de rocha/explosivo quando precisa).
// Não tem operador nem foto no Ecoblaster: o admin lança só obra, quantidade de cavas e data, para registro.
// Conta como "ida" na aba Rocha / Explosivo do Painel de Indicadores.
const sql = neon(process.env.DATABASE_URL!);

export const EMPRESAS_TERCEIRAS = ["KLC"] as const;

export interface ServicoTerceiro {
  id: number;
  empresa: string;
  obra: string;
  data: string; // aaaa-mm-dd
  cavas: number;
  observacao: string | null;
  criadoPor: string;
  criadoEm: string;
}

let pronta: Promise<unknown> | null = null;
function garantirTabela() {
  pronta ??= sql`CREATE TABLE IF NOT EXISTS servicos_terceiros (
    id serial PRIMARY KEY,
    empresa text NOT NULL,
    obra text NOT NULL,
    data date NOT NULL,
    cavas integer NOT NULL,
    observacao text,
    criado_por text NOT NULL,
    criado_em timestamptz NOT NULL DEFAULT now()
  )`.catch((e) => {
    pronta = null;
    throw e;
  });
  return pronta;
}

type Linha = { id: number; empresa: string; obra: string; data: string; cavas: number; observacao: string | null; criado_por: string; criado_em: string };
const converter = (l: Linha): ServicoTerceiro => ({
  id: l.id, empresa: l.empresa, obra: l.obra, data: l.data, cavas: l.cavas, observacao: l.observacao, criadoPor: l.criado_por, criadoEm: l.criado_em,
});

export async function listarServicosTerceiros(dataInicio?: string, dataFim?: string): Promise<ServicoTerceiro[]> {
  await garantirTabela();
  const linhas = (await sql`SELECT id, empresa, obra, data::text AS data, cavas, observacao, criado_por, criado_em::text AS criado_em
    FROM servicos_terceiros
    WHERE (${dataInicio || null}::date IS NULL OR data >= ${dataInicio || null}::date)
      AND (${dataFim || null}::date IS NULL OR data <= ${dataFim || null}::date)
    ORDER BY data DESC, id DESC`) as Linha[];
  return linhas.map(converter);
}

export async function criarServicoTerceiro(s: { empresa: string; obra: string; data: string; cavas: number; observacao: string | null; criadoPor: string }) {
  await garantirTabela();
  const [l] = (await sql`INSERT INTO servicos_terceiros (empresa, obra, data, cavas, observacao, criado_por)
    VALUES (${s.empresa}, ${s.obra}, ${s.data}, ${s.cavas}, ${s.observacao}, ${s.criadoPor})
    RETURNING id, empresa, obra, data::text AS data, cavas, observacao, criado_por, criado_em::text AS criado_em`) as Linha[];
  return converter(l);
}

export async function apagarServicoTerceiro(id: number) {
  await garantirTabela();
  await sql`DELETE FROM servicos_terceiros WHERE id = ${id}`;
}
