import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { WebSocket } from "ws";
import { ENDERECO_CONTROLE, criarControle } from "../src/agente/controle.js";
import { rodarControle } from "../src/agente/cli.js";
import { criarServidor, escutarLocal } from "../src/agente/ponte.js";
import { CAMINHO_CONTROLE, validarComando } from "../src/extensao/protocolo-controle.js";

async function iniciarControleTeste(t, opcoes) {
  await mkdir(".abaqui", { recursive: true });
  const pasta = await mkdtemp(join(".abaqui", "controle-teste-"));
  const identidade = pathToFileURL(join(pasta, "identidade.json"));
  const endereco = ENDERECO_CONTROLE + "-" + pasta.split("-").at(-1);
  const origem = "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const controle = criarControle({ endereco, identidade, ...opcoes });
  const servidor = criarServidor({ origem, controlador: controle });
  await escutarLocal(servidor, 0);
  await controle.escutar();
  t.after(async () => {
    await controle.encerrar();
    servidor.closeAllConnections();
    servidor.close();
  });
  const { chave } = JSON.parse(await readFile(identidade, "utf8"));
  const url = "ws://127.0.0.1:" + servidor.address().port + CAMINHO_CONTROLE;
  return { cliente: { endereco, identidade }, origem, chave, url };
}

async function proximaMensagem(socket) {
  const [dados] = await once(socket, "message");
  return JSON.parse(dados.toString());
}

async function conectarExtensao({ origem, chave, url }, sessao) {
  const extensao = new WebSocket(url, { origin: origem });
  await once(extensao, "open");
  const resposta = proximaMensagem(extensao);
  extensao.send(JSON.stringify({ tipo: "inicio", chave, navegador: "edge", sessao }));
  assert.deepEqual(await resposta, sessao ? { tipo: "conectado", recuperacao: true } : { tipo: "conectado" });
  return extensao;
}

async function confirmar(extensao, id, resposta) {
  const recibo = proximaMensagem(extensao);
  extensao.send(JSON.stringify({ tipo: "resultado", id, ...resposta }));
  assert.deepEqual(await recibo, { tipo: "recebido", id });
}

test("o controlador aceita apenas operações tipadas e endereços web", () => {
  assert.throws(() => validarComando({ operacao: "avaliar", texto: "alert(1)" }));
  assert.throws(() => validarComando({ operacao: "abrir", url: "file:///C:/privado" }));
  assert.throws(() => validarComando({ operacao: "focar" }));
  assert.equal(validarComando({ operacao: "estado", navegador: "brave" }).navegador, "brave");
  assert.throws(() => validarComando({ operacao: "estado", navegador: "outro" }), /brave/);
  assert.throws(() => validarComando({ operacao: "clicar", aba: 1, controle: 1 }));
  assert.deepEqual(validarComando({ operacao: "liberar", aba: 4 }), { operacao: "liberar", aba: 4 });
  assert.deepEqual(validarComando({ operacao: "devolver", aba: 4 }), { operacao: "devolver", aba: 4 });
  assert.deepEqual(validarComando({ operacao: "capturar", aba: 4 }), { operacao: "capturar", aba: 4 });
  const ponto = { operacao: "clicar-ponto", aba: 4, captura: "0f24671f-2882-42c5-8c55-916557e70864", x: 0, y: 20 };
  assert.deepEqual(validarComando(ponto), ponto);
  assert.throws(() => validarComando({ ...ponto, x: -1 }), /inválido para x/);
  assert.throws(() => validarComando({ ...ponto, captura: "inválida" }), /comando capturar/);
  assert.throws(() => validarComando({ operacao: "consultar", id: "inválido" }), /--id/);
  assert.deepEqual(validarComando({ operacao: "consultar", id: ponto.captura.toUpperCase() }), { operacao: "consultar", id: ponto.captura });
  assert.equal(validarComando({ operacao: "abrir", url: "https://example.invalid" }).url, "https://example.invalid/");
});

test("fechar exige uma aba explícita e valida a referência de leitura", () => {
  const fechar = { operacao: "fechar", aba: 4 };
  const comLeitura = { ...fechar, leitura: randomUUID(), navegador: "chrome" };
  assert.deepEqual(validarComando(fechar), fechar);
  assert.deepEqual(validarComando(validarComando(comLeitura)), comLeitura);
  assert.throws(() => validarComando({ operacao: "fechar" }), /--aba/);
  assert.throws(() => validarComando({ ...fechar, url: "https://example.invalid/" }), /--aba/);
  assert.throws(() => validarComando({ ...fechar, busca: "teste" }), /--aba/);
  assert.throws(() => validarComando({ ...fechar, leitura: "abc" }), /--leitura/);
  assert.throws(() => validarComando({ ...fechar, ler: true }), /operação/);
  for (const operacao of ["liberar", "devolver"]) {
    assert.throws(() => validarComando({ operacao, url: "https://example.invalid/" }), /--aba/);
    assert.throws(() => validarComando({ operacao, busca: "teste" }), /--aba/);
  }
});

test("abrir e focar aceitam um nome de tarefa curto", () => {
  const abrir = validarComando({ operacao: "abrir", url: "https://example.invalid", tarefa: "  Revisão   · Entrega Clara  " });
  assert.equal(abrir.tarefa, "Revisão · Entrega Clara");
  const tarefaNoLimite = "📦".repeat(60);
  assert.equal(validarComando({ operacao: "focar", aba: 4, tarefa: tarefaNoLimite }).tarefa, tarefaNoLimite);
  for (const tarefa of [42, " \t ", "a".repeat(61)]) {
    assert.throws(() => validarComando({ operacao: "abrir", url: "https://example.invalid", tarefa }), /nome de tarefa/);
  }
  assert.throws(() => validarComando({ operacao: "ler", aba: 4, tarefa: "Relatório" }), /abrir ou focar/);
});

test("digitar exige aba e texto sem referência a um controle da leitura", () => {
  const digitar = { operacao: "digitar", aba: 4, texto: "Preço de 1.234,56" };
  assert.deepEqual(validarComando(digitar), digitar);
  assert.throws(() => validarComando({ ...digitar, aba: undefined }), /aba/);
  assert.throws(() => validarComando({ ...digitar, leitura: randomUUID() }), /preencher/);
  assert.throws(() => validarComando({ ...digitar, controle: 1 }), /preencher/);
  for (const texto of [undefined, 43, "", "a".repeat(501)]) {
    assert.throws(() => validarComando({ ...digitar, texto }), /texto/);
  }
});

test("a leitura de valores e as observações adicionais dependem de pedido explícito", () => {
  const ler = { operacao: "ler", aba: 1, conteudo: false };
  assert.deepEqual(validarComando(ler), ler);
  const retorno = { ler: true, conteudo: true, formulario: true, capturar: true };
  for (const dados of [
    { ...ler, formulario: true, capturar: true },
    { operacao: "abrir", url: "https://example.invalid/", ...retorno },
    { operacao: "digitar", aba: 4, texto: "10", ...retorno },
    { operacao: "preencher", aba: 4, controle: 2, leitura: randomUUID(), texto: "", ...retorno }
  ]) {
    assert.deepEqual(validarComando(validarComando(dados)), dados);
  }
  assert.throws(() => validarComando({ operacao: "focar", aba: 4, formulario: true }), /--ler/);
  assert.throws(() => validarComando({ operacao: "estado", ler: true }), /operação/);
  assert.throws(() => validarComando({ operacao: "liberar", aba: 1, capturar: true }), /operação/);
  assert.throws(() => validarComando({ ...ler, ler: true }), /operação/);
});

test("a continuação e a rolagem interna exigem referências da aba", () => {
  const id = "0f24671f-2882-42c5-8c55-916557e70864";
  const ler = { operacao: "ler", aba: 4, continuar: id, conteudo: false };
  assert.deepEqual(validarComando(ler), ler);
  assert.throws(() => validarComando({ ...ler, aba: undefined }), /comando ler/);
  assert.throws(() => validarComando({ ...ler, continuar: "incorreto" }), /comando ler/);
  const rolar = { operacao: "rolar", aba: 4, paineis: id, painel: 2, pixels: -500 };
  assert.deepEqual(validarComando(rolar), rolar);
  assert.throws(() => validarComando({ ...rolar, aba: undefined }), /comando paineis/);
  assert.throws(() => validarComando({ ...rolar, paineis: undefined }), /comando paineis/);
  assert.throws(() => validarComando({ ...rolar, painel: 0 }), /inválido para painel/);
  assert.deepEqual(validarComando({ operacao: "rolar" }), { operacao: "rolar", pixels: 500 });
});

test("o canal local entrega uma ação só à extensão autenticada", async t => {
  const ambiente = await iniciarControleTeste(t);
  const { cliente, origem, url } = ambiente;

  const externa = new WebSocket(url, { origin: "https://externo.invalid" });
  await new Promise(resolve => externa.once("error", erro => {
    assert.match(erro.message, /403/);
    resolve();
  }));
  const falsa = new WebSocket(url, { origin: origem });
  await new Promise((resolve, reject) => {
    falsa.once("error", reject);
    falsa.once("open", () => falsa.send(JSON.stringify({ tipo: "inicio", chave: "invalida", navegador: "edge" })));
    falsa.once("close", codigo => { assert.equal(codigo, 1008); resolve(); });
  });

  await assert.rejects(rodarControle({ operacao: "focar", busca: "Relatório" }, cliente), /ainda não conectou/);
  const extensao = await conectarExtensao(ambiente);

  const limite = Date.now() + 3000;
  let estado;
  do {
    estado = await rodarControle({ operacao: "estado", navegador: "edge" }, cliente);
    if (!estado.conectados.length) await new Promise(resolve => setTimeout(resolve, 30));
  } while (!estado.conectados.length && Date.now() < limite);
  assert.deepEqual(estado.conectados, ["edge"]);

  extensao.once("message", dados => {
    const pedido = JSON.parse(dados.toString());
    assert.equal(pedido.tipo, "comando");
    assert.equal(pedido.comando.url, "https://example.invalid/relatorio");
    extensao.send(JSON.stringify({ tipo: "resultado", id: pedido.id, resultado: { aba: 9, ativa: true } }));
  });
  const resposta = await rodarControle({
    operacao: "focar", navegador: "edge", url: "https://example.invalid/relatorio"
  }, cliente);
  assert.deepEqual(resposta, { aba: 9, ativa: true });
});

test("a consulta recupera a confirmação da mesma sessão depois da desconexão", { timeout: 5000 }, async t => {
  const ambiente = await iniciarControleTeste(t);
  const sessao = randomUUID();
  const extensao = await conectarExtensao(ambiente, sessao);
  const comando = { operacao: "rolar", aba: 9, navegador: "edge" };
  const pedido = proximaMensagem(extensao);
  const operacao = rodarControle(comando, ambiente.cliente).catch(erro => erro);
  const { id } = await pedido;
  const consultar = () => rodarControle({ operacao: "consultar", id }, ambiente.cliente);
  const registro = { id, ...comando };
  assert.deepEqual(await consultar(), { ...registro, estado: "pendente" });

  extensao.terminate();
  const erro = await operacao;
  assert.match(erro.message, new RegExp("rolar.*edge.*aba 9.*consultar --id " + id));
  assert.deepEqual(erro.pendencia, { ...registro, estado: "indeterminada" });
  assert.match((await consultar()).erro, /se desconectou/);

  const outroPerfil = await conectarExtensao(ambiente, randomUUID());
  await confirmar(outroPerfil, id, { resultado: { aba: 42, executada: true } });
  assert.equal((await consultar()).estado, "indeterminada");

  const reconectada = await conectarExtensao(ambiente, sessao);
  const recebidas = [];
  reconectada.on("message", dados => recebidas.push(JSON.parse(dados.toString()).tipo));
  const resultado = { aba: 9, executada: true };
  await confirmar(reconectada, id, { resultado });
  assert.deepEqual(await consultar(), { ...registro, estado: "concluida", resultado });
  assert.deepEqual(recebidas, ["recebido"]);
  const desconhecido = randomUUID();
  assert.deepEqual(await rodarControle({ operacao: "consultar", id: desconhecido }, ambiente.cliente), {
    id: desconhecido, estado: "desconhecida"
  });
});

test("o prazo da CLI e a interrupção do cliente preservam resultados posteriores", { timeout: 5000 }, async t => {
  const ambiente = await iniciarControleTeste(t, { tempoResposta: 700 });
  const extensao = await conectarExtensao(ambiente, randomUUID());
  const comando = { operacao: "rolar", aba: 9 };
  const consultar = id => rodarControle({ operacao: "consultar", id }, ambiente.cliente);

  const pedidoLento = proximaMensagem(extensao);
  const lenta = rodarControle(comando, ambiente.cliente).catch(erro => erro);
  const { id: lento } = await pedidoLento;
  assert.match((await lenta).message, /não confirmou.*consultar --id/);
  assert.equal((await consultar(lento)).estado, "indeterminada");
  await confirmar(extensao, lento, {});
  assert.equal((await consultar(lento)).estado, "indeterminada");
  await confirmar(extensao, lento, { erro: "O comando venceu antes de ser executado." });
  assert.deepEqual(await consultar(lento), {
    id: lento, ...comando, navegador: "edge", estado: "erro", erro: "O comando venceu antes de ser executado."
  });

  const cancelamento = new AbortController();
  const pedidoCancelado = proximaMensagem(extensao);
  const cancelada = rodarControle(comando, { ...ambiente.cliente, sinal: cancelamento.signal }).catch(erro => erro);
  const { id: cancelado } = await pedidoCancelado;
  cancelamento.abort();
  assert.equal((await cancelada).pendencia.id, cancelado);
  const resultado = { aba: 9, executada: true };
  await confirmar(extensao, cancelado, { resultado });
  assert.deepEqual(await consultar(cancelado), { id: cancelado, ...comando, navegador: "edge", estado: "concluida", resultado });
});
