// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Captura a área visível e aciona pontos de uma captura recente.
import { observarVista, apontarNaPagina } from "./aba.js";
import { LIMITE_CAPTURA_BASE64 } from "./limites.js";

const validadeCaptura = 60000;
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

function mesmoDocumentoEZoom(anterior, atual) {
  return anterior.documento === atual.documento && anterior.url === atual.url &&
    anterior.pixelsPorUnidade === atual.pixelsPorUnidade && anterior.escala === atual.escala;
}

function mesmaArea(anterior, atual) {
  return mesmoDocumentoEZoom(anterior, atual) &&
    anterior.largura === atual.largura && anterior.altura === atual.altura;
}

async function aguardarAreaInicial(atual, vinculo, vista) {
  // O aviso de depuração do navegador pode reduzir a área visível logo após o attach.
  for (let amostra = 0; amostra < 6; amostra++) {
    await new Promise(resolve => setTimeout(resolve, amostra === 0 ? 200 : 100));
    if (sessao !== atual) throw new Error("O navegador encerrou a captura visual.");
    const depois = await observarVista(vinculo, vista.documento);
    if (!mesmoDocumentoEZoom(vista, depois)) throw new Error("A página ou o zoom mudou. Capture a aba novamente.");
    if (amostra > 0 && mesmaArea(vista, depois)) return depois;
    vista = depois;
  }
  throw new Error("A área visível ainda está mudando. Capture a aba novamente.");
}

function mesmaRolagem(anterior, atual) {
  // O navegador pode arredondar a posição fracionária ao compor o quadro.
  return Math.abs(anterior.x - atual.x) < 1 && Math.abs(anterior.y - atual.y) < 1;
}

function conferirVista(anterior, atual) {
  if (!mesmaArea(anterior, atual) || !mesmaRolagem(anterior, atual)) {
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

async function obterQuadro(atual, vinculo, vista) {
  const { data } = await capturarSuperficie(atual);
  const instante = Date.now();
  if (!data || data.length > LIMITE_CAPTURA_BASE64) {
    throw new Error("A captura ficou indisponível ou excedeu o tamanho aceito.");
  }
  const tamanho = await tamanhoDaImagem(data);
  const depois = await observarVista(vinculo, vista.documento);
  if (sessao !== atual) throw new Error("O navegador encerrou a captura visual.");
  return { data, instante, tamanho, depois };
}

export async function capturarAba(vinculo, anterior) {
  const { abaId } = vinculo;
  const iniciando = sessao?.alvo.tabId !== abaId;
  const atual = anterior ? sessao : await abrirVisao(abaId);
  const referencia = atual?.captura;
  if (anterior && (atual?.alvo.tabId !== abaId || referencia?.id !== anterior || referencia.ate <= Date.now())) {
    throw new Error("A sequência de capturas foi interrompida. Confira a aba antes de iniciar outra.");
  }
  atual.captura = null;
  renovar(atual);
  let vista = await observarVista(vinculo, anterior ? referencia.vista.documento : undefined);
  if (anterior && vista.url !== referencia.vista.url) {
    throw new Error("A página mudou durante a sequência de capturas.");
  }
  if (iniciando) vista = await aguardarAreaInicial(atual, vinculo, vista);
  let quadro = await obterQuadro(atual, vinculo, vista);
  const redimensionou = iniciando && mesmoDocumentoEZoom(vista, quadro.depois) && !mesmaArea(vista, quadro.depois);
  const rolou = mesmaArea(vista, quadro.depois) && !mesmaRolagem(vista, quadro.depois);
  if (redimensionou || rolou) {
    // Descarte o quadro inconsistente e faça no máximo uma nova captura.
    vista = redimensionou ? await aguardarAreaInicial(atual, vinculo, quadro.depois) : quadro.depois;
    quadro = await obterQuadro(atual, vinculo, vista);
  }
  conferirVista(vista, quadro.depois);

  const id = crypto.randomUUID();
  const ate = quadro.instante + validadeCaptura;
  atual.captura = { id, vista, ...quadro.tamanho, ate };
  const url = new URL(vista.url);
  return {
    aba: abaId, captura: id, imagem: quadro.data, ...quadro.tamanho, url: url.origin + url.pathname,
    capturadaEm: new Date(quadro.instante).toISOString(), validaAte: new Date(ate).toISOString()
  };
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
  if (captura.ate <= Date.now()) throw new Error("A captura venceu. Capture essa aba novamente antes de clicar.");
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
