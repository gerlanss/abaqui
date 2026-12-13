// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Marca a aba controlada e acompanha apenas as abas criadas pelo Abaqui.
import { marcarNaPagina } from "./aba.js";
import { LIMITE_NOME_TAREFA, urlWeb } from "./protocolo-controle.js";

const chaveEstado = "abaquiAbasControlador";
const chaveAuxiliares = "abaquiAbasAuxiliares";
const semGrupo = -1;
let controlada = null;
let posicaoPonteiro = null;
let filaSinalizacao = Promise.resolve();
const abertas = new Map();
const grupos = new Map();
const auxiliares = new Map();

// O navegador apaga storage.session ao recarregar a extensão. O registro local
// guarda só identificadores e não restabelece o controle, o ponteiro ou leituras.
async function documentoAtual(aba) {
  if (aba.discarded || !urlWeb(aba.url)) return null;
  const [quadro] = await chrome.scripting.executeScript({
    target: { tabId: aba.id }, injectImmediately: true, func: () => true
  }).catch(() => []);
  return quadro?.frameId === 0 ? quadro.documentId : null;
}

function salvarAuxiliares() {
  return auxiliares.size
    ? chrome.storage.local.set({ [chaveAuxiliares]: Array.from(auxiliares) })
    : chrome.storage.local.remove(chaveAuxiliares);
}

async function registrarDocumento(aba, documento) {
  if (!documento || aba.incognito || abertas.get(aba.id) !== aba.groupId) return;
  const anterior = auxiliares.get(aba.id);
  if (anterior?.documento === documento && anterior.grupo === aba.groupId && anterior.janela === aba.windowId) return;
  auxiliares.set(aba.id, { documento, grupo: aba.groupId, janela: aba.windowId });
  await salvarAuxiliares();
}

async function restaurar() {
  const [dados, locais] = await Promise.all([
    chrome.storage.session.get(chaveEstado), chrome.storage.local.get(chaveAuxiliares)
  ]);
  const anterior = dados[chaveEstado];
  controlada = anterior?.controlada ?? null;
  posicaoPonteiro = anterior?.posicaoPonteiro ?? null;
  for (const [aba, grupo] of anterior?.abertas ?? []) abertas.set(aba, grupo);
  for (const [id, registro] of anterior?.grupos ?? []) {
    // A versão 0.5.0 guardava apenas o ID de um grupo por janela.
    if (typeof registro === "number") grupos.set(registro, { janela: id });
    else grupos.set(id, registro);
  }
  const anteriores = locais[chaveAuxiliares] ?? [];
  for (const [id, registro] of anteriores) {
    if (anterior) {
      if (abertas.get(id) !== registro.grupo) continue;
    } else {
      // Um novo navegador pode reutilizar os IDs de aba e grupo. O documento
      // principal deve ser o mesmo que a extensão acompanhava antes da recarga.
      const aba = await chrome.tabs.get(id).catch(() => null);
      if (!aba || aba.incognito || aba.pendingUrl || aba.windowId !== registro.janela ||
          aba.groupId !== registro.grupo || !registro.documento ||
          await documentoAtual(aba) !== registro.documento) continue;
      abertas.set(id, registro.grupo);
    }
    auxiliares.set(id, registro);
  }
  if (auxiliares.size !== anteriores.length) await salvarAuxiliares();
  if (!anterior && abertas.size) await salvar();
}

const pronto = restaurar();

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
    if (ativo && resultado.status === "fulfilled" && abertas.has(id)) {
      await registrarDocumento(aba, resultado.value?.documento);
    }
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

async function grupoDoContexto(janela, contexto) {
  for (const [id, registro] of grupos) {
    if (registro.janela !== janela || registro.contexto !== contexto) continue;
    const grupo = await chrome.tabGroups.get(id).catch(() => null);
    if (grupo?.windowId === janela) return grupo;
    if (grupos.get(id) === registro) grupos.delete(id);
  }
  return null;
}

async function usarTituloDaPagina(aba) {
  if (aba.status !== "complete") return;
  const id = abertas.get(aba.id);
  const registro = grupos.get(id);
  if (!registro?.provisorio || aba.groupId !== id) return;
  const url = urlWeb(aba.url);
  const titulo = Array.from((aba.title ?? "").replace(/\s+/g, " ").trim()).slice(0, LIMITE_NOME_TAREFA).join("");
  if (!url || !titulo || titulo.startsWith(url.host) || titulo.includes("://")) return;

  const grupo = await chrome.tabGroups.get(id).catch(() => null);
  if (!grupo || grupos.get(id) !== registro) return;
  // Um nome escolhido no navegador tem precedência sobre o título automático.
  const { provisorio, ...definitivo } = registro;
  grupos.set(id, definitivo);
  if (grupo.title === provisorio) await chrome.tabGroups.update(id, { title: titulo }).catch(() => {});
  await salvar();
}

export async function organizarAba(aba, endereco, tarefa) {
  await pronto;
  const url = new URL(endereco);
  const contexto = tarefa ? "tarefa:" + tarefa : "site:" + url.origin;
  const existente = await grupoDoContexto(aba.windowId, contexto);
  const reaproveitado = existente && await chrome.tabs.group({ tabIds: aba.id, groupId: existente.id }).catch(() => null);
  const grupo = reaproveitado ?? await chrome.tabs.group({
    tabIds: aba.id, createProperties: { windowId: aba.windowId }
  }).catch(() => semGrupo);
  abertas.set(aba.id, grupo);
  if (grupo !== semGrupo && grupo !== reaproveitado) {
    const titulo = tarefa ?? url.hostname;
    await chrome.tabGroups.update(grupo, { title: titulo, color: "green" }).catch(() => {});
    grupos.set(grupo, { janela: aba.windowId, contexto, provisorio: tarefa ? undefined : titulo });
  }
  if (!tarefa && grupo !== semGrupo) {
    const carregada = await chrome.tabs.get(aba.id).catch(() => null);
    if (carregada) await usarTituloDaPagina(carregada);
  }
  await salvar();
  return grupo;
}

export async function aplicarTarefaAoGrupo(aba, tarefa) {
  await pronto;
  const grupo = aba.groupId ?? semGrupo;
  if (grupo === semGrupo) throw new Error("A aba selecionada precisa estar em um grupo para mudar seu nome.");
  const registro = grupos.get(grupo);
  const acompanhada = abertas.get(aba.id) === grupo;
  const contexto = "tarefa:" + tarefa;
  if (registro && acompanhada) {
    const existente = await grupoDoContexto(aba.windowId, contexto);
    if (existente && existente.id !== grupo) {
      const destino = await chrome.tabs.group({ tabIds: aba.id, groupId: existente.id });
      abertas.set(aba.id, destino);
      await salvar();
      return destino;
    }
  }

  // Grupos escolhidos explicitamente podem ser renomeados sem adquirir propriedade sobre suas abas.
  const atualizado = registro && { janela: aba.windowId, contexto: acompanhada ? contexto : registro.contexto };
  if (atualizado) grupos.set(grupo, atualizado);
  try {
    await chrome.tabGroups.update(grupo, { title: tarefa });
  } catch (erro) {
    if (atualizado && grupos.get(grupo) === atualizado) grupos.set(grupo, registro);
    throw erro;
  }
  if (atualizado) await salvar();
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

export async function liberarAba(abaId, operacao, leitura) {
  await pronto;
  const id = abaId ?? controlada;
  if (id === null) throw new Error("Informe a aba que deseja liberar.");
  if (leitura) {
    const alvo = await chrome.tabs.get(id).catch(() => null);
    if (!alvo || !leitura.observacao.documento || await documentoAtual(alvo) !== leitura.observacao.documento) {
      throw new Error("O documento mudou. Leia a aba novamente antes de fechar.");
    }
  }
  const aba = await chrome.tabs.get(id).catch(() => null);
  const grupo = abertas.get(id);
  const auxiliar = grupo !== undefined && aba?.groupId === grupo;
  const fechar = operacao === "fechar" || (operacao === "liberar" && auxiliar);
  if (fechar) {
    if (!aba || !urlWeb(aba.url) || aba.pendingUrl || (leitura && leitura.observacao.url !== aba.url)) {
      throw new Error("A aba mudou ou não é uma página web disponível. Confira a aba antes de fechar.");
    }
    if (!auxiliar && !leitura) {
      throw new Error("A aba não está sob gestão do Abaqui. Para fechá-la a pedido do usuário, use ler e depois fechar --aba ID --leitura UUID.");
    }
    await chrome.tabs.remove(id);
    if ((await chrome.tabs.query({})).some(item => item.id === id)) {
      throw new Error("O navegador ainda mantém a aba aberta. Confira antes de tentar novamente.");
    }
  }
  abertas.delete(id);
  if (auxiliares.delete(id)) await salvarAuxiliares();
  const desmarcar = controlada === id;
  if (desmarcar) {
    controlada = null;
    posicaoPonteiro = null;
  }
  await salvar();
  if (!fechar && aba) await sinalizar(id, true);
  return { aba: id, fechada: fechar };
}

chrome.tabs.onUpdated.addListener(async (id, mudanca, aba) => {
  const carregada = mudanca.status === "complete";
  if (!mudanca.url && !carregada && mudanca.title === undefined) return;
  await pronto;
  if (carregada || mudanca.title !== undefined) await usarTituloDaPagina(aba);
  if (controlada === id && (mudanca.url || carregada)) await sinalizar(id);
  else if (carregada && abertas.has(id) && !aba.incognito) await registrarDocumento(aba, await documentoAtual(aba));
});

chrome.tabGroups.onRemoved.addListener(async grupo => {
  await pronto;
  if (grupos.delete(grupo.id)) await salvar();
});

chrome.tabs.onRemoved.addListener(async id => {
  await pronto;
  const apagada = abertas.delete(id);
  if (auxiliares.delete(id)) await salvarAuxiliares();
  const desmarcada = controlada === id;
  if (desmarcada) {
    controlada = null;
    posicaoPonteiro = null;
  }
  if (apagada || desmarcada) await salvar();
});
