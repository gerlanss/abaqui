import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { request } from "node:http";
import test from "node:test";
import { criarServidor, escutarLocal, origemExtensao } from "../src/agente/ponte.js";
import { prepararAcoes, traduzirEscolha, validarPasso } from "../src/agente/modelo.js";
import { URL_PONTE } from "../src/extensao/limites.js";

const manifesto = JSON.parse(await readFile(new URL("../src/extensao/manifest.json", import.meta.url), "utf8"));
const origem = origemExtensao(manifesto);

test("o controlador opera sites web e a rede da extensão fica restrita ao loopback", () => {
  assert.deepEqual(manifesto.permissions, ["activeTab", "scripting", "sidePanel", "alarms", "storage", "tabGroups"]);
  assert.deepEqual(manifesto.host_permissions, ["http://*/*", "https://*/*"]);
  const conexoes = manifesto.content_security_policy.extension_pages.split(";").map(diretriz => diretriz.trim()).find(diretriz => diretriz.startsWith("connect-src "));
  assert.equal(conexoes, "connect-src 'self' " + URL_PONTE + " " + URL_PONTE.replace(/^http:/, "ws:"));
  assert(!Object.hasOwn(manifesto, "content_scripts"));
});

test("a extensão obtém a sessão automaticamente e a ponte rejeita origens e credenciais inválidas", async t => {
  let chamadas = 0;
  const servidor = criarServidor({
    origem,
    planejador: async contexto => {
      chamadas++;
      assert.equal(contexto.pedido, "Mostra o total");
      return { tipo: "responder", alvo: 0, opcao: 0, texto: "R$ 12,00" };
    }
  });
  await escutarLocal(servidor, 0);
  t.after(() => { servidor.closeAllConnections(); servidor.close(); });
  const { address, port } = servidor.address();
  assert.equal(address, "127.0.0.1");

  const contexto = { pedido: "Mostra o total", observacao: { texto: "R$ 12,00", controles: [] }, historico: [] };
  const url = "http://127.0.0.1:" + port;
  const abrir = (origin, contentType = "application/json") => fetch(url + "/v1/sessao", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": contentType },
    body: "{}"
  });
  const enviar = (origin, sessao, dados = contexto) => fetch(url + "/v1/passo", {
    method: "POST",
    headers: { Origin: origin, Authorization: "Bearer " + sessao, "Content-Type": "application/json" },
    body: JSON.stringify(dados)
  });
  const origemExterna = await abrir("https://externo.invalid");
  assert.equal(origemExterna.status, 403);
  assert.equal(origemExterna.headers.get("access-control-allow-origin"), null);
  assert.equal((await abrir(origem, "text/plain")).status, 415);
  const inicio = await abrir(origem);
  assert.equal(inicio.status, 200);
  assert.equal(inicio.headers.get("cache-control"), "no-store");
  const { sessao } = await inicio.json();
  assert.equal(typeof sessao, "string");
  const outraSessao = await (await abrir(origem)).json();
  assert.notEqual(outraSessao.sessao, sessao);
  assert.equal((await enviar("https://externo.invalid", sessao)).status, 403);
  assert.equal((await enviar(origem, "incorreta")).status, 401);
  assert.equal((await enviar(origem, sessao.slice(0, -1) + (sessao.endsWith("A") ? "B" : "A"))).status, 401);
  assert.equal((await enviar(origem, sessao, { pedido: "sem observação" })).status, 400);
  const statusHost = await new Promise((resolve, reject) => {
    const pedido = request({ hostname: address, port, path: "/demo", headers: { Host: "externo.invalid" } }, resposta => {
      resposta.resume();
      resolve(resposta.statusCode);
    });
    pedido.on("error", reject).end();
  });
  assert.equal(statusHost, 421);
  assert.equal(chamadas, 0);
  const sucesso = await enviar(origem, sessao);
  assert.equal(sucesso.status, 200);
  assert.equal(sucesso.headers.get("cache-control"), "no-store");
  assert.equal((await sucesso.json()).passo.texto, "R$ 12,00");
  assert.equal(chamadas, 1);
});

test("o protocolo do modelo aceita apenas ações tipadas com texto e índices limitados", () => {
  assert.throws(() => validarPasso({ tipo: "avaliar_javascript", alvo: 1, opcao: 0, texto: "vazio" }));
  assert.throws(() => validarPasso({ tipo: "clicar", alvo: -1, opcao: 0, texto: "" }));
  assert.throws(() => validarPasso({ tipo: "preencher", alvo: 1, opcao: 0, texto: "x".repeat(520) }));
  assert.equal(validarPasso({ tipo: "selecionar", alvo: 1, opcao: 2, texto: "" }).opcao, 2);
});

test("uma opção explicitamente pedida permanece selecionada após o passo confirmado", () => {
  const controle = {
    id: 1, tipo: "selecionar", rotulo: "Mês", atual: 0,
    opcoes: [{ id: 0, rotulo: "Outubro" }, { id: 1, rotulo: "Novembro" }, { id: 2, rotulo: "Dezembro" }]
  };
  const pedido = "Seleciona novembro e mostra o total";
  const antes = prepararAcoes([controle], pedido);
  assert.equal(antes.acoes.length, 1);
  assert.equal(traduzirEscolha({ escolha: 1, texto: "" }, antes.acoes).opcao, 1);
  const depois = prepararAcoes([{ ...controle, atual: 1 }], pedido);
  assert.deepEqual(depois.filtrosAtuais, ["Mês = Novembro"]);
  assert.deepEqual(depois.acoes, []);
  assert.throws(() => traduzirEscolha({ escolha: 1, texto: "" }, depois.acoes));
});
