// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Mantém a extensão conectada ao controlador pelo loopback.
import { URL_PONTE } from "./limites.js";
import { ARQUIVO_IDENTIDADE, CAMINHO_CONTROLE } from "./protocolo-controle.js";
import { executarComando } from "./controlador.js";
import { desmarcarControle } from "./abasControle.js";

const alarme = "abaqui-controlador";
let conexao;
let conectando = false;
let tentativa;
let atraso = 2400;
let fila = Promise.resolve();

async function identificarNavegador() {
  const marcas = navigator.userAgentData?.brands?.map(({ brand }) => brand) ?? [];
  if (marcas.includes("Microsoft Edge") || /Edg\//.test(navigator.userAgent)) return "edge";
  if (marcas.includes("Brave") || await navigator.brave?.isBrave?.()) return "brave";
  return "chrome";
}

function tentarDepois() {
  clearTimeout(tentativa);
  tentativa = setTimeout(conectar, atraso);
  atraso = Math.min(atraso * 2, 15000);
}

async function cumprir(socket, mensagem) {
  if (socket.readyState !== WebSocket.OPEN) return;
  try {
    if (!Number.isFinite(mensagem.ate) || mensagem.ate <= Date.now()) throw new Error("O comando venceu antes de ser executado.");
    const resultado = await executarComando(mensagem.comando);
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ tipo: "resultado", id: mensagem.id, resultado }));
  } catch (erro) {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ tipo: "resultado", id: mensagem.id, erro: String(erro.message).slice(0, 280) }));
    }
  }
}

async function conectar() {
  if (conectando || conexao?.readyState === WebSocket.OPEN || conexao?.readyState === WebSocket.CONNECTING) return;
  conectando = true;
  try {
    const arquivo = await fetch(chrome.runtime.getURL(ARQUIVO_IDENTIDADE), { cache: "no-store" });
    if (!arquivo.ok) throw new Error("Agente local ainda indisponível.");
    const { chave } = await arquivo.json();
    if (!/^[A-Za-z0-9_-]{43}$/.test(chave ?? "")) throw new Error("Identidade local inválida.");
    const saude = await fetch(URL_PONTE + "/demo", { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(2400) });
    if (!saude.ok) throw new Error("Agente local ainda indisponível.");
    const navegador = await identificarNavegador();
    const socket = new WebSocket(URL_PONTE.replace(/^http:/, "ws:") + CAMINHO_CONTROLE);
    conexao = socket;
    let pulso;
    socket.addEventListener("open", () => {
      atraso = 2400;
      socket.send(JSON.stringify({ tipo: "inicio", chave, navegador }));
      pulso = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) socket.send('{"tipo":"pulso"}');
      }, 18000);
    });
    socket.addEventListener("message", evento => {
      let mensagem;
      try { mensagem = JSON.parse(evento.data); } catch { return; }
      if (mensagem?.tipo !== "comando" || typeof mensagem.id !== "string") return;
      fila = fila.then(() => cumprir(socket, mensagem)).catch(() => {});
    });
    socket.addEventListener("error", () => socket.close());
    socket.addEventListener("close", () => {
      clearInterval(pulso);
      if (conexao === socket) {
        conexao = null;
        fila = fila.then(desmarcarControle).catch(() => {});
      }
      tentarDepois();
    });
  } catch {
    tentarDepois();
  } finally {
    conectando = false;
  }
}

chrome.runtime.onStartup.addListener(conectar);
chrome.runtime.onInstalled.addListener(conectar);
chrome.alarms.onAlarm.addListener(item => { if (item.name === alarme) conectar(); });
chrome.alarms.create(alarme, { periodInMinutes: 0.5 });
conectar();
