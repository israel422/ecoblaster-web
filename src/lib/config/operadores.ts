export type Categoria = "Blaster" | "Compressor" | "Retroescavadeira";

export interface Operador {
  cpf: string;
  nome: string;
  categoria: Categoria | null; // admin não tem categoria (vê todos os tipos de cava)
  admin: boolean;
}

// Fonte única da verdade: usada tanto no cliente (wizard, filtro de tipo de cava)
// quanto no servidor (validação de admin nas rotas de API) — nunca confiar num
// "isAdmin" vindo do cliente sem checar aqui de novo.
export const OPERADORES: Operador[] = [
  { cpf: "10284263486", nome: "LUIZ CARLOS DA SILVA SOBRINHO", categoria: "Compressor", admin: false },
  { cpf: "47923040400", nome: "ERNANDO NUNES DA SILVA", categoria: "Compressor", admin: false },
  { cpf: "04917892546", nome: "JOSSIEL MARTINS MESQUITA", categoria: "Blaster", admin: false },
  { cpf: "70690623461", nome: "GABRIEL FERREIRA DOS SANTOS", categoria: "Retroescavadeira", admin: false },
  { cpf: "02897981598", nome: "IRAILDO DA CRUZ REIS", categoria: "Retroescavadeira", admin: false },
  { cpf: "11799082440", nome: "GHERMERSON PEREIRA BARBOSA", categoria: "Retroescavadeira", admin: false },
  { cpf: "07658074403", nome: "ANTONIO CARLOS DA SILVA", categoria: "Retroescavadeira", admin: false },
  { cpf: "16272758430", nome: "GABRIEL ANDRADE FERREIRA", categoria: "Retroescavadeira", admin: false },
  { cpf: "07797259488", nome: "CARLOS ALBERTO CORDEIRO SANTOS", categoria: "Retroescavadeira", admin: false },
  { cpf: "70239725441", nome: "ISRAEL IURY JACINTO DE SOUZA", categoria: null, admin: true },
  { cpf: "03815690552", nome: "JOCECINO JOSE DOS SANTOS FILHO", categoria: null, admin: true },
  { cpf: "10696389436", nome: "CLEITISVAL XAVIER COELHO", categoria: null, admin: true },
  { cpf: "05826728566", nome: "FRANCISCO MIRANDA", categoria: null, admin: true },
  { cpf: "06862228579", nome: "ALEXSON CARDOSO", categoria: null, admin: true },
  { cpf: "71200297466", nome: "LARA GABRIELLA BEZERRA", categoria: null, admin: true },
  { cpf: "13580414402", nome: "AURELIO TOME DE LIMA SILVA", categoria: null, admin: true },
];

// Operadores que continuam podendo logar e registrar normalmente, mas não
// devem contar nos indicadores por operador do painel (afastado, mudou de
// função etc.) — não mexe no login nem nos registros já lançados.
export const OPERADORES_EXCLUIDOS_INDICADORES: string[] = ["IRAILDO DA CRUZ REIS"];

// Desligados da empresa — fora de OPERADORES (não logam mais, não entram em
// nenhum indicador nem no relatório de turno). Ficam guardados aqui, com o
// mesmo CPF/categoria, só pra reativar rápido: é mover de volta pra
// OPERADORES se precisar resgatar.
export const OPERADORES_INATIVOS: Operador[] = [
  { cpf: "13579062425", nome: "JAILSON ALVES DA SILVA", categoria: "Retroescavadeira", admin: false },
];

export function buscarOperador(cpf: string): Operador | undefined {
  return OPERADORES.find((o) => o.cpf === cpf);
}

export function isAdmin(cpf: string): boolean {
  return buscarOperador(cpf)?.admin ?? false;
}

// Só estes podem anexar foto da galeria; os demais têm que fotografar na hora, na obra.
// (Israel, Cleitisval e Aurelio)
const PODEM_USAR_GALERIA = ["70239725441", "10696389436", "13580414402"];

export function podeUsarGaleria(cpf: string): boolean {
  return PODEM_USAR_GALERIA.includes(cpf);
}
