// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Captura a área visível e aciona pontos de uma captura recente.
import { observarVista, apontarNaPagina } from "./aba.js";
import { LIMITE_CAPTURA_BASE64 } from "./limites.js";
import { comPrazo } from "./prazos.js";

const validadeCaptura = 60000;
const duracaoOciosa = 90000;
const prazosDaImagem = [3000, 5000];
const prazoRenderizacao = 1000;
const prazoTotalCaptura = 9500;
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

class ImagemIndisponivel extends Error {
  constructor(motivo, mensagem, opcoes) {
    super(mensagem, opcoes);
    this.motivo = motivo;
  }
}

async function iniciarRenderizacao(alvo) {
  // Sem um consumidor de quadros o Chromium pode suspender o desenho da
  // aba oculta. Mantenha-o ativo só durante o JPEG, sem ouvir o fluxo.
  try {
    await comPrazo(() => chrome.debugger.sendCommand(alvo, "Page.startScreencast", {
      maxWidth: 16, maxHeight: 16, everyNthFrame: 1_000_000
    }), prazoRenderizacao, new ImagemIndisponivel("timeout", "O navegador demorou para iniciar a renderização."));
    return true;
  } catch (erro) {
    // Navegadores sem esse método ainda podem fornecer o JPEG diretamente.
    if (/wasn't found|method not found|not supported/i.test(erro.message)) return false;
    throw erro;
  }
}

async function capturarSuperficie(atual, tempo, oculta) {
  const limite = new ImagemIndisponivel("timeout", "O navegador não entregou a imagem da aba a tempo.");
  const renderizando = oculta && await iniciarRenderizacao(atual.alvo);
  let falhaImagem;
  try {
    conferirSessao(atual);
    const resposta = await comPrazo(() => chrome.debugger.sendCommand(atual.alvo, "Page.captureScreenshot", {
      format: "jpeg", quality: 82, optimizeForSpeed: true, fromSurface: true, captureBeyondViewport: false
    }), tempo, limite);
    if (!resposta?.data) throw new ImagemIndisponivel("imagemVazia", "O navegador devolveu uma imagem vazia.");
    return resposta.data;
  } catch (erro) {
    // Não repetir acesso negado, cancelamento ou falhas desconhecidas do depurador.
    falhaImagem = /unable to capture screenshot|failed to capture screenshot/i.test(erro.message)
      ? new ImagemIndisponivel("erroNavegador", "O navegador não conseguiu capturar a imagem.", { cause: erro })
      : erro;
    throw falhaImagem;
  } finally {
    // Se a sessão terminou, o detach já encerra o fluxo. Não toque na próxima.
    if (renderizando && sessoes.get(atual.alvo.tabId) === atual) {
      // Uma demora na limpeza não pode transformar uma recusa em nova tentativa.
      const erro = falhaImagem ?? new ImagemIndisponivel("timeout", "O navegador demorou para encerrar a renderização.");
      await comPrazo(() => chrome.debugger.sendCommand(atual.alvo, "Page.stopScreencast"), prazoRenderizacao, erro);
    }
  }
}

async function obterQuadro(atual, vinculo, vista, tempo) {
  const data = await capturarSuperficie(atual, tempo, vista.oculta);
  conferirSessao(atual);
  const instante = Date.now();
  if (data.length > LIMITE_CAPTURA_BASE64) {
    throw new Error("A captura ficou indisponível ou excedeu o tamanho aceito.");
  }
  const tamanho = await tamanhoDaImagem(data);
  const depois = await observarVista(vinculo, vista.documento);
  conferirSessao(atual);
  return { data, instante, tamanho, depois };
}

export async function capturarAba(vinculo, anterior, opcoes = {}) {
  const inicio = Date.now();
  const ate = Math.min(opcoes.ate ?? Infinity, inicio + prazoTotalCaptura);
  const esgotado = new Error("O prazo total da captura se esgotou.");
  if (Date.now() >= ate) throw esgotado;
  const { abaId } = vinculo;
  const existente = sessoes.get(abaId);
  const referencia = existente?.captura;
  if (anterior && (referencia?.id !== anterior || referencia.ate <= Date.now())) {
    throw new Error("A sequência de capturas foi interrompida. Confira a aba antes de iniciar outra.");
  }
  const atual = existente ?? abrirVisao(abaId);
  const pedido = { ...opcoes, ate, esgotado, tentativas: 0, referencia: anterior ? referencia : null };
  try {
    const executar = () => capturar(atual, vinculo, !existente, pedido);
    const quadro = await comPrazo(() => usarVisao(atual, executar), ate - Date.now(), esgotado);
    return { ...quadro, duracaoMs: Date.now() - inicio };
  } catch (erro) {
    if ((erro === esgotado || pedido.tentativas > 0) && sessoes.get(abaId) === atual) {
      // A próxima abertura aguarda a limpeza, mesmo se o depurador ainda estiver ocupado.
      void encerrarVisao(abaId);
    }
    if (!pedido.tentativas) throw erro;
    const vezes = pedido.tentativas === 1 ? "1 tentativa" : pedido.tentativas + " tentativas";
    throw new Error("Falha na captura após " + vezes + ". " + erro.message, { cause: erro });
  }
}

function conferirPedido(atual, pedido) {
  conferirSessao(atual);
  if (Date.now() >= pedido.ate) throw pedido.esgotado;
  if (pedido.referencia && pedido.referencia.ate <= Date.now()) {
    throw new Error("A referência da sequência de capturas venceu.");
  }
}

async function reanexar(atual, pedido) {
  // O comando antigo pode continuar pendente no Chrome. Reinicie apenas o
  // depurador desta aba, mantendo a reserva, a exclusão mútua e os cancelamentos.
  atual.anexada = Promise.resolve().then(async () => {
    await chrome.debugger.detach(atual.alvo);
    conferirPedido(atual, pedido);
    return chrome.debugger.attach(atual.alvo, "1.3");
  });
  try {
    await atual.anexada;
  } catch (erro) {
    if (sessoes.get(atual.alvo.tabId) === atual) descartar(atual.alvo.tabId);
    throw erro;
  }
}

async function capturar(atual, vinculo, iniciando, pedido) {
  atual.captura = null;
  const { referencia } = pedido;
  let vista = await observarVista(vinculo, pedido.documento ?? referencia?.vista.documento);
  if ((pedido.documento && vista.documento !== pedido.documento) || (pedido.url && vista.url !== pedido.url)) {
    throw new Error("A página mudou desde a verificação. Confira a aba antes de capturar.");
  }
  if (referencia && (vista.documento !== referencia.vista.documento || vista.url !== referencia.vista.url)) {
    throw new Error("A página mudou durante a sequência de capturas.");
  }
  if (iniciando) vista = await aguardarAreaInicial(atual, vinculo, vista);
  let quadro, motivoNovaTentativa;
  for (const tempo of prazosDaImagem) {
    conferirPedido(atual, pedido);
    pedido.tentativas++;
    try {
      quadro = await obterQuadro(atual, vinculo, vista, tempo);
    } catch (erro) {
      conferirPedido(atual, pedido);
      if (!(erro instanceof ImagemIndisponivel) || pedido.tentativas === prazosDaImagem.length) throw erro;
      motivoNovaTentativa = erro.motivo;
      const antes = await observarVista(vinculo, vista.documento);
      conferirPedido(atual, pedido);
      if (!mesmoDocumentoEZoom(vista, antes)) throw new Error("A página ou o zoom mudou. Capture a aba novamente.");
      await reanexar(atual, pedido);
      vista = await aguardarAreaInicial(atual, vinculo, vista);
      continue;
    }
    const redimensionou = iniciando && mesmoDocumentoEZoom(vista, quadro.depois) && !mesmaArea(vista, quadro.depois);
    const rolou = mesmaArea(vista, quadro.depois) && !mesmaRolagem(vista, quadro.depois);
    if ((!redimensionou && !rolou) || pedido.tentativas === prazosDaImagem.length) break;
    // Uma correção de rolagem ou tamanho usa a mesma segunda tentativa.
    motivoNovaTentativa = redimensionou ? "redimensionamento" : "rolagem";
    vista = redimensionou ? await aguardarAreaInicial(atual, vinculo, quadro.depois) : quadro.depois;
  }
  conferirVista(vista, quadro.depois);
  conferirPedido(atual, pedido);

  const id = crypto.randomUUID();
  const ate = quadro.instante + validadeCaptura;
  atual.captura = { id, vista, ...quadro.tamanho, ate };
  const url = new URL(vista.url);
  return {
    aba: vinculo.abaId, captura: id, tentativas: pedido.tentativas,
    ...(motivoNovaTentativa && { motivoNovaTentativa }),
    imagem: quadro.data, ...quadro.tamanho, url: url.origin + url.pathname,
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
  const vista = await observarVista(vinculo, captura.vista.documento);
  conferirVista(captura.vista, vista);
  conferirSessao(atual);

  // Na aba oculta, aguardar o movimento pode consumir o prazo do clique.
  // Os eventos de pressionar e soltar já levam as coordenadas verificadas.
  if (!vista.oculta) {
    await chrome.debugger.sendCommand(atual.alvo, "Input.dispatchMouseEvent", { type: "mouseMoved", ...ponto });
    conferirSessao(atual);
  }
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
