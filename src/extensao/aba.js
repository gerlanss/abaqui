// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Executa leituras e ações apenas no documento autorizado.
import { LIMITE_CONTROLES, LIMITE_DIGITACAO, LIMITE_PAINEIS, LIMITE_TEXTO } from "./limites.js";
import { interagirPagina } from "./pagina.js";

const limites = { controles: LIMITE_CONTROLES, digitacao: LIMITE_DIGITACAO, paineis: LIMITE_PAINEIS, texto: LIMITE_TEXTO };

async function injetar(vinculo, comando, documento) {
  const aba = await chrome.tabs.get(vinculo.abaId);
  if (!aba.url || new URL(aba.url).origin !== vinculo.origem) {
    throw new Error("O site da aba mudou. Confira o endereço atual antes de agir.");
  }
  const alvo = { tabId: vinculo.abaId };
  if (documento) alvo.documentIds = [documento];
  const [resultado] = await chrome.scripting.executeScript({
    target: alvo,
    world: "ISOLATED",
    injectImmediately: ["indicador", "vista", "apontar", "estabilidade"].includes(comando.tipo),
    func: interagirPagina,
    args: [{ ...comando, origem: vinculo.origem, limites }]
  });
  if (!resultado?.result) throw new Error("A aba mudou ou o navegador bloqueou o acesso a essa página.");
  if (resultado.result.erro) throw new Error(resultado.result.erro);
  return { ...resultado.result, documento: resultado.documentId };
}

export function medirPagina(vinculo, amostra, documento) {
  return injetar(vinculo, { tipo: "estabilidade", ...amostra }, documento);
}

export async function lerAba(vinculo, conteudo, anterior, formulario = false, pagina = {}) {
  const comando = {
    tipo: "ler", conteudo, formulario, urlEsperada: pagina.url, ate: pagina.ate,
    campos: pagina.campos, listarCampos: pagina.listarCampos
  };
  if (!anterior) return injetar(vinculo, comando, pagina.documento);
  if (!anterior.documento || !Number.isInteger(anterior.numero)) {
    throw new Error("A leitura não pertence mais ao documento atual.");
  }
  try {
    return await injetar(vinculo, { ...comando, continuar: anterior.numero }, anterior.documento);
  } catch (erro) {
    throw new Error("Não foi possível continuar neste documento. Comece uma leitura nova. " + erro.message, { cause: erro });
  }
}

export async function digitarNaAba(vinculo, texto) {
  return injetar(vinculo, { tipo: "digitar", texto });
}

export async function marcarNaPagina(vinculo, ativo, posicao) {
  return injetar(vinculo, { tipo: "indicador", ativo, posicao });
}

export async function observarVista(vinculo, documento) {
  return injetar(vinculo, { tipo: "vista" }, documento);
}

export async function apontarNaPagina(vinculo, documento, ponto) {
  return injetar(vinculo, { tipo: "apontar", ponto }, documento);
}

export async function listarPaineisDaAba(vinculo, lista) {
  return injetar(vinculo, { tipo: "paineis", lista });
}

export async function rolarAba(vinculo, { pixels, paineis, painel }, documento) {
  return injetar(vinculo, { tipo: "rolar", pixels, lista: paineis, painel }, documento);
}

export async function executarAcao(vinculo, observacao, passo) {
  if (!observacao?.documento || !Number.isInteger(observacao.numero)) {
    throw new Error("A alteração precisa de uma leitura recente do documento.");
  }
  return injetar(vinculo, { ...passo, numero: observacao.numero }, observacao.documento);
}
