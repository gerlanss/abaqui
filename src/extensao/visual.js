// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Captura a área visível e aciona pontos de uma captura recente.
import { observarVista, apontarNaPagina } from "./aba.js";
import { LIMITE_CAPTURA_BASE64 } from "./limites.js";

const validadeCaptura = 60000;
const duracaoOciosa = 90000;
const prazoDaImagem = 6000;
const sessoes = new Map();
const encerramentos = new Map();

function descartar(abaId) {
  const sessao = sessoes.get(abaId);
  if (!sessao) return;
  sessoes.delete(abaId);
  clearTimeout(sessao.timer);
  sessao.captura = null;
  return sessao;
}

export async function encerrarVisao(abaId) {
  if (abaId === undefined) {
    const ids = new Set([...sessoes.keys(), ...encerramentos.keys()]);
    await Promise.all(Array.from(ids, id => encerrarVisao(id)));
    return;
  }
  const sessao = descartar(abaId);
  if (!sessao) return encerramentos.get(abaId);
  // A aba pode ser devolvida enquanto o navegador ainda está anexando o depurador.
  const fim = sessao.anexada.then(() => chrome.debugger.detach(sessao.alvo)).catch(() => {});
  encerramentos.set(abaId, fim);
  await fim;
  if (encerramentos.get(abaId) === fim) encerramentos.delete(abaId);
}

export function invalidarCaptura(abaId) {
  const sessao = sessoes.get(abaId);
  if (sessao) {
    sessao.captura = null;
    sessao.invalidada = true;
  }
}

function conferirSessao(atual) {
  if (sessoes.get(atual.alvo.tabId) !== atual || atual.invalidada) {
    throw new Error("O controle visual mudou. Capture a aba novamente.");
  }
}

function abrirVisao(abaId) {
  if (!chrome.debugger) throw new Error("O navegador não concedeu a permissão de depuração ao Abaqui.");
  const sessao = { alvo: { tabId: abaId }, captura: null };
  sessoes.set(abaId, sessao);
  // Só uma nova sessão da mesma aba precisa aguardar o desligamento anterior.
  sessao.anexada = Promise.resolve(encerramentos.get(abaId)).then(() => {
    conferirSessao(sessao);
    return chrome.debugger.attach(sessao.alvo, "1.3");
  }).catch(erro => {
    if (sessoes.get(abaId) === sessao) descartar(abaId);
    throw erro;
  });
  return sessao;
}

async function usarVisao(atual, acao) {
  if (atual.ocupada) throw new Error("Aguarde a operação visual em andamento nesta aba.");
  atual.ocupada = true;
  atual.invalidada = false;
  try {
    const { tabId } = atual.alvo;
    clearTimeout(atual.timer);
    atual.timer = setTimeout(() => {
      if (sessoes.get(tabId) === atual) void encerrarVisao(tabId);
    }, duracaoOciosa);
    await atual.anexada;
    conferirSessao(atual);
    return await acao();
  } finally {
    atual.ocupada = false;
  }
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
    conferirSessao(atual);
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
  conferirSessao(atual);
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
    if (sessoes.get(atual.alvo.tabId) === atual) await encerrarVisao(atual.alvo.tabId);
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
  conferirSessao(atual);
  return { data, instante, tamanho, depois };
}

export async function capturarAba(vinculo, anterior) {
  const { abaId } = vinculo;
  const existente = sessoes.get(abaId);
  const referencia = existente?.captura;
  if (anterior && (referencia?.id !== anterior || referencia.ate <= Date.now())) {
    throw new Error("A sequência de capturas foi interrompida. Confira a aba antes de iniciar outra.");
  }
  const atual = existente ?? abrirVisao(abaId);
  return usarVisao(atual, () => capturar(atual, vinculo, !existente, anterior ? referencia : null));
}

async function capturar(atual, vinculo, iniciando, referencia) {
  atual.captura = null;
  let vista = await observarVista(vinculo, referencia?.vista.documento);
  if (referencia && vista.url !== referencia.vista.url) {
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
  conferirSessao(atual);

  const id = crypto.randomUUID();
  const ate = quadro.instante + validadeCaptura;
  atual.captura = { id, vista, ...quadro.tamanho, ate };
  const url = new URL(vista.url);
  return {
    aba: vinculo.abaId, captura: id, imagem: quadro.data, ...quadro.tamanho, url: url.origin + url.pathname,
    capturadaEm: new Date(quadro.instante).toISOString(), validaAte: new Date(ate).toISOString()
  };
}

export async function clicarPonto(vinculo, comando) {
  const atual = sessoes.get(vinculo.abaId);
  const captura = atual?.captura;
  if (!captura || captura.id !== comando.captura || captura.ate <= Date.now()) {
    throw new Error("Capture essa aba novamente antes de clicar na imagem.");
  }
  if (comando.x >= captura.largura || comando.y >= captura.altura) {
    throw new Error("O ponto está fora da imagem capturada.");
  }
  if (captura.vista.escala !== 1) {
    throw new Error("Restabeleça o zoom por gesto antes de clicar na imagem.");
  }
  return usarVisao(atual, () => clicar(atual, captura, vinculo, comando));
}

async function clicar(atual, captura, vinculo, comando) {
  conferirVista(captura.vista, await observarVista(vinculo, captura.vista.documento));
  conferirSessao(atual);
  atual.captura = null;
  const ponto = {
    x: (comando.x + 0.5) * captura.vista.largura / captura.largura,
    y: (comando.y + 0.5) * captura.vista.altura / captura.altura
  };
  await apontarNaPagina(vinculo, captura.vista.documento, ponto);
  conferirVista(captura.vista, await observarVista(vinculo, captura.vista.documento));
  conferirSessao(atual);

  await chrome.debugger.sendCommand(atual.alvo, "Input.dispatchMouseEvent", { type: "mouseMoved", ...ponto });
  conferirSessao(atual);
  if (captura.ate <= Date.now()) throw new Error("A captura venceu. Capture essa aba novamente antes de clicar.");
  await chrome.debugger.sendCommand(atual.alvo, "Input.dispatchMouseEvent", {
    type: "mousePressed", ...ponto, button: "left", buttons: 1, clickCount: 1
  });
  if (sessoes.get(atual.alvo.tabId) !== atual) throw new Error("O navegador encerrou o controle durante o clique.");
  await chrome.debugger.sendCommand(atual.alvo, "Input.dispatchMouseEvent", {
    type: "mouseReleased", ...ponto, button: "left", buttons: 0, clickCount: 1
  });
  return { executada: true, posicaoPonteiro: ponto };
}

chrome.debugger?.onDetach.addListener(alvo => descartar(alvo.tabId));
chrome.tabs.onRemoved.addListener(abaId => descartar(abaId));

chrome.tabs.onUpdated.addListener((abaId, mudanca) => {
  if (mudanca.url || mudanca.status === "loading") invalidarCaptura(abaId);
});
