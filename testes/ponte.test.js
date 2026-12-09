import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { request } from "node:http";
import test from "node:test";
import { criarServidor, escutarLocal, origemExtensao } from "../src/agente/ponte.js";
import { URL_PONTE } from "../src/extensao/limites.js";

const manifesto = JSON.parse(await readFile(new URL("../src/extensao/manifest.json", import.meta.url), "utf8"));

test("a extensão mantém conexões restritas ao loopback", () => {
  assert.deepEqual(manifesto.permissions, ["activeTab", "scripting", "sidePanel", "alarms", "storage", "tabGroups", "debugger"]);
  assert.deepEqual(manifesto.host_permissions, ["http://*/*", "https://*/*"]);
  const conexoes = manifesto.content_security_policy.extension_pages.split(";").map(diretriz => diretriz.trim())
    .find(diretriz => diretriz.startsWith("connect-src "));
  assert.equal(conexoes, "connect-src 'self' " + URL_PONTE + " " + URL_PONTE.replace(/^http:/, "ws:"));
  assert(!Object.hasOwn(manifesto, "content_scripts"));
});

test("a rota HTTP serve a demonstração local e rejeita outros destinos", async t => {
  const servidor = criarServidor({ origem: origemExtensao(manifesto) });
  await escutarLocal(servidor, 0);
  t.after(() => { servidor.closeAllConnections(); servidor.close(); });
  const { address, port } = servidor.address();
  assert.equal(address, "127.0.0.1");
  const url = "http://" + address + ":" + port;

  const demo = await fetch(url + "/demo");
  assert.equal(demo.status, 200);
  assert.equal(demo.headers.get("cache-control"), "no-store");
  assert.match(await demo.text(), /Relatório de pedidos/);
  for (const caminho of ["/v1/sessao", "/v1/passo", "/demo"]) {
    const resposta = await fetch(url + caminho, { method: "POST" });
    assert.equal(resposta.status, 404);
    assert.equal(resposta.headers.get("access-control-allow-origin"), null);
  }

  const statusHost = await new Promise((resolve, reject) => {
    const pedido = request({ hostname: address, port, path: "/demo", headers: { Host: "externo.invalid" } }, resposta => {
      resposta.resume();
      resolve(resposta.statusCode);
    });
    pedido.on("error", reject).end();
  });
  assert.equal(statusHost, 421);
});
