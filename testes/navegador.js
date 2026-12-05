import assert from "node:assert/strict";
import { join } from "node:path";
import { cp, mkdir, mkdtemp, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { criarServidor, escutarLocal, origemExtensao } from "../src/agente/ponte.js";
import { modeloInstalado, subirModelo } from "../src/agente/iniciar.js";
import { planejar } from "../src/agente/modelo.js";
import { MODELO_PADRAO, URL_PONTE } from "../src/extensao/limites.js";

import { ARQUIVO_IDENTIDADE } from "../src/extensao/protocolo-controle.js";

const fonteExtensao = fileURLToPath(new URL("../src/extensao", import.meta.url));
const testarEdge = process.argv.includes("--edge");
const usarAgenteAtivo = process.argv.includes("--agente-ativo");
const pastaTestes = fileURLToPath(new URL("../.abaqui", import.meta.url));
await mkdir(pastaTestes, { recursive: true });
const pasta = await mkdtemp(join(pastaTestes, "e2e-painel-"));
const perfil = join(pasta, "perfil");
const extensao = join(pasta, "extensao");
await cp(fonteExtensao, extensao, { recursive: true, filter: caminho => !caminho.endsWith(ARQUIVO_IDENTIDADE) });
const artefatos = fileURLToPath(new URL("../output/playwright", import.meta.url));
process.env.PLAYWRIGHT_BROWSERS_PATH = fileURLToPath(new URL("../.abaqui/navegadores", import.meta.url));
const require = createRequire(new URL("../.abaqui/ferramentas/package.json", import.meta.url));
const { chromium } = require("playwright");

const manifesto = JSON.parse(await readFile(new URL("../src/extensao/manifest.json", import.meta.url), "utf8"));
const origem = origemExtensao(manifesto);
const motor = usarAgenteAtivo ? null : await subirModelo();
const servidor = motor && criarServidor({
  origem,
  planejador: async (contexto, sinal) => {
    try {
      return await planejar(MODELO_PADRAO, contexto, sinal);
    } catch (erro) {
      console.error("Modelo no teste:", erro.message);
      throw erro;
    }
  }
});
let navegador;
let painel;
const erros = [];
const tentativasExternas = [];

try {
  if (servidor) {
    assert(await modeloInstalado(MODELO_PADRAO), "O modelo de teste precisa estar instalado no projeto.");
    await escutarLocal(servidor);
  }
  await mkdir(artefatos, { recursive: true });
  const navegadorLocal = testarEdge
    ? { executablePath: join(process.env["ProgramFiles(x86)"], "Microsoft", "Edge", "Application", "msedge.exe"), ignoreDefaultArgs: ["--disable-extensions"] }
    : { channel: "chromium" };
  const argsExtensao = testarEdge ? [] : ["--disable-extensions-except=" + extensao, "--load-extension=" + extensao];
  navegador = await chromium.launchPersistentContext(perfil, {
    ...navegadorLocal,
    headless: true,
    viewport: { width: 390, height: 840 },
    args: [
      ...argsExtensao,
      "--disable-background-networking",
      "--proxy-server=http://127.0.0.1:1",
      "--proxy-bypass-list=127.0.0.1",
      "--enable-unsafe-extension-debugging"
    ]
  });
  navegador.on("request", pedido => {
    const url = new URL(pedido.url());
    if (["http:", "https:"].includes(url.protocol) && url.origin !== URL_PONTE) tentativasExternas.push(url.origin);
  });

  const aba = navegador.pages()[0] ?? await navegador.newPage();
  const agenteCdp = await navegador.browser().newBrowserCDPSession();
  const id = new URL(origem).hostname;
  const versao = await agenteCdp.send("Browser.getVersion");
  if (testarEdge) {
    assert.match(versao.product, /^Edg\//);
    const instalada = await agenteCdp.send("Extensions.loadUnpacked", { path: extensao });
    assert.equal(instalada.id, id);
  }
  await aba.goto(URL_PONTE + "/demo");
  assert.match(await aba.locator("#total").innerText(), /Outubro/);
  const urlWorker = origem + "/fundo.js";
  const worker = navegador.serviceWorkers().find(item => item.url() === urlWorker) ??
    await navegador.waitForEvent("serviceworker", { predicate: item => item.url() === urlWorker, timeout: 8000 });
  await worker.evaluate(() => chrome.runtime.getManifest().name);
  await aba.bringToFront();
  const { targetInfos } = await agenteCdp.send("Target.getTargets", { filter: [{ type: "tab" }] });
  assert.equal(targetInfos.length, 1, "O teste começa com uma única aba na janela isolada.");
  await agenteCdp.send("Extensions.triggerAction", { id, targetId: targetInfos[0].targetId });
  console.log(versao.product + " concedeu acesso pela ação da extensão.");

  painel = await navegador.newPage();
  painel.on("pageerror", erro => erros.push(erro.message));
  await painel.goto(origem + "/painel.html");
  await painel.locator("#titulo-aba").filter({ hasText: "Relatório de pedidos" }).waitFor({ timeout: 7000 });
  await painel.locator("#estado-conexao").filter({ hasText: "Conexão local" }).waitFor({ timeout: 10000 });
  assert.equal(await painel.locator('input[type="password"]').count(), 0);
  console.log("A extensão conectou sozinha.");

  if (servidor) {
    await new Promise(resolve => {
      servidor.close(resolve);
      servidor.closeAllConnections();
    });
    await painel.locator("#estado-conexao").filter({ hasText: "Agente indisponível" }).waitFor({ timeout: 10000 });
    assert(await painel.getByRole("button", { name: "Iniciar tarefa" }).isDisabled());
    await escutarLocal(servidor);
    await painel.locator("#estado-conexao").filter({ hasText: "Conexão local" }).waitFor({ timeout: 14000 });
    console.log("A extensão detectou a volta do agente e se reconectou.");
  }

  async function pedirSemConfirmacao(pedido) {
    await painel.locator("#pedido").fill(pedido);
    await painel.getByRole("button", { name: "Iniciar tarefa" }).click();
    const resultado = painel.locator('#confirmacao, [data-tipo="resposta"], [data-tipo="erro"]').filter({ visible: true }).first();
    await resultado.waitFor({ timeout: 95000 });
    assert.equal(await resultado.getAttribute("data-tipo"), "resposta", await resultado.innerText());
    return resultado.innerText();
  }

  const descricao = await pedirSemConfirmacao("O que tu enxerga aqui?");
  assert.match(descricao, /relatório|outubro|pedidos/i);
  assert.match(await aba.locator("#total").innerText(), /Outubro/);
  assert.equal(await painel.locator('[data-tipo="acao"]').count(), 0);

  const resultado = await pedirSemConfirmacao("Seleciona novembro no mês do relatório e me diz o total que aparece depois.");
  assert.match(await aba.locator("#total").innerText(), /Novembro · Total de R\$ 2\.360,00/);
  assert.match(resultado, /2[.]?360[,.]00/);
  assert(await painel.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Painel sem rolagem horizontal a 390 px.");
  assert.deepEqual(erros, []);
  assert.deepEqual(tentativasExternas, []);
  await painel.screenshot({ path: artefatos + (testarEdge ? "/abaqui-edge-390.png" : "/abaqui-390.png") });
  await painel.setViewportSize({ width: 1024, height: 840 });
  assert(await painel.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Painel sem rolagem horizontal a 1024 px.");
  console.log("Leitura sem cliques e filtro aplicado sem confirmação · R$ 2.360,00 · painel verificado a 390 px.");

  await aba.goto("about:blank");
  await painel.locator("#titulo-aba").filter({ hasText: "Nenhuma aba vinculada" }).waitFor({ timeout: 17000 });
  assert(await painel.getByRole("button", { name: "Iniciar tarefa" }).isDisabled());
  console.log("Vínculo revogado após sair da origem autorizada.");
} catch (erro) {
  if (painel) {
    console.error("Estado do teste:", await painel.locator("#estado").innerText().catch(() => ""));
    console.error("Atividade:", await painel.locator("#historico").innerText().catch(() => ""));
    console.error("Proposta:", await painel.locator("#acao-proposta").innerText().catch(() => ""));
  }
  console.error(erro.message);
  process.exitCode = 1;
} finally {
  await navegador?.close();
  servidor?.closeAllConnections();
  servidor?.close();
  motor?.encerrar();
}
