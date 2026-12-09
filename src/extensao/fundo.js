// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Mostra a conexão e o controle atual no painel da extensão.
import { abaEmControle } from "./abasControle.js";
import { controleConectado, devolverControle } from "./conexao-controle.js";

chrome.action.onClicked.addListener(aba => {
  chrome.sidePanel.open({ windowId: aba.windowId }).catch(() => {});
});

async function tratarPainel(tipo) {
  if (tipo === "devolverControle") await devolverControle();
  return { conectado: controleConectado(), aba: await abaEmControle() };
}

chrome.runtime.onMessage.addListener((pedido, remetente, responder) => {
  if (remetente.id !== chrome.runtime.id || remetente.url !== chrome.runtime.getURL("painel.html")) return false;
  if (!["estadoPainel", "devolverControle"].includes(pedido?.tipo)) return false;
  tratarPainel(pedido.tipo).then(responder, erro => responder({ erro: erro.message }));
  return true;
});
