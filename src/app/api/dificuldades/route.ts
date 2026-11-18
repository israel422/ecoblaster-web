import { NextResponse } from "next/server";
import { db } from "@/lib/db/client";
import { registros } from "@/lib/db/schema";
import { isAdmin, OPERADORES, OPERADORES_INATIVOS } from "@/lib/config/operadores";
import { URL_CRONOGRAMA_CSV } from "@/lib/obras/coordenadaCronograma";

// Indicador "Rocha / Explosivo" (Israel, 18/11/2026), lido da planilha de programação (aba PROGRAMAÇÃO):
// - vale a linha com I (TIPO DE SERVIÇO) = OBRA e sem "SIM" em R (DELETADO);
// - apontamento = F (MOTIVO) "CV EM ROCHA" (vai o operador de Retro) ou "NECESSIDADE DE EXPLOSIVO"
//   (e a variação digitada errada "NECESSIDADEDE EXPLOXIVO") — vai o Blaster;
// - por mês (D = DATA), uma linha por obra e dificuldade: o primeiro dia apontado no mês;
// - ida = primeiro registro no Ecoblaster dessa obra, a partir do dia apontado, de operador da categoria certa;
// - conclusão = primeiro dia com E (STATUS) = CONCLUÍDA, a partir do dia apontado;
// - base (PETROLINA / OURICURI / SERRA TALHADA) = coluna K (UTD) do Cronograma de Obras pelo número da obra;
//   se a obra não estiver lá, vale a UTD mais comum do município (coluna Q da Programação × coluna J do Cronograma).
const PLANILHA = process.env.PROGRAMACAO_ID || "1QeUT5egUh1RnUTTmfiC5wSPx88VDMazqncFR8sEslAE";
const GID = process.env.PROGRAMACAO_GID || "1432323518";
const URL_CSV = `https://docs.google.com/spreadsheets/d/${PLANILHA}/export?format=csv&gid=${GID}`;
const COL = { obra: 1, data: 3, status: 4, motivo: 5, tipoServico: 8, municipio: 16, deletado: 17 };
const CRONO = { obra: 5, municipio: 9, utd: 10 }; // F, J, K

type Tipo = "rocha" | "explosivo";
const CATEGORIA: Record<Tipo, string> = { rocha: "Retroescavadeira", explosivo: "Blaster" };

const chave = (s: string) => s.replace(/\D/g, "").replace(/^0+/, "");
const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().trim();

function tipoDoMotivo(m: string): Tipo | null {
  const t = semAcento(m);
  if (t.includes("ROCHA")) return "rocha";
  if (t.includes("EXPLOSIVO") || t.includes("EXPLOXIVO")) return "explosivo";
  return null;
}

// dd/mm/aaaa → aaaa-mm-dd
function iso(d: string): string | null {
  const m = d.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null;
}

// CSV com aspas (campos com vírgula e quebra de linha)
function lerCsv(texto: string): string[][] {
  const linhas: string[][] = [];
  let linha: string[] = [], campo = "", aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (aspas) {
      if (c === '"') {
        if (texto[i + 1] === '"') { campo += '"'; i++; } else aspas = false;
      } else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === ",") { linha.push(campo); campo = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && texto[i + 1] === "\n") i++;
      linha.push(campo); linhas.push(linha); linha = []; campo = "";
    } else campo += c;
  }
  if (campo || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas;
}

interface Dificuldade {
  mes: string; // aaaa-mm
  obra: string;
  base: string;
  municipio: string;
  tipo: Tipo;
  apontado: string;
  ida: string | null;
  operadorIda: string | null;
  concluida: string | null;
}

async function baixar(url: string, nome: string): Promise<string> {
  try {
    const r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`Google respondeu ${r.status}`);
    const texto = await r.text();
    if (texto.trimStart().startsWith("<")) throw new Error("sem acesso por link");
    return texto;
  } catch (e) {
    throw new Error(`Não consegui ler a planilha ${nome}: ${(e as Error).message}`);
  }
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  if (!isAdmin(searchParams.get("cpf") || "")) {
    return NextResponse.json({ erro: "Não autorizado" }, { status: 403 });
  }
  const dataInicio = searchParams.get("dataInicio") || "";
  const dataFim = searchParams.get("dataFim") || "";

  let texto: string, textoCrono: string;
  try {
    [texto, textoCrono] = await Promise.all([baixar(URL_CSV, "de programação"), baixar(URL_CRONOGRAMA_CSV, "Cronograma de Obras")]);
  } catch (e) {
    return NextResponse.json({ erro: (e as Error).message }, { status: 502 });
  }

  // Base de cada obra (UTD do Cronograma) e, de reserva, a UTD mais comum de cada município
  const utdObra = new Map<string, string>();
  const utdMunicipio = new Map<string, Map<string, number>>();
  for (const l of lerCsv(textoCrono).slice(1)) {
    const utd = semAcento(l[CRONO.utd] ?? "");
    if (!utd) continue;
    const obra = chave(l[CRONO.obra] ?? "");
    if (obra) utdObra.set(obra, utd);
    const mun = semAcento(l[CRONO.municipio] ?? "");
    if (!mun) continue;
    const c = utdMunicipio.get(mun) ?? new Map<string, number>();
    c.set(utd, (c.get(utd) ?? 0) + 1);
    utdMunicipio.set(mun, c);
  }
  const baseDe = (obra: string, municipio: string) => {
    const porObra = utdObra.get(obra);
    if (porObra) return porObra;
    const c = utdMunicipio.get(municipio);
    return c ? [...c.entries()].sort((a, b) => b[1] - a[1])[0][0] : "SEM BASE";
  };

  const conclusoes = new Map<string, string[]>();
  const apontamentos = new Map<string, Dificuldade>();
  for (const l of lerCsv(texto).slice(1)) {
    if (semAcento(l[COL.tipoServico] ?? "") !== "OBRA" || semAcento(l[COL.deletado] ?? "") === "SIM") continue;
    const data = iso(l[COL.data] ?? "");
    const obra = chave(l[COL.obra] ?? "");
    if (!data || !obra) continue;
    if (semAcento(l[COL.status] ?? "").startsWith("CONCLU")) {
      const lista = conclusoes.get(obra) ?? [];
      lista.push(data);
      conclusoes.set(obra, lista);
    }
    const tipo = tipoDoMotivo(l[COL.motivo] ?? "");
    if (!tipo) continue;
    if ((dataInicio && data < dataInicio) || (dataFim && data > dataFim)) continue;
    const mes = data.slice(0, 7);
    const k = `${mes}|${obra}|${tipo}`;
    const atual = apontamentos.get(k);
    if (!atual || data < atual.apontado) {
      const municipio = semAcento(l[COL.municipio] ?? "");
      apontamentos.set(k, { mes, obra, base: baseDe(obra, municipio), municipio, tipo, apontado: data, ida: null, operadorIda: null, concluida: null });
    }
  }

  // Idas pelo Ecoblaster: categoria de cada operador (inclui os desligados, para o histórico)
  const categoria = new Map([...OPERADORES, ...OPERADORES_INATIVOS].map((o) => [o.nome, o.categoria]));
  const idas = new Map<string, { data: string; operador: string }[]>();
  const regs = await db.select({ data: registros.data, obra: registros.obra, operador: registros.operador }).from(registros);
  for (const r of regs) {
    const cat = categoria.get(r.operador);
    if (!cat) continue;
    const k = `${chave(r.obra)}|${cat}`;
    const lista = idas.get(k) ?? [];
    lista.push({ data: r.data, operador: r.operador });
    idas.set(k, lista);
  }

  const lista = [...apontamentos.values()].map((d) => {
    const ida = (idas.get(`${d.obra}|${CATEGORIA[d.tipo]}`) ?? [])
      .filter((x) => x.data >= d.apontado)
      .sort((a, b) => a.data.localeCompare(b.data))[0];
    const fim = (conclusoes.get(d.obra) ?? []).filter((x) => x >= d.apontado).sort()[0];
    return { ...d, ida: ida?.data ?? null, operadorIda: ida?.operador ?? null, concluida: fim ?? null };
  });
  lista.sort((a, b) => b.mes.localeCompare(a.mes) || a.apontado.localeCompare(b.apontado) || a.obra.localeCompare(b.obra));
  return NextResponse.json(lista);
}
