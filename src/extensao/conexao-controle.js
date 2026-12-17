// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Mantém a extensão conectada ao controlador pelo loopback.
import { URL_PONTE } from "./limites.js";
import {
  ARQUIVO_IDENTIDADE, CAMINHO_CONTROLE, LIMITE_BYTES_RESULTADOS, LIMITE_RESULTADOS, VALIDADE_RESULTADO,
  identificadorValido
} from "./protocolo-controle.js";
import { executarComando } from "./controlador.js";
import { desmarcarControle } from "./abasControle.js";
import { encerrarVisao } from "./visual.js";

const alarme = "abaqui-controlador";
const sessao = crypto.randomUUID();
const respostasPendentes = new Map();
let bytesRespostas = 0;
let chaveResultados;
let recuperacaoAtiva = false;
let conexao;
let autenticada = false;
let conectando = false;
let tentativa;
let atraso = 2400;
const emCurso = new Set();
let limpeza = Promise.resolve();

function acompanhar(acao) {
  const execucao = limpeza.then(acao);
  emCurso.add(execucao);
  const remover = () => emCurso.delete(execucao);
  execucao.then(remover, remover);
  return execucao;
}

export function controleConectado() {
  return autenticada && conexao?.readyState === WebSocket.OPEN;
}

export function devolverControle(id, vinculo) {
  return acompanhar(() => executarComando({ operacao: "devolver", aba: id }, { vinculoPainel: vinculo }));
}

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

function descartarResposta(id) {
  const resposta = respostasPendentes.get(id);
  if (!resposta) return;
  respostasPendentes.delete(id);
  bytesRespostas -= resposta.tamanho;
}

function limparRespostas() {
  const agora = Date.now();
  for (const [id, resposta] of respostasPendentes) {
    if (resposta.ate <= agora || respostasPendentes.size > LIMITE_RESULTADOS || bytesRespostas > LIMITE_BYTES_RESULTADOS) {
      descartarResposta(id);
    }
  }
}

function responder(socket, chave, mensagem, resultado, recuperar) {
  const texto = JSON.stringify({ tipo: "resultado", id: mensagem.id, ...resultado });
  if (!recuperar) {
    if (socket.readyState === WebSocket.OPEN) socket.send(texto);
    return;
  }
  if (chave !== chaveResultados) return;
  const tamanho = new TextEncoder().encode(texto).byteLength;
  descartarResposta(mensagem.id);
  respostasPendentes.set(mensagem.id, { texto, tamanho, ate: Date.now() + VALIDADE_RESULTADO });
  bytesRespostas += tamanho;
  limparRespostas();
  if (recuperacaoAtiva && controleConectado()) conexao.send(texto);
}

async function cumprir(socket, chave, mensagem, recuperar) {
  let resposta;
  function conferirPrazo() {
    if (socket.readyState !== WebSocket.OPEN) throw new Error("A extensão se desconectou antes de iniciar o comando.");
    if (!Number.isFinite(mensagem.ate) || mensagem.ate <= Date.now()) throw new Error("O comando venceu antes de ser executado.");
  }
  try {
    conferirPrazo();
    resposta = { resultado: await executarComando(mensagem.comando, { conferirPrazo, ate: mensagem.ate }) };
  } catch (erro) {
    resposta = { erro: String(erro?.message ?? erro).slice(0, 280) };
  }
  responder(socket, chave, mensagem, resposta, recuperar);
}

async function conectar() {
  if (conectando || conexao) return;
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
    let recuperar = false;
    socket.addEventListener("open", () => {
      atraso = 2400;
      socket.send(JSON.stringify({ tipo: "inicio", chave, navegador, sessao, multichat: true, estabilidade: true }));
      pulso = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) socket.send('{"tipo":"pulso"}');
      }, 18000);
    });
    socket.addEventListener("message", evento => {
      let mensagem;
      try { mensagem = JSON.parse(evento.data); } catch { return; }
      if (conexao !== socket) return;
      if (mensagem?.tipo === "conectado") {
        autenticada = true;
        recuperar = mensagem.recuperacao === true;
        recuperacaoAtiva = recuperar;
        if (chaveResultados !== chave) {
          chaveResultados = chave;
          respostasPendentes.clear();
          bytesRespostas = 0;
        }
        limparRespostas();
        if (recuperar) {
          for (const { texto } of respostasPendentes.values()) socket.send(texto);
        }
      } else if (autenticada && identificadorValido(mensagem?.id)) {
        if (mensagem.tipo === "recebido") descartarResposta(mensagem.id);
        if (mensagem.tipo === "comando") acompanhar(() => cumprir(socket, chave, mensagem, recuperar));
      }
    });
    socket.addEventListener("error", () => socket.close());
    socket.addEventListener("close", () => {
      clearInterval(pulso);
      if (conexao === socket) {
        conexao = null;
        autenticada = false;
        recuperacaoAtiva = false;
        // Só a desconexão exige aguardar todas as abas antes de limpar a sessão.
        limpeza = Promise.allSettled([limpeza, ...emCurso]).then(async () => {
          await encerrarVisao();
          await desmarcarControle();
        }).catch(erro => console.warn("Não foi possível limpar o controle das abas.", erro));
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
