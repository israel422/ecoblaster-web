"use client";

import { useEffect, useState } from "react";

interface ServicoTerceiro {
  id: number;
  empresa: string;
  obra: string;
  data: string;
  cavas: number;
  observacao: string | null;
  criadoPor: string;
}

const hoje = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const dataBr = (iso: string) => iso.split("-").reverse().join("/");
const rotulo = { fontSize: 13, color: "#666", display: "flex", flexDirection: "column", gap: 4 } as const;
const campo = { padding: "8px 10px", border: "1px solid #d0d7de", borderRadius: 8, fontSize: 14 } as const;

// Lançamento do serviço da KLC (empresa de fora, sem operador nem foto no app): obra, cavas e data, só para registro.
// Conta como ida da equipe na aba Rocha / Explosivo.
export default function LancamentoKlc({ cpfAdmin, dataInicio, dataFim, onMudou }: { cpfAdmin: string; dataInicio: string; dataFim: string; onMudou: () => void }) {
  const [aberto, setAberto] = useState(false);
  const [lista, setLista] = useState<ServicoTerceiro[]>([]);
  const [obra, setObra] = useState("");
  const [cavas, setCavas] = useState("");
  const [data, setData] = useState(hoje());
  const [observacao, setObservacao] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [msg, setMsg] = useState<{ texto: string; erro: boolean } | null>(null);

  async function carregar() {
    const params = new URLSearchParams({ cpf: cpfAdmin });
    if (dataInicio) params.set("dataInicio", dataInicio);
    if (dataFim) params.set("dataFim", dataFim);
    const r = await fetch(`/api/servicos-terceiros?${params}`).catch(() => null);
    const json = r?.ok ? await r.json() : [];
    setLista(Array.isArray(json) ? json : []);
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- busca ao abrir/trocar filtro, mesmo padrão das outras abas
    if (aberto) carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto, dataInicio, dataFim, cpfAdmin]);

  async function salvar() {
    setMsg(null);
    setSalvando(true);
    const r = await fetch("/api/servicos-terceiros", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cpf: cpfAdmin, empresa: "KLC", obra, cavas: Number(cavas), data, observacao }),
    }).catch(() => null);
    const json = r ? await r.json().catch(() => null) : null;
    setSalvando(false);
    if (!r?.ok) {
      setMsg({ texto: json?.erro ?? "Não consegui salvar. Tente de novo.", erro: true });
      return;
    }
    setMsg({ texto: `KLC lançada na obra ${json.obra}: ${json.cavas} cava(s) em ${dataBr(json.data)}.`, erro: false });
    setObra("");
    setCavas("");
    setObservacao("");
    carregar();
    onMudou();
  }

  async function apagar(s: ServicoTerceiro) {
    if (!confirm(`Apagar o lançamento da KLC na obra ${s.obra} (${dataBr(s.data)}, ${s.cavas} cava(s))?`)) return;
    await fetch(`/api/servicos-terceiros?cpf=${encodeURIComponent(cpfAdmin)}&id=${s.id}`, { method: "DELETE" }).catch(() => null);
    carregar();
    onMudou();
  }

  return (
    <section className="ind-secao">
      <h3 className="ind-h3" style={{ cursor: "pointer" }} onClick={() => setAberto((a) => !a)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        Lançar serviço da KLC
        <span className="ind-h3-extra">{aberto ? "fechar" : "abrir"}</span>
      </h3>
      {aberto && (
        <>
          <p className="ind-desc">Quando a KLC vai à obra no lugar da nossa equipe. Fica só como registro e conta como ida nesta aba.</p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
            <label style={rotulo}>
              Obra
              <input style={{ ...campo, width: 120 }} inputMode="numeric" value={obra} onChange={(e) => setObra(e.target.value)} placeholder="467360" />
            </label>
            <label style={rotulo}>
              Cavas feitas
              <input style={{ ...campo, width: 100 }} type="number" min={1} value={cavas} onChange={(e) => setCavas(e.target.value)} />
            </label>
            <label style={rotulo}>
              Data
              <input style={campo} type="date" value={data} onChange={(e) => setData(e.target.value)} />
            </label>
            <label style={{ ...rotulo, flex: "1 1 200px" }}>
              Observação (opcional)
              <input style={campo} value={observacao} onChange={(e) => setObservacao(e.target.value)} />
            </label>
            <button type="button" className="ind-buscar" disabled={salvando || !obra || !cavas || !data} onClick={salvar}>
              {salvando ? "Salvando..." : "Lançar"}
            </button>
          </div>
          {msg && <p style={{ fontSize: 13, color: msg.erro ? "#d93025" : "#1d7a4c", margin: "8px 0 0" }}>{msg.texto}</p>}

          <div className="ind-tabela" style={{ marginTop: 12 }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Obra</th>
                  <th>Cavas</th>
                  <th>Observação</th>
                  <th>Lançado por</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {lista.map((s) => (
                  <tr key={s.id}>
                    <td>{dataBr(s.data)}</td>
                    <td>{s.obra}</td>
                    <td>{s.cavas}</td>
                    <td>{s.observacao ?? "—"}</td>
                    <td>{s.criadoPor}</td>
                    <td>
                      <button type="button" onClick={() => apagar(s)} style={{ border: "none", background: "none", color: "#d93025", cursor: "pointer", fontSize: 12 }}>
                        Apagar
                      </button>
                    </td>
                  </tr>
                ))}
                {lista.length === 0 && (
                  <tr>
                    <td colSpan={6}>Nenhum serviço da KLC lançado no período.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
