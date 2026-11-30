import { neon } from "@neondatabase/serverless";

// Justificativa da obra apontada como CV em rocha / necessidade de explosivo que foi CONCLUÍDA sem nenhuma
// equipe de escavação ir (sem Retro, sem Blaster, sem KLC). Uma por obra + dificuldade + mês do apontamento.
const sql = neon(process.env.DATABASE_URL!);

export interface JustificativaDificuldade {
  obra: string;
  tipo: string; // rocha | explosivo
  mes: string; // aaaa-mm
  texto: string;
  criadoPor: string;
  criadoEm: string;
}

let pronta: Promise<unknown> | null = null;
function garantirTabela() {
  pronta ??= sql`CREATE TABLE IF NOT EXISTS justificativas_dificuldade (
    obra text NOT NULL,
    tipo text NOT NULL,
    mes text NOT NULL,
    texto text NOT NULL,
    criado_por text NOT NULL,
    criado_em timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (obra, tipo, mes)
  )`.catch((e) => {
    pronta = null;
    throw e;
  });
  return pronta;
}

type Linha = { obra: string; tipo: string; mes: string; texto: string; criado_por: string; criado_em: string };

export async function listarJustificativasDificuldade(): Promise<JustificativaDificuldade[]> {
  await garantirTabela();
  const linhas = (await sql`SELECT obra, tipo, mes, texto, criado_por, criado_em::text AS criado_em FROM justificativas_dificuldade`) as Linha[];
  return linhas.map((l) => ({ obra: l.obra, tipo: l.tipo, mes: l.mes, texto: l.texto, criadoPor: l.criado_por, criadoEm: l.criado_em }));
}

export async function salvarJustificativaDificuldade(j: { obra: string; tipo: string; mes: string; texto: string; criadoPor: string }) {
  await garantirTabela();
  await sql`INSERT INTO justificativas_dificuldade (obra, tipo, mes, texto, criado_por)
    VALUES (${j.obra}, ${j.tipo}, ${j.mes}, ${j.texto}, ${j.criadoPor})
    ON CONFLICT (obra, tipo, mes) DO UPDATE SET texto = EXCLUDED.texto, criado_por = EXCLUDED.criado_por, criado_em = now()`;
}

export async function apagarJustificativaDificuldade(obra: string, tipo: string, mes: string) {
  await garantirTabela();
  await sql`DELETE FROM justificativas_dificuldade WHERE obra = ${obra} AND tipo = ${tipo} AND mes = ${mes}`;
}
