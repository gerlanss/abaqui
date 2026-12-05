// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Conecta o painel lateral ao Chrome e ao agente local.
import { URL_PONTE } from "./limites.js";
import { executarTarefa } from "./roteiro.js";

const item = id => document.getElementById(id);
const ui = {
  estadoConexao: item("estado-conexao"),
  tituloAba: item("titulo-aba"), origemAba: item("origem-aba"), soltar: item("soltar"),
  estado: item("estado"), historico: item("historico"), parada: item("parada"),
  pausar: item("pausar"), cancelar: item("cancelar"), confirmacao: item("confirmacao"),
  proposta: item("acao-proposta"), destino: item("destino-proposto"), aprovar: item("aprovar"), recusar: item("recusar"),
  tarefa: item("tarefa"), pedido: item("pedido"), iniciar: item("iniciar")
};

const { id: janelaId } = await chrome.windows.getCurrent();
let sessaoLocal = "";
let aberturaDeSessao;
let vinculo = null;
let atual = null;

function atualizarTela() {
  const pausado = Boolean(atual?.pausado);
  ui.estadoConexao.textContent = sessaoLocal ? "Conexão local" : "Agente indisponível";
  ui.estadoConexao.dataset.ligado = Boolean(sessaoLocal);
  ui.tituloAba.textContent = vinculo?.titulo ?? "Nenhuma aba vinculada";
  ui.origemAba.textContent = vinculo?.origem ?? "Abra a página e clique no ícone do Abaqui na barra do navegador.";
  ui.soltar.hidden = !vinculo;
  ui.parada.hidden = !atual;
  ui.pausar.textContent = pausado ? "Retomar" : "Pausar";
  ui.aprovar.disabled = pausado;
  ui.recusar.disabled = pausado;
  ui.pedido.disabled = ui.iniciar.disabled = !vinculo || !sessaoLocal || Boolean(atual);
}

function escrever(texto, tipo) {
  const linha = document.createElement("li");
  linha.dataset.tipo = tipo;
  linha.textContent = texto;
  ui.historico.append(linha);
}

function estado(texto) {
  ui.estado.textContent = texto;
}

async function mensagem(tipo, dados = {}) {
  const resposta = await chrome.runtime.sendMessage({ tipo, janelaId, ...dados });
  if (resposta?.erro || !resposta) throw new Error(resposta?.erro ?? "Clique no ícone do Abaqui para religar a aba.");
  return resposta.valor;
}

async function usarPonte(rota, dados, sinal = AbortSignal.timeout(3200), sessao) {
  const headers = { "Content-Type": "application/json" };
  if (sessao) headers.Authorization = "Bearer " + sessao;

  let resposta;
  try {
    resposta = await fetch(URL_PONTE + rota, {
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      headers,
      body: JSON.stringify(dados),
      signal: sinal
    });
  } catch (erro) {
    if (sinal.aborted && sinal.reason?.name === "AbortError") throw erro;
    throw new Error("A ponte local está indisponível. Confira o terminal do Abaqui.");
  }
  const resultado = await resposta.json();
  if (!resposta.ok) {
    const erro = new Error(resultado.erro ?? "A ponte recusou a operação.");
    erro.status = resposta.status;
    throw erro;
  }
  return resultado;
}

function abrirSessao() {
  if (aberturaDeSessao) return aberturaDeSessao;
  aberturaDeSessao = usarPonte("/v1/sessao", {}).then(resultado => {
    if (typeof resultado.sessao !== "string" || !resultado.sessao) {
      throw new Error("O agente local precisa ser reiniciado com a versão atual do Abaqui.");
    }
    sessaoLocal = resultado.sessao;
    return sessaoLocal;
  }).catch(erro => {
    sessaoLocal = "";
    throw erro;
  }).finally(() => {
    aberturaDeSessao = null;
    atualizarTela();
  });
  return aberturaDeSessao;
}

async function planejarLocal(contexto, sinal) {
  const sessao = sessaoLocal || await abrirSessao();
  sinal.throwIfAborted();
  try {
    return (await usarPonte("/v1/passo", contexto, sinal, sessao)).passo;
  } catch (erro) {
    if (erro.status !== 401) throw erro;
    const renovada = await abrirSessao();
    sinal.throwIfAborted();
    return (await usarPonte("/v1/passo", contexto, sinal, renovada)).passo;
  }
}

function terminar() {
  if (!atual) return;
  atual.controlador.abort();
  atual.retomar?.();
  atual.decidir?.(false);
}

function receberVinculo(novo) {
  if (vinculo?.id === novo?.id) return;
  terminar();
  vinculo = novo;
  ui.historico.replaceChildren();
  estado(vinculo ? "Aba vinculada. Aguardando conexão local." : "Acesso à aba encerrado.");
  if (vinculo && sessaoLocal) estado("Pronto para receber uma tarefa.");
  atualizarTela();
}

async function aguardar(execucao) {
  execucao.controlador.signal.throwIfAborted();
  if (execucao.pausado) await new Promise(resolve => { execucao.retomar = resolve; });
  execucao.retomar = null;
  execucao.controlador.signal.throwIfAborted();
}

async function confirmar(execucao, proposta) {
  ui.proposta.textContent = proposta.detalhe ? proposta.rotulo + " · " + proposta.detalhe : proposta.rotulo;
  ui.destino.hidden = !proposta.destino;
  ui.destino.textContent = proposta.destino ?? "";
  ui.confirmacao.hidden = false;
  estado("Aguardando tua autorização.");
  try {
    return await new Promise(resolve => { execucao.decidir = resolve; });
  } finally {
    ui.confirmacao.hidden = true;
    execucao.decidir = null;
  }
}

ui.tarefa.addEventListener("submit", async evento => {
  evento.preventDefault();
  const pedido = ui.pedido.value.trim();
  if (!pedido || !vinculo || !sessaoLocal || atual) return;
  const execucao = { controlador: new AbortController(), pausado: false, vinculoId: vinculo.id };
  const sinal = execucao.controlador.signal;
  atual = execucao;
  ui.historico.replaceChildren();
  escrever(pedido, "pedido");
  atualizarTela();

  try {
    const resposta = await executarTarefa({
      pedido,
      ler: () => mensagem("lerAba", { vinculoId: execucao.vinculoId }),
      planejar: contexto => planejarLocal(contexto, sinal),
      executar: (observacao, passo) => mensagem("executarAcao", { vinculoId: execucao.vinculoId, observacao, passo }),
      confirmar: proposta => confirmar(execucao, proposta),
      aguardar: () => aguardar(execucao),
      registrar: texto => texto === "Lendo a aba" ? estado("Planejando no modelo local…") : escrever(texto, "acao")
    });
    sinal.throwIfAborted();
    escrever(resposta, "resposta");
    estado("Tarefa finalizada.");
  } catch (erro) {
    if (!sinal.aborted) {
      estado("Tarefa interrompida.");
      escrever(erro.message, "erro");
    } else if (vinculo?.id === execucao.vinculoId) {
      estado("Tarefa encerrada. A aba está contigo.");
    }
  } finally {
    atual = null;
    atualizarTela();
  }
});

ui.pausar.addEventListener("click", () => {
  if (!atual) return;
  atual.pausado = !atual.pausado;
  if (!atual.pausado) atual.retomar?.();
  estado(atual.pausado ? "Pausado. Podes usar a aba." : (atual.decidir ? "Aguardando tua autorização." : "Tarefa retomada."));
  atualizarTela();
});
ui.cancelar.addEventListener("click", terminar);
ui.aprovar.addEventListener("click", () => atual && !atual.pausado && atual.decidir?.(true));
ui.recusar.addEventListener("click", () => atual && !atual.pausado && atual.decidir?.(false));
ui.soltar.addEventListener("click", () => {
  receberVinculo(null);
  mensagem("soltarVinculo").catch(erro => estado(erro.message));
});

chrome.runtime.onMessage.addListener(mudanca => {
  if (mudanca.tipo === "vinculoAlterado" && mudanca.janelaId === janelaId) receberVinculo(mudanca.vinculo);
});

async function sincronizar() {
  const estavaConectado = Boolean(sessaoLocal);
  const [aba] = await Promise.allSettled([mensagem("obterVinculo"), abrirSessao()]);
  receberVinculo(aba.status === "fulfilled" ? aba.value : null);
  if (!atual && !sessaoLocal) {
    estado("Inicia o Abaqui com npm start. A conexão é automática.");
  } else if (!atual && !estavaConectado) {
    estado(vinculo ? "Pronto para receber uma tarefa." : "Agente conectado. Vincule a aba que quer usar.");
  }
  atualizarTela();
}
await sincronizar();
setInterval(sincronizar, 5000);
