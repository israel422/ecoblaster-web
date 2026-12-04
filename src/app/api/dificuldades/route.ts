import { NextResponse } from "next/server";
import { db } from "@/lib/db/client";
import { registros } from "@/lib/db/schema";
import { isAdmin, OPERADORES, OPERADORES_INATIVOS } from "@/lib/config/operadores";
import { lerCronograma } from "@/lib/obras/coordenadaCronograma";
import { lerCsv, lerPlanilhaComCopia } from "@/lib/planilhas/copiaPlanilha";

export const maxDuration = 60;
import { listarServicosTerceiros } from "@/lib/terceiros/servicosTerceiros";
import { listarJustificativasDificuldade } from "@/lib/dificuldades/justificativasDificuldade";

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
// Valor da obra = coluna P (VALOR OBRA) do Cronograma. A obra se repete uma vez por mês de carteira (coluna A = início do mês)
// e o valor muda entre os meses: vale o do mesmo mês do apontamento; se não tiver (ou for 0), o mais recente acima de zero.
const CRONO = { mesCarteira: 0, obra: 5, municipio: 9, utd: 10, valor: 15 }; // A, F, J, K, P
// "48.702,03" → 48702.03
const numeroBr = (s: string) => Number(s.replace(/[^\d,-]/g, "").replace(",", ".")) || 0;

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

interface Dificuldade {
  mes: string; // aaaa-mm
  obra: string;
  base: string;
  municipio: string;
  valor: number | null;
  tipo: Tipo;
  apontado: string;
  ida: string | null;
  operadorIda: string | null;
  concluida: string | null;
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  if (!isAdmin(searchParams.get("cpf") || "")) {
    return NextResponse.json({ erro: "Não autorizado" }, { status: 403 });
  }
  const dataInicio = searchParams.get("dataInicio") || "";
  const dataFim = searchParams.get("dataFim") || "";

  // Google lento ou fora: usa a última cópia salva de cada planilha e avisa na tela de quando ela é
  let texto: string, textoCrono: string;
  const avisos: string[] = [];
  try {
    const [prog, crono] = await Promise.all([
      lerPlanilhaComCopia("Programação", URL_CSV, Object.values(COL)),
      lerCronograma(20_000, 6 * 60), // o Cronograma muda pouco no dia: cópia de até 6 h vale, sem esperar o Google
    ]);
    texto = prog.texto;
    textoCrono = crono.texto;
    for (const [nome, l] of [["Programação", prog], ["Cronograma de Obras", crono]] as const) {
      if (l.copiaDe) avisos.push(`${nome}: ${l.falha}; usei a cópia de ${new Date(l.copiaDe).toLocaleString("pt-BR", { timeZone: "America/Recife", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`);
    }
  } catch (e) {
    return NextResponse.json({ erro: (e as Error).message }, { status: 502 });
  }

  // Base de cada obra (UTD do Cronograma) e, de reserva, a UTD mais comum de cada município
  const utdObra = new Map<string, string>();
  const utdMunicipio = new Map<string, Map<string, number>>();
  const valores = new Map<string, { mes: string; valor: number }[]>(); // obra → valor em cada mês de carteira (só > 0)
  for (const l of lerCsv(textoCrono).slice(1)) {
    const obra = chave(l[CRONO.obra] ?? "");
    const valor = numeroBr(l[CRONO.valor] ?? "");
    const mesCarteira = iso(l[CRONO.mesCarteira] ?? "")?.slice(0, 7);
    if (obra && valor > 0 && mesCarteira) {
      const v = valores.get(obra) ?? [];
      v.push({ mes: mesCarteira, valor });
      valores.set(obra, v);
    }
    const utd = semAcento(l[CRONO.utd] ?? "");
    if (!utd) continue;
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
  const valorDe = (obra: string, mes: string) => {
    const v = valores.get(obra);
    if (!v?.length) return null;
    return (v.find((x) => x.mes === mes) ?? [...v].sort((a, b) => b.mes.localeCompare(a.mes))[0]).valor;
  };

  // Todas as marcações (sem filtro de data) e as conclusões de cada obra
  const conclusoes = new Map<string, string[]>();
  const marcacoes = new Map<string, { data: string; municipio: string }[]>(); // obra|tipo → marcações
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
    const k = `${obra}|${tipo}`;
    const lista = marcacoes.get(k) ?? [];
    lista.push({ data, municipio: semAcento(l[COL.municipio] ?? "") });
    marcacoes.set(k, lista);
  }

  // Israel, 04/12/2026: o relógio começa na PRIMEIRA vez que a obra foi marcada com rocha/explosivo e só zera
  // quando ela é concluída. Remarcar não reinicia a contagem. O filtro de datas só escolhe quais obras aparecem
  // (as que tiveram marcação no período); o mês da tela é o da primeira marcação dentro do período.
  const apontamentos: (Dificuldade & { remarcacoes: number })[] = [];
  for (const [k, lista] of marcacoes) {
    const [obra, tipo] = k.split("|") as [string, Tipo];
    const datas = [...new Set(lista.map((x) => x.data))].sort();
    const fins = (conclusoes.get(obra) ?? []).slice().sort();
    let i = 0;
    while (i < datas.length) {
      const inicio = datas[i];
      const fim = fins.find((f) => f >= inicio) ?? null;
      const doEpisodio = datas.filter((d) => d >= inicio && (!fim || d <= fim));
      i += doEpisodio.length;
      const noPeriodo = doEpisodio.filter((d) => (!dataInicio || d >= dataInicio) && (!dataFim || d <= dataFim));
      if (!noPeriodo.length) continue;
      const mes = noPeriodo[0].slice(0, 7);
      const municipio = lista.find((x) => x.data === inicio)?.municipio ?? "";
      apontamentos.push({
        mes, obra, base: baseDe(obra, municipio), municipio, valor: valorDe(obra, mes), tipo,
        apontado: inicio, ida: null, operadorIda: null, concluida: fim, remarcacoes: doEpisodio.length - 1,
      });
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
  // Serviço da KLC (lançado à mão pelo admin) conta como ida para rocha e para explosivo
  for (const s of await listarServicosTerceiros()) {
    for (const cat of Object.values(CATEGORIA)) {
      const k = `${chave(s.obra)}|${cat}`;
      const lista = idas.get(k) ?? [];
      lista.push({ data: s.data, operador: `${s.empresa} (${s.cavas} cava${s.cavas > 1 ? "s" : ""})` });
      idas.set(k, lista);
    }
  }

  // Justificativa de obra concluída sem nenhuma equipe de escavação ir
  const justificativas = new Map((await listarJustificativasDificuldade()).map((j) => [`${j.obra}|${j.tipo}|${j.mes}`, j]));

  const lista = [...apontamentos.values()].map((d) => {
    const ida = (idas.get(`${d.obra}|${CATEGORIA[d.tipo]}`) ?? [])
      .filter((x) => x.data >= d.apontado)
      .sort((a, b) => a.data.localeCompare(b.data))[0];
    const fim = (conclusoes.get(d.obra) ?? []).filter((x) => x >= d.apontado).sort()[0];
    const j = justificativas.get(`${d.obra}|${d.tipo}|${d.mes}`);
    return {
      ...d, ida: ida?.data ?? null, operadorIda: ida?.operador ?? null, concluida: fim ?? null,
      justificativa: j ? { texto: j.texto, por: j.criadoPor } : null,
    };
  });
  lista.sort((a, b) => b.mes.localeCompare(a.mes) || a.apontado.localeCompare(b.apontado) || a.obra.localeCompare(b.obra));
  // continua sendo uma lista (o formato que a tela já lê); o aviso de cópia vai no cabeçalho
  return NextResponse.json(lista, avisos.length ? { headers: { "X-Aviso-Planilha": encodeURIComponent(avisos.join(" · ")) } } : undefined);
}
