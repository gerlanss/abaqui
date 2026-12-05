// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Executa leituras e ações apenas no documento autorizado.
import { LIMITE_CONTROLES, LIMITE_DIGITACAO, LIMITE_TEXTO } from "./limites.js";
import { interagirPagina } from "./pagina.js";

const limites = { controles: LIMITE_CONTROLES, digitacao: LIMITE_DIGITACAO, texto: LIMITE_TEXTO };

async function injetar(vinculo, comando, documento) {
  const aba = await chrome.tabs.get(vinculo.abaId);
  if (!aba.url || new URL(aba.url).origin !== vinculo.origem) {
    throw new Error("Vincule a aba de novo para autorizar este site.");
  }
  const alvo = { tabId: vinculo.abaId };
  if (documento) alvo.documentIds = [documento];
  const [resultado] = await chrome.scripting.executeScript({
    target: alvo,
    world: "ISOLATED",
    injectImmediately: comando.tipo === "indicador",
    func: interagirPagina,
    args: [{ ...comando, origem: vinculo.origem, limites }]
  });
  if (!resultado?.result) throw new Error("A aba mudou ou o Chrome bloqueou o acesso a essa página.");
  return { ...resultado.result, documento: resultado.documentId };
}

export async function lerAba(vinculo) {
  return injetar(vinculo, { tipo: "ler" });
}

export async function marcarNaPagina(vinculo, ativo, posicao) {
  return injetar(vinculo, { tipo: "indicador", ativo, posicao });
}

export async function rolarAba(vinculo, pixels) {
  return injetar(vinculo, { tipo: "rolar", pixels });
}

export async function executarAcao(vinculo, observacao, passo) {
  if (!observacao?.documento || !Number.isInteger(observacao.numero)) {
    throw new Error("A alteração precisa de uma leitura recente do documento.");
  }
  return injetar(vinculo, { ...passo, numero: observacao.numero }, observacao.documento);
}
