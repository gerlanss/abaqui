// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Captura a área visível e aciona pontos de uma captura recente.
import { observarVista, apontarNaPagina } from "./aba.js";
import { LIMITE_CAPTURA_BASE64 } from "./limites.js";

const validadeCaptura = 35000;
const duracaoOciosa = 90000;
const prazoDaImagem = 6000;
let sessao = null;
let desanexando;

export async function encerrarVisao(abaId) {
  const anterior = sessao;
  if (!anterior || (abaId !== undefined && anterior.alvo.tabId !== abaId)) return;
  sessao = null;
  clearTimeout(anterior.timer);
  desanexando = chrome.debugger.detach(anterior.alvo).catch(() => {});
  await desanexando;
}

export async function encerrarVisaoDeOutraAba(abaId) {
  if (sessao && sessao.alvo.tabId !== abaId) await encerrarVisao();
}

export function invalidarCaptura(abaId) {
  if (sessao?.alvo.tabId === abaId) sessao.captura = null;
}

function renovar(atual) {
  clearTimeout(atual.timer);
  atual.timer = setTimeout(() => {
    if (sessao === atual) void encerrarVisao(atual.alvo.tabId);
  }, duracaoOciosa);
}

async function abrirVisao(abaId) {
  if (sessao?.alvo.tabId !== abaId) {
    await encerrarVisao();
    await desanexando;
    if (!chrome.debugger) throw new Error("O navegador não concedeu a permissão de depuração ao Abaqui.");
    const alvo = { tabId: abaId };
    await chrome.debugger.attach(alvo, "1.3");
    sessao = { alvo, captura: null, timer: undefined };
  }
  return sessao;
}

function conferirVista(anterior, atual) {
  if (JSON.stringify(anterior) !== JSON.stringify(atual)) {
    throw new Error("A página ou a área visível mudou. Capture a aba novamente.");
  }
}

async function tamanhoDaImagem(dados) {
  const bytes = Uint8Array.from(atob(dados), caractere => caractere.charCodeAt(0));
  const imagem = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
  const tamanho = { largura: imagem.width, altura: imagem.height };
  imagem.close();
  return tamanho;
}

async function capturarSuperficie(atual) {
  let timer;
  const prazo = new Promise((_, rejeitar) => {
    timer = setTimeout(() => rejeitar(new Error("O navegador não entregou a imagem da aba a tempo.")), prazoDaImagem);
  });
  try {
    return await Promise.race([
      chrome.debugger.sendCommand(atual.alvo, "Page.captureScreenshot", {
        format: "jpeg", quality: 82, fromSurface: true, captureBeyondViewport: false
      }),
      prazo
    ]);
  } catch (erro) {
    if (sessao === atual) await encerrarVisao(atual.alvo.tabId);
    throw erro;
  } finally {
    clearTimeout(timer);
  }
}

export async function capturarAba(vinculo, anterior) {
  const { abaId } = vinculo;
  const atual = anterior ? sessao : await abrirVisao(abaId);
  const referencia = atual?.captura;
  if (anterior && (atual?.alvo.tabId !== abaId || referencia?.id !== anterior || referencia.ate <= Date.now())) {
    throw new Error("A sequência de capturas foi interrompida. Confira a aba antes de iniciar outra.");
  }
  atual.captura = null;
  renovar(atual);
  const vista = await observarVista(vinculo, anterior ? referencia.vista.documento : undefined);
  if (anterior && vista.url !== referencia.vista.url) {
    throw new Error("A página mudou durante a sequência de capturas.");
  }
  const { data } = await capturarSuperficie(atual);
  const capturadaEm = new Date().toISOString();
  if (!data || data.length > LIMITE_CAPTURA_BASE64) {
    throw new Error("A captura ficou indisponível ou excedeu o tamanho aceito.");
  }
  const tamanho = await tamanhoDaImagem(data);
  conferirVista(vista, await observarVista(vinculo, vista.documento));
  if (sessao !== atual) throw new Error("O navegador encerrou a captura visual.");

  const id = crypto.randomUUID();
  atual.captura = { id, vista, ...tamanho, ate: Date.now() + validadeCaptura };
  const url = new URL(vista.url);
  return { aba: abaId, captura: id, imagem: data, ...tamanho, capturadaEm, url: url.origin + url.pathname };
}

export async function clicarPonto(vinculo, comando) {
  const atual = sessao;
  const captura = atual?.captura;
  if (atual?.alvo.tabId !== vinculo.abaId || !captura ||
      captura.id !== comando.captura || captura.ate <= Date.now()) {
    throw new Error("Capture essa aba novamente antes de clicar na imagem.");
  }
  if (comando.x >= captura.largura || comando.y >= captura.altura) {
    throw new Error("O ponto está fora da imagem capturada.");
  }
  if (captura.vista.escala !== 1) {
    throw new Error("Restabeleça o zoom por gesto antes de clicar na imagem.");
  }

  conferirVista(captura.vista, await observarVista(vinculo, captura.vista.documento));
  renovar(atual);
  atual.captura = null;
  const ponto = {
    x: (comando.x + 0.5) * captura.vista.largura / captura.largura,
    y: (comando.y + 0.5) * captura.vista.altura / captura.altura
  };
  await apontarNaPagina(vinculo, captura.vista.documento, ponto);
  conferirVista(captura.vista, await observarVista(vinculo, captura.vista.documento));
  if (sessao !== atual) throw new Error("O navegador encerrou o controle visual.");

  await chrome.debugger.sendCommand(atual.alvo, "Input.dispatchMouseEvent", { type: "mouseMoved", ...ponto });
  await chrome.debugger.sendCommand(atual.alvo, "Input.dispatchMouseEvent", {
    type: "mousePressed", ...ponto, button: "left", buttons: 1, clickCount: 1
  });
  await chrome.debugger.sendCommand(atual.alvo, "Input.dispatchMouseEvent", {
    type: "mouseReleased", ...ponto, button: "left", buttons: 0, clickCount: 1
  });
  return { executada: true, posicaoPonteiro: ponto };
}

chrome.debugger?.onDetach.addListener(alvo => {
  if (!sessao || sessao.alvo.tabId !== alvo.tabId) return;
  clearTimeout(sessao.timer);
  sessao = null;
});

chrome.tabs.onUpdated.addListener((abaId, mudanca) => {
  if (mudanca.url || mudanca.status === "loading") invalidarCaptura(abaId);
});
