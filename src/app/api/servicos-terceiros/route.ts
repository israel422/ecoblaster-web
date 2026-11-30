import { NextResponse } from "next/server";
import { buscarOperador, isAdmin } from "@/lib/config/operadores";
import { apagarServicoTerceiro, criarServicoTerceiro, EMPRESAS_TERCEIRAS, listarServicosTerceiros } from "@/lib/terceiros/servicosTerceiros";

// Lançamento manual do serviço da KLC (só admin): obra, quantidade de cavas e data.
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  if (!isAdmin(searchParams.get("cpf") || "")) {
    return NextResponse.json({ erro: "Não autorizado" }, { status: 403 });
  }
  return NextResponse.json(await listarServicosTerceiros(searchParams.get("dataInicio") || undefined, searchParams.get("dataFim") || undefined));
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const cpf = String(body?.cpf ?? "");
  if (!isAdmin(cpf)) {
    return NextResponse.json({ erro: "Não autorizado" }, { status: 403 });
  }
  const empresa = String(body?.empresa ?? "KLC").trim().toUpperCase();
  const obra = String(body?.obra ?? "").replace(/\D/g, "");
  const data = String(body?.data ?? "");
  const cavas = Number(body?.cavas);
  const observacao = String(body?.observacao ?? "").trim() || null;
  if (!(EMPRESAS_TERCEIRAS as readonly string[]).includes(empresa)) return NextResponse.json({ erro: "Empresa inválida" }, { status: 400 });
  if (obra.length < 5) return NextResponse.json({ erro: "Informe o número da obra" }, { status: 400 });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return NextResponse.json({ erro: "Informe a data" }, { status: 400 });
  if (!Number.isInteger(cavas) || cavas < 1 || cavas > 200) return NextResponse.json({ erro: "Quantidade de cavas inválida" }, { status: 400 });

  const servico = await criarServicoTerceiro({ empresa, obra, data, cavas, observacao, criadoPor: buscarOperador(cpf)!.nome });
  return NextResponse.json(servico);
}

export async function DELETE(req: Request) {
  const { searchParams } = new URL(req.url);
  if (!isAdmin(searchParams.get("cpf") || "")) {
    return NextResponse.json({ erro: "Não autorizado" }, { status: 403 });
  }
  const id = Number(searchParams.get("id"));
  if (!Number.isInteger(id)) return NextResponse.json({ erro: "Id inválido" }, { status: 400 });
  await apagarServicoTerceiro(id);
  return NextResponse.json({ ok: true });
}
