// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Agrupa as abas por conversa e permite devolver cada controle separadamente.
const sinal = document.getElementById("estado-conexao");
const estado = document.getElementById("estado");
const erro = document.getElementById("erro");
const dica = document.getElementById("dica");
const lista = document.getElementById("conversas");
const modeloConversa = document.getElementById("modelo-conversa");
const modeloAba = document.getElementById("modelo-aba");
const conversas = new Map();
const cartoes = new Map();
let consultando = false;
let devolvendo = 0;
let revisao = 0;
let numeroConversa = 0;

function texto(elemento, valor) {
  if (elemento.textContent !== valor) elemento.textContent = valor;
}

function secao(nome) {
  if (!conversas.has(nome)) {
    const grupo = modeloConversa.content.firstElementChild.cloneNode(true);
    const titulo = grupo.querySelector("h2");
    titulo.id = "conversa-" + ++numeroConversa;
    titulo.textContent = nome;
    grupo.setAttribute("aria-labelledby", titulo.id);
    lista.append(grupo);
    conversas.set(nome, grupo);
  }
  return conversas.get(nome);
}

function criarCartao({ id, vinculo }) {
  const elemento = modeloAba.content.firstElementChild.cloneNode(true);
  elemento.dataset.aba = id;
  const titulo = elemento.querySelector(".titulo-aba");
  const numero = elemento.querySelector(".numero");
  titulo.id = "titulo-" + id;
  numero.id = "numero-" + id;
  const botao = elemento.querySelector("button");
  botao.setAttribute("aria-describedby", titulo.id + " " + numero.id);
  botao.addEventListener("click", () => devolver(id, vinculo, botao));
  cartoes.set(id, { elemento, vinculo });
  return elemento;
}

function exibir({ conectado, abas }) {
  texto(sinal, conectado ? "Conexão local" : "Agente indisponível");
  sinal.dataset.ligado = conectado;
  dica.hidden = !abas.length;
  const resumo = abas.length === 1 ? "1 aba reservada" : abas.length + " abas reservadas";
  const situacao = abas.length ? resumo : "Nenhuma aba em controle";
  texto(estado, conectado ? situacao : "Inicie o Abaqui no terminal com npm start.");

  // Mantenha o foco nos botões durante as consultas. Uma nova reserva precisa de um novo botão.
  const ativos = new Map(abas.map(aba => [aba.id, aba.vinculo]));
  for (const [id, cartao] of cartoes) {
    if (ativos.get(id) !== cartao.vinculo) {
      cartao.elemento.remove();
      cartoes.delete(id);
    }
  }
  for (const aba of abas) {
    const grupo = secao(aba.conversa);
    const itens = grupo.querySelector("ul");
    const item = cartoes.get(aba.id)?.elemento ?? criarCartao(aba);
    if (item.parentElement !== itens) itens.append(item);
    texto(item.querySelector(".numero"), "Aba " + aba.id + (aba.controlada ? "" : " · Pausada"));
    const tarefa = item.querySelector(".tarefa");
    tarefa.hidden = !aba.tarefa;
    texto(tarefa, aba.tarefa || "");
    texto(item.querySelector(".titulo-aba"), aba.titulo || "Aba sem título");
    texto(item.querySelector(".origem-aba"), aba.origem || "");
  }
  for (const [nome, grupo] of conversas) {
    if (!grupo.querySelector("li")) {
      grupo.remove();
      conversas.delete(nome);
    }
  }
}

async function consultar(pedido) {
  const resposta = await chrome.runtime.sendMessage(pedido);
  if (!Array.isArray(resposta?.abas)) throw new Error(resposta?.erro ?? "Não foi possível consultar o Abaqui.");
  return resposta;
}

async function devolver(id, vinculo, botao) {
  const atual = ++revisao;
  devolvendo++;
  botao.disabled = true;
  erro.hidden = true;
  try {
    const resposta = await consultar({ tipo: "devolverControle", id, vinculo });
    if (atual === revisao) exibir(resposta);
  } catch (falha) {
    erro.textContent = falha.message;
    erro.hidden = false;
  } finally {
    botao.disabled = false;
    devolvendo--;
  }
}

async function atualizar() {
  if (consultando || devolvendo) return;
  consultando = true;
  const atual = revisao;
  try {
    const resposta = await consultar({ tipo: "estadoPainel" });
    if (atual === revisao) exibir(resposta);
  } catch {
    if (atual === revisao) {
      texto(sinal, "Sem conexão");
      sinal.dataset.ligado = false;
      texto(estado, "Não foi possível atualizar as abas. Tentando novamente…");
    }
  } finally {
    consultando = false;
  }
}

await atualizar();
setInterval(atualizar, 1200);
