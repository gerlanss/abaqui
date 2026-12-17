import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { WebSocket } from "ws";
import { ENDERECO_CONTROLE, criarControle } from "../src/agente/controle.js";
import { rodarControle } from "../src/agente/cli.js";
import { criarServidor, escutarLocal } from "../src/agente/ponte.js";
import { CAMINHO_CONTROLE, validarComando } from "../src/extensao/protocolo-controle.js";

// Não herde a conversa real do assistente que iniciou o processo de teste.
const variaveisConversa = ["ABAQUI_CONVERSA", "CODEX_THREAD_ID", "CODEX_SESSION_ID"];
for (const variavel of variaveisConversa) delete process.env[variavel];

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

async function conectarExtensao({ origem, chave, url }, sessao, multichat) {
  const extensao = new WebSocket(url, { origin: origem });
  await once(extensao, "open");
  const resposta = proximaMensagem(extensao);
  extensao.send(JSON.stringify({ tipo: "inicio", chave, navegador: "edge", sessao, multichat }));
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

test("o protocolo conserva a chave opaca da conversa e só permite ativar em abrir", () => {
  const conversa = "0123456789abcdef".repeat(2);
  const abrir = { operacao: "abrir", url: "https://example.invalid/", conversa, ativar: true };
  const consultar = { operacao: "consultar", id: randomUUID(), conversa };
  for (const comando of [abrir, consultar, { operacao: "fechar", aba: 4, conversa }]) {
    assert.deepEqual(validarComando(validarComando(comando)), comando);
  }
  for (const valor of ["", "Meu trabalho", conversa.toUpperCase(), conversa + "0", 12, null]) {
    assert.throws(() => validarComando({ ...consultar, conversa: valor }), /conversa inválido/);
  }
  assert.throws(() => validarComando({ ...consultar, ativar: true }), /--ativar/);
  assert.throws(() => validarComando({ ...abrir, ativar: "true" }), /--ativar/);
  assert.deepEqual(validarComando({ operacao: "abrir", url: abrir.url }), { operacao: "abrir", url: abrir.url });
});

test("a CLI escolhe a conversa por prioridade sem transmitir nomes ou identificadores originais", { timeout: 5000 }, async t => {
  const ambiente = await iniciarControleTeste(t);
  const extensao = await conectarExtensao(ambiente, randomUUID(), true);
  t.after(() => { for (const variavel of variaveisConversa) delete process.env[variavel]; });
  const thread = randomUUID();
  const sessao = randomUUID();
  process.env.CODEX_SESSION_ID = sessao;
  process.env.CODEX_THREAD_ID = thread;
  process.env.ABAQUI_CONVERSA = "Tarefa ambiente";
  const verificar = async (nome, conversa) => {
    const pedido = proximaMensagem(extensao);
    const operacao = rodarControle({ operacao: "abrir", url: "https://example.invalid", conversa, ativar: true }, ambiente.cliente);
    const mensagem = await pedido;
    const digest = createHash("sha256").update(nome).digest("hex").slice(0, 32);
    assert.equal(mensagem.comando.conversa, digest);
    assert.equal(mensagem.comando.ativar, true);
    assert(!JSON.stringify(mensagem).includes(nome));
    await confirmar(extensao, mensagem.id, { resultado: { aba: 1 } });
    assert.deepEqual(await operacao, { aba: 1 });
    const estado = await rodarControle({ operacao: "estado", conversa }, ambiente.cliente);
    assert.equal(estado.conversa, "Conversa " + digest.slice(0, 8));
  };
  for (const conversa of ["", "  ", "a".repeat(129), null, 34]) {
    await assert.rejects(rodarControle({ operacao: "abas", conversa }, ambiente.cliente), /--conversa/);
  }
  await verificar("Tarefa explícita", "  Tarefa explícita ");
  await verificar("Tarefa ambiente");
  delete process.env.ABAQUI_CONVERSA;
  await verificar(thread);
  delete process.env.CODEX_THREAD_ID;
  await verificar(sessao);
});

test("quatro conversas compartilham uma extensão e só consultam as próprias operações", { timeout: 5000 }, async t => {
  const ambiente = await iniciarControleTeste(t);
  const extensao = await conectarExtensao(ambiente, randomUUID(), true);
  const consultar = (id, conversa) => rodarControle({ operacao: "consultar", id, conversa }, ambiente.cliente);
  const pendentes = [];
  for (const conversa of ["um", "dois", "três", "quatro", undefined]) {
    const pedido = proximaMensagem(extensao);
    const operacao = rodarControle({ operacao: "ler", aba: 5, conversa }, ambiente.cliente);
    const { id, comando } = await pedido;
    pendentes.push({ id, conversa, chave: comando.conversa, operacao });
    assert.equal((await consultar(id, conversa)).estado, "pendente");
    assert.deepEqual(await consultar(id, "intrusa"), { id, estado: "desconhecida" });
  }
  assert.equal(new Set(pendentes.map(p => p.chave)).size, pendentes.length);
  for (const { id, conversa, operacao } of pendentes.reverse()) {
    const resultado = { aba: 5, leitura: randomUUID() };
    await confirmar(extensao, id, { resultado });
    assert.deepEqual(await operacao, resultado);
    assert.deepEqual(await consultar(id, conversa), { id, operacao: "ler", aba: 5, navegador: "edge", estado: "concluida", resultado });
    for (const outro of pendentes) {
      if (outro.id !== id) assert.deepEqual(await consultar(id, outro.conversa), { id, estado: "desconhecida" });
    }
  }
});

test("a CLI bloqueia conversas em ponte ou extensão antigas antes de executar", async t => {
  const ambiente = await iniciarControleTeste(t);
  const extensao = await conectarExtensao(ambiente);
  const comando = { operacao: "abrir", url: "https://example.invalid", conversa: "projeto" };
  let envios = 0;
  extensao.on("message", () => envios++);
  await assert.rejects(rodarControle(comando, ambiente.cliente), /recarregue a extensão/);
  const esperar = { operacao: "abrir", url: "https://example.invalid", ler: true, estavelMs: 600 };
  const restrita = { operacao: "ler", aba: 5, campos: ["Total"] };
  await assert.rejects(rodarControle(esperar, ambiente.cliente), /recarregue a extensão/);
  await assert.rejects(rodarControle(restrita, ambiente.cliente), /recarregue a extensão/);
  await writeFile(ambiente.cliente.identidade, JSON.stringify({ chave: ambiente.chave }));
  await assert.rejects(rodarControle(comando, ambiente.cliente), /Reinicie a ponte/);
  await assert.rejects(rodarControle(esperar, ambiente.cliente), /Reinicie a ponte/);
  await assert.rejects(rodarControle(restrita, ambiente.cliente), /Reinicie a ponte/);
  assert.equal(envios, 0);
});

test("seleção de campos é explícita e não permite incluir a página ou uma imagem", () => {
  const ler = { operacao: "ler", aba: 5 };
  const filtrada = { ...ler, campos: [" Oferta ", "Total", "Oferta"] };
  const comando = validarComando(filtrada);
  assert.deepEqual(comando.campos, ["Oferta", "Total"]);
  assert.equal(comando.formulario, true);
  assert.deepEqual(validarComando(comando), comando);
  const lista = validarComando({ ...ler, listarCampos: true });
  assert.equal(lista.listarCampos, true);
  assert(!lista.formulario);
  assert.deepEqual(validarComando(lista), lista);
  for (const campos of [[], "Preço", [" "], [false], null, ["x".repeat(101)], Array(37).fill("valor")]) {
    assert.throws(() => validarComando({ ...ler, campos }), /--campo/);
  }
  for (const opcao of [{ continuar: randomUUID() }, { conteudo: true }, { capturar: true }]) {
    assert.throws(() => validarComando({ ...filtrada, ...opcao }), /--campo/);
    assert.throws(() => validarComando({ ...lista, ...opcao }), /--campo/);
  }
  assert.throws(() => validarComando({ ...lista, formulario: true }), /--listar-campos/);
  assert.throws(() => validarComando({ ...lista, campos: ["Oferta"] }), /--listar-campos/);
  assert.throws(() => validarComando({ operacao: "capturar", campos: ["Total"] }), /--campo/);
});

test("a janela de estabilidade é limitada e exige leitura ou captura", () => {
  for (const operacao of ["ler", "capturar"]) {
    for (const estavelMs of [200, 1200, 3000]) {
      const comando = validarComando({ operacao, estavelMs });
      assert.equal(validarComando(comando).estavelMs, estavelMs);
    }
  }
  for (const estavelMs of [0, 199, 3001, 200.5, "500", true, null]) {
    assert.throws(() => validarComando({ operacao: "ler", estavelMs }), /estavel-ms/);
  }
  assert.throws(() => validarComando({ operacao: "rolar", estavelMs: 500 }), /leitura ou captura/);
  assert.equal(validarComando({ operacao: "rolar", capturar: true, estavelMs: 650 }).estavelMs, 650);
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
  const extensao = await conectarExtensao(ambiente, sessao, true);
  const conversa = "Conversa local interrompida";
  const comando = { operacao: "rolar", aba: 9, navegador: "edge" };
  const pedido = proximaMensagem(extensao);
  const operacao = rodarControle({ ...comando, conversa }, ambiente.cliente).catch(erro => erro);
  const { id } = await pedido;
  const consultar = () => rodarControle({ operacao: "consultar", id, conversa }, ambiente.cliente);
  const registro = { id, ...comando };
  assert.deepEqual(await consultar(), { ...registro, estado: "pendente" });

  extensao.terminate();
  const erro = await operacao;
  assert.match(erro.message, new RegExp("rolar.*edge.*aba 9.*consultar --id " + id));
  assert.match(erro.message, /--conversa/);
  assert(!erro.message.includes(conversa));
  assert.deepEqual(erro.pendencia, { ...registro, estado: "indeterminada" });
  assert.match((await consultar()).erro, /se desconectou/);
  assert.deepEqual(await rodarControle({ operacao: "consultar", id }, ambiente.cliente), { id, estado: "desconhecida" });

  const outroPerfil = await conectarExtensao(ambiente, randomUUID());
  await confirmar(outroPerfil, id, { resultado: { aba: 42, executada: true } });
  assert.equal((await consultar()).estado, "indeterminada");

  const reconectada = await conectarExtensao(ambiente, sessao, true);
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
