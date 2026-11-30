import { neon } from "@neondatabase/serverless";
import { lerCsv, lerPlanilhaComCopia, type LeituraPlanilha } from "@/lib/planilhas/copiaPlanilha";

// Coordenada de cada obra na planilha CRONOGRAMA DE OBRAS - CELPE (aba CONSTRUÇÃO, compartilhada
// por link): F = SAP, AJ = latitude, AK = longitude. É o plano B quando a foto fica sem GPS —
// em hipótese alguma uma foto de cava fica sem coordenada.
// Todo dia às 5h (cron /api/cron/coordenadas) a lista é copiada para a tabela obras_coordenadas —
// uma linha por obra (a que tem coordenada) e sem as obras já prontas (NOTA ENCERRADA, CONCLUÍDA, ENERGIZADA);
// o app consulta essa cópia (não depende da planilha na hora da foto).
const PLANILHA = process.env.CRONOGRAMA_ID || "15dvHw_RSdy-fovCuECMSe9CI3UYSNmUeyO7u-9qs9W0";
const GID = process.env.CRONOGRAMA_GID || "1196101802";
export const URL_CRONOGRAMA_CSV = `https://docs.google.com/spreadsheets/d/${PLANILHA}/export?format=csv&gid=${GID}`;
const COL_SAP = 5, COL_STATUS = 16, COL_LAT = 35, COL_LON = 36; // F, Q (STATUS PLANEJAMENTO), AJ, AK
// Colunas guardadas na cópia de reserva: as daqui + A, J, K, P da aba Rocha / Explosivo
const COLUNAS_COPIA = [0, 5, 9, 10, 15, 16, 35, 36];

// Cronograma do Google, ou a última cópia salva se o Google demorar (ele às vezes passa de 2 min)
// usarCopiaAteMin: aceita a cópia salva há menos de X minutos sem nem chamar o Google (o cron passa 0).
export const lerCronograma = (timeoutMs = 25_000, usarCopiaAteMin = 0): Promise<LeituraPlanilha> =>
  lerPlanilhaComCopia("Cronograma de Obras", URL_CRONOGRAMA_CSV, COLUNAS_COPIA, { timeoutMs, minLinhas: 100, usarCopiaAteMin });
// Obra já pronta não precisa de coordenada de reserva (não vai ter mais foto de cava)
const PRONTA = new Set(["NOTA ENCERRADA", "CONCLUÍDA", "CONCLUIDA", "ENERGIZADA"]);
const VELHA_HORAS = 36; // cópia mais velha que isso (cron falhou): atualiza na hora

const sql = neon(process.env.DATABASE_URL!);
let tabelaPronta: Promise<unknown> | null = null;
const garantirTabela = () =>
  (tabelaPronta ??= sql`CREATE TABLE IF NOT EXISTS obras_coordenadas (
    codigo text PRIMARY KEY,
    lat double precision NOT NULL,
    lon double precision NOT NULL,
    atualizado_em timestamptz NOT NULL DEFAULT now()
  )`.catch((e) => {
    tabelaPronta = null;
    throw e;
  }));

export const chaveObra = (codigo: string) => codigo.replace(/\D/g, "").replace(/^0+/, "");

// ativas: uma linha por obra (a que tem coordenada), sem as obras prontas — é o que vai para o banco.
// todas: inclui as prontas — só para consulta pontual, se uma obra recém-encerrada ainda tiver foto.
async function lerPlanilha(timeoutMs?: number): Promise<{ ativas: Map<string, [number, number]>; todas: Map<string, [number, number]>; copiaDe: string | null }> {
  const { texto, copiaDe } = await lerCronograma(timeoutMs);
  const todas = new Map<string, [number, number]>();
  const prontas = new Set<string>();
  for (const l of lerCsv(texto).slice(1)) {
    const sap = chaveObra(l[COL_SAP] ?? "");
    if (!sap) continue;
    if (PRONTA.has((l[COL_STATUS] ?? "").trim().toUpperCase())) prontas.add(sap);
    const lat = Number((l[COL_LAT] ?? "").trim().replace(",", "."));
    const lon = Number((l[COL_LON] ?? "").trim().replace(",", "."));
    // só Pernambuco (descarta "-", vazio e coordenada trocada); obra repetida: fica a 1ª linha com coordenada
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -10 || lat > -6.5 || lon < -42 || lon > -34) continue;
    if (!todas.has(sap)) todas.set(sap, [lat, lon]);
  }
  const ativas = new Map([...todas].filter(([sap]) => !prontas.has(sap)));
  return { ativas, todas, copiaDe };
}

// Cópia em memória da planilha inteira (1 h), para a consulta pontual de obra pronta
let leituraCompleta: { em: number; todas: Map<string, [number, number]> } | null = null;
async function coordenadaDeObraPronta(sap: string): Promise<[number, number] | undefined> {
  if (!leituraCompleta || Date.now() - leituraCompleta.em > 3600_000) leituraCompleta = { em: Date.now(), todas: (await lerPlanilha()).todas };
  return leituraCompleta.todas.get(sap);
}

// Copia a planilha para o banco (substitui a lista inteira). Usado pelo cron das 5h.
// O cron espera o Google por mais tempo; se mesmo assim só vier a cópia, mantém a lista que já está no banco.
export async function atualizarCoordenadas(timeoutMs?: number): Promise<{ obras: number }> {
  await garantirTabela();
  const { ativas: mapa, todas, copiaDe } = await lerPlanilha(timeoutMs);
  if (copiaDe) throw new Error(`Google não respondeu; coordenadas mantidas (cópia da planilha de ${copiaDe})`);
  if (todas.size < 100) throw new Error(`cronograma veio com só ${todas.size} obras — cópia mantida`);
  const codigos = [...mapa.keys()];
  const lats = codigos.map((c) => mapa.get(c)![0]);
  const lons = codigos.map((c) => mapa.get(c)![1]);
  await sql.transaction([
    sql`DELETE FROM obras_coordenadas`,
    sql`INSERT INTO obras_coordenadas (codigo, lat, lon)
        SELECT * FROM unnest(${codigos}::text[], ${lats}::float8[], ${lons}::float8[])`,
  ]);
  return { obras: codigos.length };
}

// Garante que a cópia existe e não está velha (se o cron falhou, atualiza agora)
async function copiaEmDia() {
  await garantirTabela();
  const [r] = await sql`SELECT count(*)::int AS n, max(atualizado_em) AS em FROM obras_coordenadas`;
  const velha = !r?.n || Date.now() - new Date(r.em).getTime() > VELHA_HORAS * 3600_000;
  if (!velha) return;
  const atualizar = atualizarCoordenadas().catch((err) => console.error("Falha ao atualizar coordenadas do cronograma:", err));
  // com cópia (mesmo velha) responde na hora e atualiza por trás; sem nenhuma cópia, espera
  if (!r?.n) await atualizar;
}

export async function coordenadaDaObra(codigo: string): Promise<{ lat: number; lon: number } | null> {
  try {
    await copiaEmDia();
    const sap = chaveObra(codigo);
    const [r] = await sql`SELECT lat, lon FROM obras_coordenadas WHERE codigo = ${sap}`;
    if (r) return { lat: Number(r.lat), lon: Number(r.lon) };
    // não está no banco: pode ser obra encerrada hoje com foto atrasada — consulta a planilha só para ela
    const c = await coordenadaDeObraPronta(sap);
    return c ? { lat: c[0], lon: c[1] } : null;
  } catch (err) {
    console.error("Falha ao consultar coordenada da obra:", err);
    return null;
  }
}

// Lista inteira (para o celular guardar e usar sem internet): { "478604": [-7.92795, -38.95975], ... }
export async function todasCoordenadas(): Promise<{ em: string | null; obras: Record<string, [number, number]> }> {
  await copiaEmDia();
  const linhas = await sql`SELECT codigo, lat, lon, atualizado_em FROM obras_coordenadas`;
  const obras: Record<string, [number, number]> = {};
  for (const l of linhas) obras[l.codigo] = [Math.round(Number(l.lat) * 1e6) / 1e6, Math.round(Number(l.lon) * 1e6) / 1e6];
  return { em: linhas[0]?.atualizado_em ? new Date(linhas[0].atualizado_em).toISOString() : null, obras };
}

export const MOTIVO_GPS: Record<string, string> = {
  permissao_negada: "localização bloqueada para o Ecoblaster no celular",
  gps_desligado: "GPS do celular desligado",
  sem_sinal: "sem sinal de GPS",
  sem_suporte: "navegador sem localização",
  foto_da_galeria: "foto escolhida da galeria (não foi tirada na hora)",
};

// De onde veio a coordenada quando não foi o GPS normal do celular
export const ORIGEM_GPS: Record<string, string> = {
  planilha: "coordenada da obra no Cronograma de Obras",
  exif: "GPS gravado na foto (galeria/câmera)",
  cava: "GPS de outra foto da mesma cava",
  turno: "média do GPS do turno",
  proximo: "último GPS do operador no dia (obra fora do cronograma)",
  carimbo: "GPS lido do carimbo da foto",
};

// GPS do celular mais longe que isso da coordenada da obra no Cronograma = foto acusada como "longe da obra"
export const LIMITE_LONGE_KM = 3;

export function distanciaKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}
