// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Executa no navegador o comando recebido do agente local.
import { digitarNaAba, executarAcao, lerAba, listarPaineisDaAba, rolarAba } from "./aba.js";
import {
  abaDaConversa, aplicarTarefaAoGrupo, conferirAcesso, conversaDoPainel, desativarAnterior,
  guardarPonteiro, liberarAba, marcarControle, ocupada, organizarAba, pronto, reservar, situacaoAba
} from "./abasControle.js";
import { criarFilaPorChave } from "./filas.js";
import { aguardarPagina } from "./estabilidade.js";
import { comPrazo } from "./prazos.js";
import { urlWeb, validarComando } from "./protocolo-controle.js";
import { capturarAba, clicarPonto, encerrarVisao, invalidarCaptura } from "./visual.js";

const leituras = new Map();
const listasPaineis = new Map();
const validadeLeitura = 120000;
const porAba = criarFilaPorChave();
const semConversa = criarFilaPorChave();
const encerramentos = new Set(["devolver", "liberar", "fechar"]);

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

function dadosAba(aba, comando) {
  const resposta = { aba: aba.id, ativa: aba.active === true, ...situacaoAba(aba, comando.conversa) };
  if (comando.detalhes && !resposta.ocupada) {
    const url = urlWeb(aba.url);
    resposta.titulo = (aba.title ?? "").slice(0, 140);
    resposta.url = url.origin + url.pathname;
  }
  return resposta;
}

async function resolverId(comando) {
  if (comando.aba) return comando.aba;
  if (encerramentos.has(comando.operacao)) {
    const id = abaDaConversa(comando.conversa);
    if (!id) throw new Error("Informe a aba que deseja liberar.");
    return id;
  }
  if (comando.conversa && !comando.url && !comando.busca) {
    const id = abaDaConversa(comando.conversa);
    if (!id) throw new Error("Nenhuma aba reservada nesta conversa. Informe --aba ID ou abra uma nova aba.");
    return id;
  }
  const criterios = comando.url || comando.busca ? {} : { active: true, lastFocusedWindow: true };
  const candidatas = (await chrome.tabs.query(criterios)).filter(aba =>
    !ocupada(aba.id, comando.conversa) && corresponde(aba, comando));
  if (!candidatas.length) throw new Error("Nenhuma aba web aberta corresponde ao pedido.");
  if (candidatas.length > 1) throw new Error("Mais de uma aba corresponde. Use o identificador da aba.");
  return candidatas[0].id;
}

async function assumirControle(aba, comando) {
  if (!comando.conversa) {
    const anterior = abaDaConversa();
    if (anterior && anterior !== aba.id) {
      await encerrarVisao(anterior);
      await desativarAnterior(anterior);
    }
  }
  await marcarControle(aba, comando.conversa);
}

async function focar(aba, comando) {
  const grupo = comando.tarefa === undefined ? undefined : await aplicarTarefaAoGrupo(aba, comando.tarefa, comando.conversa);
  await chrome.tabs.update(aba.id, { active: true });
  const janela = await chrome.windows.update(aba.windowId, { focused: true });
  await assumirControle(aba, comando);
  const [ativa] = await chrome.tabs.query({ active: true, windowId: aba.windowId });
  return { aba: aba.id, ativa: ativa?.id === aba.id, janelaEmFoco: janela.focused === true, ...(grupo !== undefined && { grupo }) };
}

async function abrir(comando, aba, nova) {
  let urlAnterior;
  let grupo;
  if (nova) {
    grupo = await organizarAba(aba, comando.url, comando.tarefa, comando.conversa);
  } else {
    if (aba.url !== comando.url) urlAnterior = aba.url;
    if (comando.tarefa !== undefined) await aplicarTarefaAoGrupo(aba, comando.tarefa, comando.conversa);
    await encerrarVisao(aba.id);
    const ativar = !comando.conversa || comando.ativar;
    aba = await chrome.tabs.update(aba.id, { url: comando.url, ...(ativar && { active: true }) });
    grupo = aba.groupId;
  }
  leituras.delete(aba.id);
  listasPaineis.delete(aba.id);
  await assumirControle(aba, comando);
  const resultado = { ...dadosAba(await chrome.tabs.get(aba.id), comando), grupo };
  return complementar(resultado, comando, new URL(comando.url).origin, urlAnterior);
}

function continuacao(vinculo, comando) {
  if (!comando.continuar) return;
  const anterior = leituras.get(vinculo.abaId);
  if (!anterior?.continua || anterior.id !== comando.continuar || anterior.ate <= Date.now() ||
      anterior.origem !== vinculo.origem || anterior.conversa !== comando.conversa) {
    throw new Error("A continuação não está disponível. Comece uma leitura nova.");
  }
  return anterior;
}

async function observar(vinculo, comando, verificacao) {
  for (const [id, leitura] of leituras) {
    if (leitura.ate <= Date.now()) leituras.delete(id);
  }
  const anterior = continuacao(vinculo, comando);
  const conteudo = anterior?.conteudo ?? comando.conteudo;
  const formulario = anterior?.formulario ?? (comando.formulario === true);
  const { campos, listarCampos } = comando;
  const ate = Math.min(comando.ate, Date.now() + 4000);
  const observacao = await comPrazo(
    () => lerAba(vinculo, conteudo, anterior?.observacao, formulario, { ...verificacao, ate, campos, listarCampos }),
    ate - Date.now(), new Error("A leitura demorou demais. Confira a aba novamente.")
  );
  const id = crypto.randomUUID();
  const { cortes } = observacao;
  const continua = cortes.controles || cortes.texto === true;
  leituras.set(vinculo.abaId, {
    id, origem: vinculo.origem, conversa: comando.conversa, observacao, conteudo, formulario,
    campos, listarCampos, continua, ate: Date.now() + validadeLeitura
  });
  const controles = observacao.controles.map(({ destino, ...controle }) => controle);
  const resposta = { aba: vinculo.abaId, leitura: id, controles, cortes };
  if (observacao.camposAusentes) resposta.camposAusentes = observacao.camposAusentes;
  if (conteudo) resposta.texto = observacao.texto;
  if (continua) resposta.continuar = id;
  return resposta;
}

async function alterar(aba, vinculo, comando) {
  const leitura = leituras.get(aba.id);
  if (!leitura || leitura.id !== comando.leitura || leitura.ate <= Date.now() ||
      leitura.origem !== vinculo.origem || leitura.conversa !== comando.conversa) {
    throw new Error("Observe a aba novamente antes de agir.");
  }
  const alvo = leitura.observacao.controles.find(controle => controle.id === comando.controle);
  const tipos = comando.operacao === "clicar" ? ["clicar", "abrir"] : [comando.operacao];
  if (!alvo || !tipos.includes(alvo.tipo)) throw new Error("O controle não corresponde à operação pedida.");
  if (alvo.desativado || alvo.somenteLeitura) throw new Error("O controle está desativado ou é somente leitura.");
  leituras.delete(aba.id);
  await assumirControle(aba, comando);
  invalidarCaptura(aba.id);
  const { posicaoPonteiro } = await executarAcao(vinculo, leitura.observacao, {
    tipo: alvo.tipo, alvo: alvo.id, opcao: comando.opcao, texto: comando.texto
  });
  await guardarPonteiro(aba.id, posicaoPonteiro);
  // A página agenda a navegação por link para depois da confirmação do clique.
  const aguardarSaida = alvo.tipo === "abrir" && alvo.destino !== aba.url;
  return { aba: aba.id, executada: true, aguardarSaida };
}

async function listarPaineis(aba, vinculo, comando) {
  for (const [id, anterior] of listasPaineis) {
    if (anterior.ate <= Date.now()) listasPaineis.delete(id);
  }
  await assumirControle(aba, comando);
  const lista = crypto.randomUUID();
  const { documento, ...dados } = await listarPaineisDaAba(vinculo, lista);
  listasPaineis.set(aba.id, { id: lista, documento, conversa: comando.conversa, origem: vinculo.origem, ate: Date.now() + validadeLeitura });
  return { aba: aba.id, lista, ...dados };
}

async function rolar(aba, vinculo, comando) {
  const lista = listasPaineis.get(aba.id);
  if (comando.painel !== undefined &&
      (!lista || lista.id !== comando.paineis || lista.ate <= Date.now() ||
       lista.origem !== vinculo.origem || lista.conversa !== comando.conversa)) {
    throw new Error("Liste os painéis da aba novamente antes de rolar.");
  }
  await assumirControle(aba, comando);
  invalidarCaptura(aba.id);
  const { documento, ...resultado } = await rolarAba(vinculo, comando, comando.painel === undefined ? undefined : lista.documento);
  return { aba: aba.id, ...resultado };
}

export async function executarComando(dados, { conferirPrazo = () => {}, vinculoPainel, ate = Infinity } = {}) {
  const comando = validarComando(dados);
  // Reserve tempo para devolver a confirmação da ação mesmo se a imagem falhar.
  comando.ate = ate - 700;
  await pronto;
  conferirPrazo();
  if (comando.operacao === "abas") {
    const abas = (await chrome.tabs.query({})).filter(aba => {
      if (ocupada(aba.id, comando.conversa) && (comando.url || comando.busca)) return false;
      return corresponde(aba, comando);
    });
    return { total: abas.length, abas: abas.slice(0, 60).map(aba => dadosAba(aba, comando)) };
  }
  if (comando.operacao === "estado" || comando.operacao === "consultar") {
    throw new Error("Use o canal local para consultar o estado ou o resultado de uma operação.");
  }
  const executar = async () => {
    conferirPrazo();
    if (comando.operacao === "abrir" && !comando.aba) {
      const aba = await chrome.tabs.create({ url: comando.url, active: !comando.conversa || comando.ativar === true });
      reservar(aba.id, comando.conversa);
      return porAba(aba.id, () => abrir(comando, aba, true));
    }
    const id = await resolverId(comando);
    const vinculoAnterior = vinculoPainel ?? conferirAcesso(id, comando.conversa);
    return porAba(id, async () => {
      conferirPrazo();
      if (vinculoPainel) comando.conversa = conversaDoPainel(id, vinculoPainel);
      // Uma reserva pode ter sido criada ou devolvida enquanto o comando aguardava.
      conferirAcesso(id, comando.conversa, vinculoAnterior);
      return executarNoDestino(comando, id);
    });
  };
  // Só os clientes antigos, que compartilham um único indicador, precisam de uma fila comum.
  return comando.conversa || vinculoPainel ? executar() : semConversa("local", executar);
}

async function executarNoDestino(comando, id) {
  if (encerramentos.has(comando.operacao)) {
    const leitura = comando.leitura && leituras.get(id);
    if (comando.leitura && (leitura?.id !== comando.leitura || leitura.ate <= Date.now() ||
        leitura.conversa !== comando.conversa)) {
      throw new Error("Leia a aba novamente antes de fechar. A leitura deve ser recente e da mesma aba, sem navegação posterior.");
    }
    try {
      return await liberarAba(id, comando.operacao, leitura);
    } finally {
      // Uma falha ao limpar o indicador também deve invalidar as referências visuais.
      leituras.delete(id);
      listasPaineis.delete(id);
      await encerrarVisao(id);
    }
  }
  const aba = await chrome.tabs.get(id).catch(() => null);
  if (!aba || !corresponde(aba, comando.operacao === "abrir" ? {} : comando)) {
    throw new Error("A aba informada não está acessível pelo controlador.");
  }
  if (comando.operacao === "abrir") return abrir(comando, aba, false);
  const vinculo = { abaId: aba.id, origem: urlWeb(aba.url).origin };
  if (comando.operacao === "ler" || comando.operacao === "capturar") {
    const anterior = continuacao(vinculo, comando);
    if (anterior) {
      if ((anterior.campos || anterior.listarCampos) && (comando.capturar || comando.conteudo)) {
        throw new Error("Continue a leitura de campos sem --conteudo ou --capturar.");
      }
      comando.formulario = anterior.formulario;
      comando.campos = anterior.campos;
      comando.listarCampos = anterior.listarCampos;
    }
    if (!comando.captura) await assumirControle(aba, comando);
    return complementar({ aba: id }, comando, vinculo.origem);
  }
  const { aguardarSaida, ...resultado } = await executarNaAba(aba, vinculo, comando);
  return complementar(resultado, comando, vinculo.origem, aguardarSaida ? aba.url : undefined);
}

async function executarNaAba(aba, vinculo, comando) {
  if (comando.operacao === "focar") return focar(aba, comando);
  if (comando.operacao === "digitar") {
    await assumirControle(aba, comando);
    leituras.delete(aba.id);
    invalidarCaptura(aba.id);
    const { executada } = await digitarNaAba(vinculo, comando.texto);
    return { aba: aba.id, executada };
  }
  if (comando.operacao === "clicar-ponto") {
    const { executada, posicaoPonteiro } = await clicarPonto(vinculo, comando);
    leituras.delete(aba.id);
    await guardarPonteiro(aba.id, posicaoPonteiro);
    return { aba: aba.id, executada };
  }
  if (comando.operacao === "paineis") return listarPaineis(aba, vinculo, comando);
  if (comando.operacao === "rolar") return rolar(aba, vinculo, comando);
  return alterar(aba, vinculo, comando);
}

// Uma falha ao observar a página depois da ação não apaga a confirmação da ação.
async function complementar(resultado, comando, origem, urlAnterior) {
  const leituraDireta = comando.operacao === "ler";
  const capturaDireta = comando.operacao === "capturar";
  if (!leituraDireta && !capturaDireta && !comando.ler && !comando.capturar) return resultado;
  const vinculo = { abaId: resultado.aba, origem };
  let verificacao;
  try {
    verificacao = await aguardarPagina(vinculo, {
      operacao: comando.operacao, formulario: comando.formulario, campos: comando.campos,
      urlAnterior, ate: comando.ate, estavelMs: comando.estavelMs
    });
    resultado.pagina = verificacao.pagina;
  } catch (erro) {
    if (leituraDireta || capturaDireta) throw erro;
    if (comando.ler) resultado.erroLeitura = erro.message;
    if (comando.capturar) resultado.erroCaptura = erro.message;
    return resultado;
  }
  if (leituraDireta || comando.ler) {
    try {
      Object.assign(resultado, await observar(vinculo, comando, verificacao));
    } catch (erro) {
      if (leituraDireta) throw erro;
      resultado.erroLeitura = erro.message;
    }
  }
  if (capturaDireta || comando.capturar) {
    try {
      // Só capturar encadeia quadros. Em clicar-ponto, o clique já consumiu o ID.
      const anterior = capturaDireta ? comando.captura : undefined;
      const quadro = await capturarAba(vinculo, anterior, {
        documento: verificacao.documento, url: verificacao.url, ate: comando.ate
      });
      if (capturaDireta) Object.assign(resultado, quadro);
      else resultado.quadro = quadro;
    } catch (erro) {
      if (capturaDireta) throw erro;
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
