// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Reserva abas por conversa e acompanha as auxiliares criadas pelo Abaqui.
import { marcarNaPagina } from "./aba.js";
import { criarFilaPorChave } from "./filas.js";
import { LIMITE_NOME_TAREFA, rotuloConversa, urlWeb } from "./protocolo-controle.js";

const chaveEstado = "abaquiAbasControlador";
const chaveAuxiliares = "abaquiAbasAuxiliares";
const semGrupo = -1;
const reservas = new Map();
const filaSinalizacao = criarFilaPorChave();
const filaGrupos = criarFilaPorChave();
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
  const conversa = reservas.get(aba.id)?.conversa;
  const anterior = auxiliares.get(aba.id);
  if (anterior?.documento === documento && anterior.grupo === aba.groupId && anterior.janela === aba.windowId &&
      (anterior.conversa ?? "") === (conversa ?? "")) return;
  auxiliares.set(aba.id, { documento, grupo: aba.groupId, janela: aba.windowId, ...(conversa && { conversa }) });
  await salvarAuxiliares();
}

async function restaurar() {
  const [dados, locais] = await Promise.all([
    chrome.storage.session.get(chaveEstado), chrome.storage.local.get(chaveAuxiliares)
  ]);
  const anterior = dados[chaveEstado];
  for (const [id, reserva] of anterior?.reservas ?? []) reservas.set(id, reserva);
  if (anterior?.controlada) {
    reservas.set(anterior.controlada, { ...novaReserva(""), ativa: true, posicao: anterior.posicaoPonteiro });
  }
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
      const conversa = registro.conversa ?? "";
      reservas.set(id, novaReserva(conversa));
      // Só um documento confirmado pode restabelecer um grupo de trabalho.
      // Use o nome atual para respeitar eventuais renomeações pelo usuário.
      if (aba.groupId !== semGrupo && !grupos.has(aba.groupId)) {
        const grupo = await chrome.tabGroups.get(aba.groupId).catch(() => null);
        if (grupo?.title) grupos.set(aba.groupId, {
          janela: aba.windowId, contexto: "tarefa:" + grupo.title, conversa
        });
      }
    }
    auxiliares.set(id, registro);
  }
  for (const id of abertas.keys()) {
    if (!reservas.has(id)) reservas.set(id, novaReserva(""));
  }
  if (auxiliares.size !== anteriores.length) await salvarAuxiliares();
  if (!anterior && abertas.size) await salvar();
}

export const pronto = restaurar();

function salvar() {
  return chrome.storage.session.set({
    [chaveEstado]: { reservas: Array.from(reservas), abertas: Array.from(abertas), grupos: Array.from(grupos) }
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
  return filaSinalizacao(id, async () => {
    const aba = await chrome.tabs.get(id).catch(() => null);
    if (!aba) return;
    const reserva = reservas.get(id);
    const ativo = reserva?.ativa === true;
    const url = urlWeb(aba.url);
    const pagina = url ? marcarNaPagina({ abaId: id, origem: url.origin }, ativo, reserva?.posicao) : null;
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
}

function novaReserva(conversa) {
  return { conversa, vinculo: crypto.randomUUID(), ativa: false, posicao: null };
}

export function ocupada(id, conversa = "") {
  const reserva = reservas.get(id);
  return Boolean(reserva && reserva.conversa !== conversa);
}

export function conferirAcesso(id, conversa, vinculoAnterior) {
  if (ocupada(id, conversa)) throw new Error("A aba está reservada por outra conversa. Use outra aba ou aguarde a devolução.");
  const vinculo = reservas.get(id)?.vinculo;
  if (vinculoAnterior && vinculo !== vinculoAnterior) {
    throw new Error("O controle da aba mudou enquanto o comando aguardava. Confira a aba novamente.");
  }
  return vinculo;
}

export function conversaDoPainel(id, vinculo) {
  const reserva = reservas.get(id);
  if (!reserva || reserva.vinculo !== vinculo) throw new Error("A aba mudou de controle. Confira o painel novamente.");
  return reserva.conversa;
}

export function abaDaConversa(conversa = "") {
  const ids = Array.from(reservas).filter(([, r]) => r.conversa === conversa && (conversa || r.ativa));
  if (ids.length > 1) throw new Error("Há várias abas nesta conversa. Informe --aba ID.");
  return ids[0]?.[0];
}

export function reservar(id, conversa = "") {
  conferirAcesso(id, conversa);
  if (!reservas.has(id)) reservas.set(id, novaReserva(conversa));
}

export async function marcarControle(aba, conversa = "") {
  reservar(aba.id, conversa);
  const reserva = reservas.get(aba.id);
  const mudou = !reserva.ativa;
  reserva.ativa = true;
  if (mudou) await salvar();
  await sinalizar(aba.id);
}

// A sessão local só exibe um indicador, mas as auxiliares continuam reservadas.
function pausar(id, reserva) {
  reserva.ativa = false;
  reserva.posicao = null;
  if (!reserva.conversa && !abertas.has(id)) reservas.delete(id);
}

export async function desativarAnterior(id) {
  const reserva = reservas.get(id);
  if (!reserva || reserva.conversa) return;
  pausar(id, reserva);
  await salvar();
  await sinalizar(id);
}

export async function guardarPonteiro(abaId, posicao) {
  const reserva = reservas.get(abaId);
  if (!reserva?.ativa) return;
  reserva.posicao = posicao;
  await salvar();
}

export async function desmarcarControle() {
  await pronto;
  const anteriores = [];
  for (const [id, reserva] of reservas) {
    if (!reserva.ativa) continue;
    anteriores.push(id);
    pausar(id, reserva);
  }
  await salvar();
  await Promise.allSettled(anteriores.map(id => sinalizar(id)));
}

async function grupoDoContexto(janela, contexto, conversa) {
  for (const [id, registro] of grupos) {
    if (registro.janela !== janela || registro.contexto !== contexto || (registro.conversa ?? "") !== conversa) continue;
    const grupo = await chrome.tabGroups.get(id).catch(() => null);
    if (grupo?.windowId === janela) {
      const abas = await chrome.tabs.query({ groupId: id });
      if (!abas.some(aba => ocupada(aba.id, conversa))) return grupo;
      continue;
    }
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

export function organizarAba(aba, endereco, tarefa, conversa = "") {
  return filaGrupos(aba.windowId, () => agrupar(aba, endereco, tarefa, conversa));
}

async function agrupar(aba, endereco, tarefa, conversa) {
  const url = new URL(endereco);
  const contexto = tarefa ? "tarefa:" + tarefa : "site:" + url.origin;
  const existente = await grupoDoContexto(aba.windowId, contexto, conversa);
  const reaproveitado = existente && await chrome.tabs.group({ tabIds: aba.id, groupId: existente.id }).catch(() => null);
  const grupo = reaproveitado ?? await chrome.tabs.group({
    tabIds: aba.id, createProperties: { windowId: aba.windowId }
  }).catch(() => semGrupo);
  abertas.set(aba.id, grupo);
  if (grupo !== semGrupo && grupo !== reaproveitado) {
    const titulo = tarefa ?? url.hostname;
    await chrome.tabGroups.update(grupo, { title: titulo, color: "green" }).catch(() => {});
    grupos.set(grupo, { janela: aba.windowId, contexto, conversa, provisorio: tarefa ? undefined : titulo });
  }
  if (!tarefa && grupo !== semGrupo) {
    const carregada = await chrome.tabs.get(aba.id).catch(() => null);
    if (carregada) await usarTituloDaPagina(carregada);
  }
  await salvar();
  return grupo;
}

export function aplicarTarefaAoGrupo(aba, tarefa, conversa = "") {
  return filaGrupos(aba.windowId, () => aplicarTarefa(aba, tarefa, conversa));
}

async function aplicarTarefa(aba, tarefa, conversa) {
  const grupo = aba.groupId ?? semGrupo;
  if (grupo === semGrupo) throw new Error("A aba selecionada precisa estar em um grupo para mudar seu nome.");
  const registro = grupos.get(grupo);
  if ((registro && (registro.conversa ?? "") !== conversa) ||
      (await chrome.tabs.query({ groupId: grupo })).some(item => ocupada(item.id, conversa))) {
    throw new Error("O grupo está em uso por outra conversa.");
  }
  const acompanhada = abertas.get(aba.id) === grupo;
  const contexto = "tarefa:" + tarefa;
  if (registro && acompanhada) {
    const existente = await grupoDoContexto(aba.windowId, contexto, conversa);
    if (existente && existente.id !== grupo) {
      const destino = await chrome.tabs.group({ tabIds: aba.id, groupId: existente.id });
      abertas.set(aba.id, destino);
      await salvar();
      return destino;
    }
  }

  // Grupos escolhidos explicitamente podem ser renomeados sem adquirir propriedade sobre suas abas.
  const atualizado = registro && { janela: aba.windowId, conversa, contexto: acompanhada ? contexto : registro.contexto };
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

export function situacaoAba(aba, conversa) {
  if (ocupada(aba.id, conversa)) return { ocupada: true, controlada: false, abertaPeloAbaqui: false };
  const grupo = abertas.get(aba.id);
  return {
    ocupada: false, controlada: reservas.get(aba.id)?.ativa === true,
    abertaPeloAbaqui: grupo !== undefined && aba.groupId === grupo,
    grupo: aba.groupId ?? semGrupo
  };
}

export async function abasEmControle() {
  await pronto;
  if (!reservas.size) return [];
  const [abas, gruposAtuais] = await Promise.all([chrome.tabs.query({}), chrome.tabGroups.query({})]);
  const nomes = new Map(gruposAtuais.map(grupo => [grupo.id, grupo.title]));
  return abas.filter(aba => reservas.has(aba.id)).map(aba => {
    const { conversa, vinculo, ativa } = reservas.get(aba.id);
    const origem = urlWeb(aba.url)?.origin ?? "";
    return {
      id: aba.id, titulo: aba.title?.slice(0, 140) || origem || "Aba em navegação", origem,
      tarefa: nomes.get(aba.groupId) ?? "", vinculo,
      conversa: rotuloConversa(conversa), controlada: ativa
    };
  });
}

export async function liberarAba(id, operacao, leitura) {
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
  reservas.delete(id);
  await salvar();
  if (!fechar && aba) await sinalizar(id, true);
  return { aba: id, fechada: fechar };
}

chrome.tabs.onUpdated.addListener(async (id, mudanca, aba) => {
  const carregada = mudanca.status === "complete";
  if (!mudanca.url && !carregada && mudanca.title === undefined) return;
  await pronto;
  if (carregada || mudanca.title !== undefined) await usarTituloDaPagina(aba);
  if (reservas.get(id)?.ativa && (mudanca.url || carregada)) await sinalizar(id);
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
  const desmarcada = reservas.delete(id);
  if (apagada || desmarcada) await salvar();
});
