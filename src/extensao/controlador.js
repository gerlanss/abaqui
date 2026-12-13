// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Executa no navegador o comando recebido do agente local.
import { digitarNaAba, executarAcao, lerAba, listarPaineisDaAba, rolarAba } from "./aba.js";
import {
  abaEmControle, aplicarTarefaAoGrupo, guardarPonteiro, liberarAba, marcarControle, organizarAba, situacaoAba
} from "./abasControle.js";
import { urlWeb, validarComando } from "./protocolo-controle.js";
import { capturarAba, clicarPonto, encerrarVisao, encerrarVisaoDeOutraAba, invalidarCaptura } from "./visual.js";

const leituras = new Map();
const listasPaineis = new Map();
const validadeLeitura = 120000;

function corresponde(aba, comando) {
  const url = urlWeb(aba.url);
  if (!url) return false;
  if (comando.url) {
    const esperada = urlWeb(comando.url);
    const caminho = valor => valor.replace(/\/+$/, "");
    return url.origin === esperada.origin && caminho(url.pathname) === caminho(esperada.pathname) &&
      (!esperada.search || esperada.search === url.search);
  }
  const busca = comando.busca?.toLowerCase();
  return !busca || (aba.title ?? "").toLowerCase().includes(busca) || url.href.toLowerCase().includes(busca);
}

async function dadosAba(aba, detalhes = false) {
  const resposta = { aba: aba.id, ativa: aba.active === true, ...await situacaoAba(aba) };
  if (detalhes) {
    const url = urlWeb(aba.url);
    resposta.titulo = (aba.title ?? "").slice(0, 140);
    resposta.url = url.origin + url.pathname;
  }
  return resposta;
}

async function resolverAba(comando) {
  if (comando.aba) {
    const aba = await chrome.tabs.get(comando.aba).catch(() => null);
    if (!aba || !corresponde(aba, comando)) throw new Error("A aba informada não está acessível pelo controlador.");
    return aba;
  }
  const criterios = comando.url || comando.busca ? {} : { active: true, lastFocusedWindow: true };
  const candidatas = (await chrome.tabs.query(criterios)).filter(aba => corresponde(aba, comando));
  if (!candidatas.length) throw new Error("Nenhuma aba web aberta corresponde ao pedido.");
  if (candidatas.length > 1) throw new Error("Mais de uma aba corresponde. Use o identificador da aba.");
  return candidatas[0];
}

async function assumirControle(aba) {
  await encerrarVisaoDeOutraAba(aba.id);
  await marcarControle(aba);
}

async function focar(aba, tarefa) {
  const grupo = tarefa === undefined ? undefined : await aplicarTarefaAoGrupo(aba, tarefa);
  await chrome.tabs.update(aba.id, { active: true });
  const janela = await chrome.windows.update(aba.windowId, { focused: true });
  await assumirControle(aba);
  const [ativa] = await chrome.tabs.query({ active: true, windowId: aba.windowId });
  return { aba: aba.id, ativa: ativa?.id === aba.id, janelaEmFoco: janela.focused === true, ...(grupo !== undefined && { grupo }) };
}

async function abrir(comando) {
  let urlAnterior;
  if (comando.aba) {
    const existente = await resolverAba({ aba: comando.aba });
    if (existente.url !== comando.url) urlAnterior = existente.url;
    if (comando.tarefa !== undefined) await aplicarTarefaAoGrupo(existente, comando.tarefa);
    await encerrarVisao(comando.aba);
  }
  const aba = comando.aba
    ? await chrome.tabs.update(comando.aba, { url: comando.url, active: true })
    : await chrome.tabs.create({ url: comando.url, active: true });
  leituras.delete(aba.id);
  listasPaineis.delete(aba.id);
  const grupo = comando.aba ? aba.groupId : await organizarAba(aba, comando.url, comando.tarefa);
  await assumirControle(aba);
  const resultado = { ...await dadosAba(await chrome.tabs.get(aba.id)), grupo };
  return complementar(resultado, comando, new URL(comando.url).origin, urlAnterior);
}

async function observar(aba, vinculo, comando) {
  for (const [id, leitura] of leituras) {
    if (leitura.ate <= Date.now()) leituras.delete(id);
  }
  const anterior = comando.continuar && leituras.get(aba.id);
  if (comando.continuar && (!anterior?.continua || anterior.id !== comando.continuar || anterior.origem !== vinculo.origem)) {
    throw new Error("A continuação não está disponível. Comece uma leitura nova.");
  }
  const conteudo = anterior?.conteudo ?? comando.conteudo;
  const formulario = anterior?.formulario ?? (comando.formulario === true);
  if (!comando.ler) await assumirControle(aba);
  const observacao = await lerAba(vinculo, conteudo, anterior?.observacao, formulario);
  const id = crypto.randomUUID();
  const { cortes } = observacao;
  const continua = cortes.controles || cortes.texto === true;
  leituras.set(aba.id, { id, origem: vinculo.origem, observacao, conteudo, formulario, continua, ate: Date.now() + validadeLeitura });
  const controles = observacao.controles.map(({ destino, ...controle }) => controle);
  const resposta = { aba: aba.id, leitura: id, controles, cortes };
  if (conteudo) resposta.texto = observacao.texto;
  if (continua) resposta.continuar = id;
  return resposta;
}

async function alterar(aba, vinculo, comando) {
  const leitura = leituras.get(aba.id);
  if (!leitura || leitura.id !== comando.leitura || leitura.ate <= Date.now() || leitura.origem !== vinculo.origem) {
    throw new Error("Observe a aba novamente antes de agir.");
  }
  const alvo = leitura.observacao.controles.find(controle => controle.id === comando.controle);
  const tipos = comando.operacao === "clicar" ? ["clicar", "abrir"] : [comando.operacao];
  if (!alvo || !tipos.includes(alvo.tipo)) throw new Error("O controle não corresponde à operação pedida.");
  if (alvo.desativado || alvo.somenteLeitura) throw new Error("O controle está desativado ou é somente leitura.");
  leituras.delete(aba.id);
  await assumirControle(aba);
  invalidarCaptura(aba.id);
  const { posicaoPonteiro } = await executarAcao(vinculo, leitura.observacao, {
    tipo: alvo.tipo, alvo: alvo.id, opcao: comando.opcao, texto: comando.texto
  });
  await guardarPonteiro(aba.id, posicaoPonteiro);
  // A página agenda a navegação por link para depois da confirmação do clique.
  const aguardarSaida = alvo.tipo === "abrir" && alvo.destino !== aba.url;
  return { aba: aba.id, executada: true, aguardarSaida };
}

async function listarPaineis(aba, vinculo) {
  for (const [id, anterior] of listasPaineis) {
    if (anterior.ate <= Date.now()) listasPaineis.delete(id);
  }
  await assumirControle(aba);
  const lista = crypto.randomUUID();
  const { documento, ...dados } = await listarPaineisDaAba(vinculo, lista);
  listasPaineis.set(aba.id, { id: lista, documento, origem: vinculo.origem, ate: Date.now() + validadeLeitura });
  return { aba: aba.id, lista, ...dados };
}

async function rolar(aba, vinculo, comando) {
  const lista = listasPaineis.get(aba.id);
  if (comando.painel !== undefined &&
      (!lista || lista.id !== comando.paineis || lista.ate <= Date.now() || lista.origem !== vinculo.origem)) {
    throw new Error("Liste os painéis da aba novamente antes de rolar.");
  }
  await assumirControle(aba);
  invalidarCaptura(aba.id);
  const { documento, ...resultado } = await rolarAba(vinculo, comando, comando.painel === undefined ? undefined : lista.documento);
  return { aba: aba.id, ...resultado };
}

export async function executarComando(dados) {
  const comando = validarComando(dados);
  if (comando.operacao === "abas") {
    const abas = (await chrome.tabs.query({})).filter(aba => corresponde(aba, comando));
    return { total: abas.length, abas: await Promise.all(abas.slice(0, 60).map(aba => dadosAba(aba, comando.detalhes))) };
  }
  if (comando.operacao === "abrir") return abrir(comando);
  if (["devolver", "liberar", "fechar"].includes(comando.operacao)) {
    const id = comando.aba ?? (await abaEmControle())?.id;
    const leitura = comando.leitura && leituras.get(id);
    if (comando.leitura && (leitura?.id !== comando.leitura || leitura.ate <= Date.now())) {
      throw new Error("Leia a aba novamente antes de fechar. A leitura deve ser recente e da mesma aba, sem navegação posterior.");
    }
    const resultado = await liberarAba(id, comando.operacao, leitura);
    leituras.delete(id);
    listasPaineis.delete(id);
    if (id !== undefined) await encerrarVisao(id);
    return resultado;
  }
  if (comando.operacao === "estado" || comando.operacao === "consultar") {
    throw new Error("Use o canal local para consultar o estado ou o resultado de uma operação.");
  }

  const aba = await resolverAba(comando);
  const vinculo = { abaId: aba.id, origem: urlWeb(aba.url).origin };
  const { aguardarSaida, ...resultado } = await executarNaAba(aba, vinculo, comando);
  return complementar(resultado, comando, vinculo.origem, aguardarSaida ? aba.url : undefined);
}

async function executarNaAba(aba, vinculo, comando) {
  if (comando.operacao === "focar") return focar(aba, comando.tarefa);
  if (comando.operacao === "digitar") {
    await assumirControle(aba);
    leituras.delete(aba.id);
    invalidarCaptura(aba.id);
    const { executada } = await digitarNaAba(vinculo, comando.texto);
    return { aba: aba.id, executada };
  }
  if (comando.operacao === "capturar") {
    if (!comando.captura) await assumirControle(aba);
    return capturarAba(vinculo, comando.captura);
  }
  if (comando.operacao === "clicar-ponto") {
    const { executada, posicaoPonteiro } = await clicarPonto(vinculo, comando);
    leituras.delete(aba.id);
    await guardarPonteiro(aba.id, posicaoPonteiro);
    return { aba: aba.id, executada };
  }
  if (comando.operacao === "ler") return observar(aba, vinculo, comando);
  if (comando.operacao === "paineis") return listarPaineis(aba, vinculo);
  if (comando.operacao === "rolar") return rolar(aba, vinculo, comando);
  return alterar(aba, vinculo, comando);
}

async function aguardarPagina(id, origem, urlAnterior) {
  const limite = Date.now() + 5000;
  do {
    const aba = await chrome.tabs.get(id);
    if (aba.status === "complete" && !aba.pendingUrl && aba.url !== urlAnterior) {
      if (urlWeb(aba.url)?.origin !== origem) throw new Error("Confira a nova origem da aba antes de observá-la.");
      return aba;
    }
    await new Promise(resolve => setTimeout(resolve, 80));
  } while (Date.now() < limite);
  throw new Error("A página ainda está carregando. Observe a aba novamente.");
}

// Uma falha ao observar a página depois da ação não apaga a confirmação da ação.
async function complementar(resultado, comando, origem, urlAnterior) {
  if (!comando.ler && !comando.capturar) return resultado;
  const vinculo = { abaId: resultado.aba, origem };
  let aba;
  try {
    aba = await aguardarPagina(resultado.aba, origem, urlAnterior);
  } catch (erro) {
    if (comando.ler) resultado.erroLeitura = erro.message;
    if (comando.capturar) resultado.erroCaptura = erro.message;
    return resultado;
  }
  if (comando.ler) {
    try {
      Object.assign(resultado, await observar(aba, vinculo, comando));
    } catch (erro) {
      resultado.erroLeitura = erro.message;
    }
  }
  if (comando.capturar) {
    try {
      resultado.quadro = await capturarAba(vinculo);
    } catch (erro) {
      resultado.erroCaptura = erro.message;
    }
  }
  return resultado;
}

chrome.tabs.onUpdated.addListener((aba, mudanca) => {
  if (mudanca.url || mudanca.status === "loading") leituras.delete(aba);
});

chrome.tabs.onRemoved.addListener(aba => {
  leituras.delete(aba);
  listasPaineis.delete(aba);
});
