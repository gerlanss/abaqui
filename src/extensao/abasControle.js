// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Marca a aba controlada e acompanha apenas as abas criadas pelo Abaqui.
import { marcarNaPagina } from "./aba.js";
import { urlWeb } from "./protocolo-controle.js";

const chaveEstado = "abaquiAbasControlador";
const semGrupo = -1;
let controlada = null;
let posicaoPonteiro = null;
let filaSinalizacao = Promise.resolve();
const abertas = new Map();
const grupos = new Map();

const pronto = chrome.storage.session.get(chaveEstado).then(dados => {
  const anterior = dados[chaveEstado];
  if (!anterior) return;
  controlada = anterior.controlada;
  posicaoPonteiro = anterior.posicaoPonteiro ?? null;
  for (const [aba, grupo] of anterior.abertas) abertas.set(aba, grupo);
  for (const [janela, grupo] of anterior.grupos) grupos.set(janela, grupo);
});

function salvar() {
  return chrome.storage.session.set({
    [chaveEstado]: { controlada, posicaoPonteiro, abertas: Array.from(abertas), grupos: Array.from(grupos) }
  });
}

async function limparIndicador(id) {
  const aba = await chrome.tabs.get(id).catch(() => null);
  const url = urlWeb(aba?.url);
  if (!url) return;
  const resultado = await marcarNaPagina({ abaId: id, origem: url.origin }, false);
  if (resultado.indicada !== false) throw new Error("O indicador ainda aparece nesta aba.");
}

function sinalizar(id, conferirLimpeza = false) {
  const execucao = filaSinalizacao.then(async () => {
    const aba = await chrome.tabs.get(id).catch(() => null);
    if (!aba) return;
    const ativo = controlada === id;
    const url = urlWeb(aba.url);
    const pagina = url ? marcarNaPagina({ abaId: id, origem: url.origin }, ativo, posicaoPonteiro) : null;
    const operacoes = [
      pagina,
      chrome.action.setBadgeText({ tabId: id, text: ativo ? "ON" : "" }),
      chrome.action.setTitle({ tabId: id, title: ativo ? "Abaqui · Controlando esta aba" : "Abaqui · Mostrar conexão" })
    ];
    if (ativo) operacoes.push(chrome.action.setBadgeBackgroundColor({ tabId: id, color: "#17765e" }));
    const [resultado] = await Promise.allSettled(operacoes);
    if (conferirLimpeza && !ativo && url &&
        (resultado.status !== "fulfilled" || resultado.value.indicada !== false)) {
      await limparIndicador(id);
    }
  });
  filaSinalizacao = execucao.catch(() => {});
  return execucao;
}

export async function marcarControle(aba) {
  await pronto;
  const anterior = controlada;
  controlada = aba.id;
  if (anterior !== controlada) {
    posicaoPonteiro = null;
    await salvar();
  }
  if (anterior !== null && anterior !== controlada) await sinalizar(anterior);
  await sinalizar(aba.id);
  return { indicada: true };
}

export async function guardarPonteiro(abaId, posicao) {
  if (controlada !== abaId) return;
  posicaoPonteiro = posicao;
  await salvar();
}

export async function desmarcarControle() {
  await pronto;
  const anterior = controlada;
  if (anterior === null) return;
  controlada = null;
  posicaoPonteiro = null;
  await salvar();
  await sinalizar(anterior);
}

export async function organizarAba(aba) {
  await pronto;
  const preferido = grupos.get(aba.windowId);
  const existente = preferido === undefined ? null : await chrome.tabGroups.get(preferido).catch(() => null);
  const opcoes = existente?.windowId === aba.windowId
    ? { tabIds: aba.id, groupId: existente.id }
    : { tabIds: aba.id, createProperties: { windowId: aba.windowId } };

  const grupo = await chrome.tabs.group(opcoes).catch(() => semGrupo);
  abertas.set(aba.id, grupo);
  if (grupo !== semGrupo) {
    grupos.set(aba.windowId, grupo);
    if (grupo !== existente?.id) await chrome.tabGroups.update(grupo, { title: "Abaqui", color: "green" }).catch(() => {});
  }
  await salvar();
  return grupo;
}

export async function situacaoAba(aba) {
  await pronto;
  const grupo = abertas.get(aba.id);
  return {
    controlada: controlada === aba.id,
    abertaPeloAbaqui: grupo !== undefined && aba.groupId === grupo,
    grupo: aba.groupId ?? semGrupo
  };
}

export async function abaEmControle() {
  await pronto;
  const id = controlada;
  if (id === null) return null;
  const aba = await chrome.tabs.get(id).catch(() => null);
  if (!aba || id !== controlada) return null;
  const origem = urlWeb(aba.url)?.origin ?? "";
  return { id, titulo: aba.title?.slice(0, 140) || origem || "Aba em navegação", origem };
}

export async function liberarAba(abaId, manterAberta = false) {
  await pronto;
  const id = abaId ?? controlada;
  if (id === null) throw new Error("Informe a aba que deseja liberar.");
  const aba = await chrome.tabs.get(id).catch(() => null);
  const grupo = abertas.get(id);
  const fechar = !manterAberta && Boolean(aba && grupo !== undefined && aba.groupId === grupo && urlWeb(aba.url ?? aba.pendingUrl));
  if (fechar) await chrome.tabs.remove(id);
  abertas.delete(id);
  const desmarcar = controlada === id;
  if (desmarcar) {
    controlada = null;
    posicaoPonteiro = null;
  }
  await salvar();
  if (!fechar && aba) await sinalizar(id, true);
  return { aba: id, fechada: fechar };
}

chrome.tabs.onUpdated.addListener(async (id, mudanca) => {
  if (!mudanca.url && mudanca.status !== "complete") return;
  await pronto;
  if (controlada === id) await sinalizar(id);
});

chrome.tabs.onRemoved.addListener(async id => {
  await pronto;
  const apagada = abertas.delete(id);
  const desmarcada = controlada === id;
  if (desmarcada) {
    controlada = null;
    posicaoPonteiro = null;
  }
  if (apagada || desmarcada) await salvar();
});
