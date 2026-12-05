import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { WebSocket } from "ws";
import { ENDERECO_CONTROLE, criarControle } from "../src/agente/controle.js";
import { rodarControle } from "../src/agente/cli.js";
import { criarServidor, escutarLocal } from "../src/agente/ponte.js";
import { CAMINHO_CONTROLE, validarComando } from "../src/extensao/protocolo-controle.js";

test("o controlador aceita apenas operações tipadas e endereços web", () => {
  assert.throws(() => validarComando({ operacao: "avaliar", texto: "alert(1)" }));
  assert.throws(() => validarComando({ operacao: "abrir", url: "file:///C:/privado" }));
  assert.throws(() => validarComando({ operacao: "focar" }));
  assert.equal(validarComando({ operacao: "estado", navegador: "brave" }).navegador, "brave");
  assert.throws(() => validarComando({ operacao: "estado", navegador: "outro" }), /brave/);
  assert.throws(() => validarComando({ operacao: "clicar", aba: 1, controle: 1 }));
  assert.deepEqual(validarComando({ operacao: "liberar", aba: 4 }), { operacao: "liberar", aba: 4 });
  assert.equal(validarComando({ operacao: "abrir", url: "https://example.invalid" }).url, "https://example.invalid/");
});

test("o canal local entrega uma ação só à extensão autenticada", async t => {
  await mkdir(".abaqui", { recursive: true });
  const pasta = await mkdtemp(join(".abaqui", "controle-teste-"));
  const identidade = pathToFileURL(join(pasta, "identidade.json"));
  const endereco = ENDERECO_CONTROLE + "-" + pasta.split("-").at(-1);
  const origem = "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const controle = criarControle({ endereco, identidade });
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

  const cliente = { endereco, identidade };
  await assert.rejects(rodarControle({ operacao: "focar", busca: "Relatório" }, cliente), /ainda não conectou/);
  const extensao = new WebSocket(url, { origin: origem });
  await new Promise((resolve, reject) => {
    extensao.once("error", reject);
    extensao.once("open", () => {
      extensao.send(JSON.stringify({ tipo: "inicio", chave, navegador: "edge" }), resolve);
    });
  });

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
