import { neon } from "@neondatabase/serverless";

// Planilha do Google lida "ao vivo", com cópia de reserva no banco (30/11/2026).
// O Google às vezes leva mais de 2 minutos para exportar o Cronograma de Obras (outras vezes 11 s),
// e a tela dava "The operation was aborted due to timeout". Agora toda leitura que dá certo
// guarda uma cópia (só as colunas usadas) na tabela planilhas_copia; se o Google demorar ou falhar,
// o app usa a última cópia e avisa de quando ela é.
const sql = neon(process.env.DATABASE_URL!);

let tabelaPronta: Promise<unknown> | null = null;
const garantirTabela = () =>
  (tabelaPronta ??= sql`CREATE TABLE IF NOT EXISTS planilhas_copia (
    nome text PRIMARY KEY,
    texto text NOT NULL,
    atualizado_em timestamptz NOT NULL DEFAULT now()
  )`.catch((e) => {
    tabelaPronta = null;
    throw e;
  }));

export interface LeituraPlanilha {
  texto: string;
  /** null = veio do Google agora; data ISO = Google falhou e veio da cópia salva nessa hora */
  copiaDe: string | null;
  /** motivo da falha do Google quando usou a cópia */
  falha?: string;
}

// CSV com aspas (campos com vírgula e quebra de linha)
export function lerCsv(texto: string): string[][] {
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

// Mantém só as colunas usadas, nas MESMAS posições (as outras ficam vazias), para a cópia ficar pequena
// sem mudar os índices de quem lê.
function enxugar(texto: string, colunas: number[]): string {
  const ultima = Math.max(...colunas);
  const manter = new Set(colunas);
  const q = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return lerCsv(texto)
    .map((l) => Array.from({ length: ultima + 1 }, (_, i) => (manter.has(i) ? q(l[i] ?? "") : "")).join(","))
    .join("\n");
}

async function baixar(url: string, timeoutMs: number): Promise<string> {
  const r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`Google respondeu ${r.status}`);
  const texto = await r.text();
  if (texto.trimStart().startsWith("<")) throw new Error("sem acesso por link");
  return texto;
}

const motivo = (e: unknown) => {
  const m = (e as Error)?.message ?? String(e);
  return /abort|timeout/i.test(m) ? "o Google demorou demais para responder" : m;
};

/**
 * Lê a planilha do Google; se falhar ou demorar mais que timeoutMs, usa a última cópia salva.
 * Só dá erro se o Google falhar E ainda não existir cópia.
 */
export async function lerPlanilhaComCopia(
  nome: string,
  url: string,
  colunas: number[],
  {
    timeoutMs = 25_000,
    minLinhas = 50,
    usarCopiaAteMin = 0,
  }: { timeoutMs?: number; minLinhas?: number; /** cópia mais nova que isso é usada direto, sem esperar o Google */ usarCopiaAteMin?: number } = {}
): Promise<LeituraPlanilha> {
  if (usarCopiaAteMin > 0) {
    try {
      await garantirTabela();
      const [c] = (await sql`SELECT texto, atualizado_em FROM planilhas_copia
        WHERE nome = ${nome} AND atualizado_em > now() - make_interval(mins => ${usarCopiaAteMin})`) as { texto: string; atualizado_em: string }[];
      if (c) return { texto: c.texto, copiaDe: null };
    } catch (err) {
      console.error(`Falha ao ler cópia da planilha ${nome}:`, err);
    }
  }
  try {
    const texto = await baixar(url, timeoutMs);
    const linhas = texto.split("\n").length;
    if (linhas < minLinhas) throw new Error(`a planilha veio com só ${linhas} linhas`);
    // guarda a cópia sem fazer a tela esperar se o banco falhar
    await garantirTabela()
      .then(() => sql`INSERT INTO planilhas_copia (nome, texto, atualizado_em) VALUES (${nome}, ${enxugar(texto, colunas)}, now())
        ON CONFLICT (nome) DO UPDATE SET texto = EXCLUDED.texto, atualizado_em = now()`)
      .catch((e) => console.error(`Falha ao salvar cópia da planilha ${nome}:`, e));
    return { texto, copiaDe: null };
  } catch (e) {
    const falha = motivo(e);
    console.error(`Planilha ${nome} não veio do Google (${falha}); tentando a cópia salva`);
    let copia: { texto: string; atualizado_em: string } | undefined;
    try {
      await garantirTabela();
      [copia] = (await sql`SELECT texto, atualizado_em FROM planilhas_copia WHERE nome = ${nome}`) as { texto: string; atualizado_em: string }[];
    } catch (err) {
      console.error(`Falha ao ler cópia da planilha ${nome}:`, err);
    }
    if (!copia) throw new Error(`Não consegui ler a planilha ${nome}: ${falha}, e ainda não há cópia salva. Tente de novo em alguns minutos.`);
    return { texto: copia.texto, copiaDe: new Date(copia.atualizado_em).toISOString(), falha };
  }
}
