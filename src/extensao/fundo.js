// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Vincula no Chrome a aba escolhida pelo usuário.
import { executarAcao, lerAba } from "./aba.js";
import "./conexao-controle.js";

const vinculos = new Map();

function comunicarVinculo(janelaId, vinculo) {
  chrome.runtime.sendMessage({ tipo: "vinculoAlterado", janelaId, vinculo }).catch(() => {});
}

function soltarVinculo(janelaId) {
  vinculos.delete(janelaId);
  comunicarVinculo(janelaId, null);
}

function origemPublica(valor) {
  try {
    const url = new URL(valor);
    return ["http:", "https:"].includes(url.protocol) ? url.origin : null;
  } catch {
    return null;
  }
}

export function vincularAba(aba) {
  const origem = origemPublica(aba.url ?? aba.pendingUrl);
  if (!Number.isInteger(aba.id) || !origem) {
    soltarVinculo(aba.windowId);
    return;
  }
  const vinculo = {
    id: crypto.randomUUID(),
    abaId: aba.id,
    origem,
    titulo: aba.title?.slice(0, 100) || new URL(origem).host
  };
  vinculos.set(aba.windowId, vinculo);
  comunicarVinculo(aba.windowId, vinculo);
}

chrome.action.onClicked.addListener(aba => {
  chrome.sidePanel.open({ windowId: aba.windowId }).catch(() => {});
  vincularAba(aba);
});

chrome.tabs.onUpdated.addListener((abaId, mudanca, aba) => {
  if (!mudanca.url && mudanca.status !== "complete") return;
  for (const [janela, vinculo] of vinculos) {
    if (vinculo.abaId === abaId && origemPublica(mudanca.url ?? aba.url) !== vinculo.origem) soltarVinculo(janela);
  }
});

function soltarAba(abaId) {
  for (const [janela, vinculo] of vinculos) {
    if (vinculo.abaId === abaId) soltarVinculo(janela);
  }
}

chrome.tabs.onRemoved.addListener(soltarAba);
chrome.tabs.onReplaced.addListener((_nova, anterior) => soltarAba(anterior));
chrome.windows.onRemoved.addListener(janelaId => vinculos.delete(janelaId));

async function tratarPainel(pedido) {
  const vinculo = vinculos.get(pedido.janelaId);
  if (pedido.tipo === "obterVinculo") {
    if (!vinculo) return null;
    const aba = await chrome.tabs.get(vinculo.abaId).catch(() => null);
    if (origemPublica(aba?.url ?? aba?.pendingUrl) === vinculo.origem) return vinculo;
    soltarVinculo(pedido.janelaId);
    return null;
  }
  if (pedido.tipo === "soltarVinculo") {
    soltarVinculo(pedido.janelaId);
    return null;
  }
  if (!vinculo || vinculo.id !== pedido.vinculoId) {
    throw new Error("Clique no ícone do Abaqui na aba que quer usar.");
  }
  if (pedido.tipo === "lerAba") return lerAba(vinculo);
  if (pedido.tipo === "executarAcao") return executarAcao(vinculo, pedido.observacao, pedido.passo);
  throw new Error("Operação desconhecida.");
}

chrome.runtime.onMessage.addListener((pedido, remetente, responder) => {
  if (remetente.id !== chrome.runtime.id || remetente.url !== chrome.runtime.getURL("painel.html")) return false;
  tratarPainel(pedido).then(valor => responder({ valor }), erro => responder({ erro: erro.message }));
  return true;
});
