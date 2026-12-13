// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Lista as abas em controle e devolve a reserva selecionada no painel.
import { abasEmControle } from "./abasControle.js";
import { controleConectado, devolverControle } from "./conexao-controle.js";
import { identificadorValido } from "./protocolo-controle.js";

chrome.action.onClicked.addListener(aba => {
  chrome.sidePanel.open({ windowId: aba.windowId }).catch(() => {});
});

async function tratarPainel({ tipo, id, vinculo }) {
  if (tipo === "devolverControle") {
    if (!Number.isSafeInteger(id) || id < 1 || !identificadorValido(vinculo)) {
      throw new Error("Confira a aba antes de devolver o controle.");
    }
    await devolverControle(id, vinculo);
  }
  return { conectado: controleConectado(), abas: await abasEmControle() };
}

chrome.runtime.onMessage.addListener((pedido, remetente, responder) => {
  if (remetente.id !== chrome.runtime.id || remetente.url !== chrome.runtime.getURL("painel.html")) return false;
  if (remetente.frameId > 0 || !["estadoPainel", "devolverControle"].includes(pedido?.tipo)) return false;
  tratarPainel(pedido).then(responder, erro => responder({ erro: erro.message }));
  return true;
});
