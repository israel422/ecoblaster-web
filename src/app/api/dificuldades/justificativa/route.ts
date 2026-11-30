import { NextResponse } from "next/server";
import { buscarOperador, isAdmin } from "@/lib/config/operadores";
import { apagarJustificativaDificuldade, salvarJustificativaDificuldade } from "@/lib/dificuldades/justificativasDificuldade";

// Salva (ou troca) a justificativa de obra com CV em rocha / explosivo concluída sem nenhuma equipe ir. Só admin.
function validar(body: Record<string, unknown> | null) {
  const obra = String(body?.obra ?? "").replace(/\D/g, "");
  const tipo = String(body?.tipo ?? "");
  const mes = String(body?.mes ?? "");
  if (!obra || !["rocha", "explosivo"].includes(tipo) || !/^\d{4}-\d{2}$/.test(mes)) return null;
  return { obra, tipo, mes };
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const cpf = String(body?.cpf ?? "");
  if (!isAdmin(cpf)) return NextResponse.json({ erro: "Não autorizado" }, { status: 403 });
  const chave = validar(body);
  const texto = String(body?.texto ?? "").trim();
  if (!chave) return NextResponse.json({ erro: "Obra inválida" }, { status: 400 });
  if (texto.length < 3) return NextResponse.json({ erro: "Escreva a justificativa" }, { status: 400 });
  await salvarJustificativaDificuldade({ ...chave, texto: texto.slice(0, 500), criadoPor: buscarOperador(cpf)!.nome });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const { searchParams } = new URL(req.url);
  if (!isAdmin(searchParams.get("cpf") || "")) return NextResponse.json({ erro: "Não autorizado" }, { status: 403 });
  const chave = validar(Object.fromEntries(searchParams));
  if (!chave) return NextResponse.json({ erro: "Obra inválida" }, { status: 400 });
  await apagarJustificativaDificuldade(chave.obra, chave.tipo, chave.mes);
  return NextResponse.json({ ok: true });
}
