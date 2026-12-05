// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Executa no navegador o comando recebido do agente local.
import { executarAcao, lerAba, rolarAba } from "./aba.js";
import { guardarPonteiro, liberarAba, marcarControle, organizarAba, situacaoAba } from "./abasControle.js";
import { urlWeb, validarComando } from "./protocolo-controle.js";

const leituras = new Map();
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

async function focar(aba) {
  await chrome.tabs.update(aba.id, { active: true });
  const janela = await chrome.windows.update(aba.windowId, { focused: true });
  await marcarControle(aba);
  const [ativa] = await chrome.tabs.query({ active: true, windowId: aba.windowId });
  return { aba: aba.id, ativa: ativa?.id === aba.id, janelaEmFoco: janela.focused === true };
}

async function abrir(comando) {
  if (comando.aba) await resolverAba({ aba: comando.aba });
  const aba = comando.aba
    ? await chrome.tabs.update(comando.aba, { url: comando.url, active: true })
    : await chrome.tabs.create({ url: comando.url, active: true });
  leituras.delete(aba.id);
  const grupo = comando.aba ? aba.groupId : await organizarAba(aba);
  await marcarControle(aba);
  return { ...await dadosAba(await chrome.tabs.get(aba.id)), grupo };
}

async function observar(aba, vinculo, conteudo) {
  for (const [id, leitura] of leituras) {
    if (leitura.ate <= Date.now()) leituras.delete(id);
  }
  const observacao = await lerAba(vinculo);
  const id = crypto.randomUUID();
  leituras.set(aba.id, { id, origem: vinculo.origem, observacao, ate: Date.now() + validadeLeitura });
  const controles = observacao.controles.map(({ id: numero, tipo, rotulo, opcoes, atual }) => ({ id: numero, tipo, rotulo, opcoes, atual }));
  const resposta = { aba: aba.id, leitura: id, controles };
  if (conteudo) resposta.texto = observacao.texto;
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
  leituras.delete(aba.id);
  const { posicaoPonteiro } = await executarAcao(vinculo, leitura.observacao, {
    tipo: alvo.tipo, alvo: alvo.id, opcao: comando.opcao, texto: comando.texto
  });
  await guardarPonteiro(aba.id, posicaoPonteiro);
  return { aba: aba.id, executada: true };
}

export async function executarComando(dados) {
  const comando = validarComando(dados);
  if (comando.operacao === "abas") {
    const abas = (await chrome.tabs.query({})).filter(aba => corresponde(aba, comando));
    return { total: abas.length, abas: await Promise.all(abas.slice(0, 60).map(aba => dadosAba(aba, comando.detalhes))) };
  }
  if (comando.operacao === "abrir") return abrir(comando);
  if (comando.operacao === "liberar") return liberarAba(comando.aba);
  if (comando.operacao === "estado") throw new Error("Consulte o estado pelo canal local.");

  const aba = await resolverAba(comando);
  if (comando.operacao === "focar") return focar(aba);
  await marcarControle(aba);
  const vinculo = { abaId: aba.id, origem: urlWeb(aba.url).origin };
  if (comando.operacao === "ler") return observar(aba, vinculo, comando.conteudo);
  if (comando.operacao === "rolar") {
    await rolarAba(vinculo, comando.pixels);
    return { aba: aba.id, executada: true };
  }
  return alterar(aba, vinculo, comando);
}

chrome.tabs.onRemoved.addListener(aba => leituras.delete(aba));
