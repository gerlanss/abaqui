import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ENDERECO_CONTROLE, criarControle } from "../src/agente/controle.js";
import { rodarControle } from "../src/agente/cli.js";
import { criarServidor, escutarLocal, origemExtensao } from "../src/agente/ponte.js";
import { ARQUIVO_IDENTIDADE } from "../src/extensao/protocolo-controle.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const pastaTeste = join(root, ".abaqui");
await mkdir(pastaTeste, { recursive: true });
const pasta = await mkdtemp(join(pastaTeste, "e2e-controle-"));
const extensao = join(pasta, "extensao");
await cp(join(root, "src", "extensao"), extensao, {
  recursive: true,
  filter: origem => !origem.endsWith(ARQUIVO_IDENTIDADE)
});

const manifestoPath = join(extensao, "manifest.json");
const manifesto = JSON.parse(await readFile(manifestoPath, "utf8"));
const origem = origemExtensao(manifesto);
const endereco = ENDERECO_CONTROLE + "-e2e-" + pasta.split("-").at(-1);
const identidade = pathToFileURL(join(extensao, ARQUIVO_IDENTIDADE));
const controle = criarControle({ endereco, identidade });
const servidor = criarServidor({ origem, controlador: controle });
const cliente = { endereco, identidade };
const executar = (operacao, opcoes = {}) => rodarControle({ operacao, navegador: "edge", ...opcoes }, cliente);

function posicaoNaJanela({ x, y }, { width, height }) {
  return x >= 0 && y >= 0 && x < width && y < height;
}

process.env.PLAYWRIGHT_BROWSERS_PATH = join(pastaTeste, "navegadores");
const require = createRequire(pathToFileURL(resolve(pastaTeste, "ferramentas", "package.json")));
const { chromium } = require("playwright");
const contextos = new Map();
const comTodos = process.argv.includes("--todos");

async function iniciarNavegador(nome, caminhoRelativo) {
  const programas = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA];
  const executablePath = programas.filter(Boolean).map(base => join(base, caminhoRelativo)).find(existsSync);
  assert(executablePath, "O teste precisa de " + nome + " instalado.");
  const navegador = await chromium.launchPersistentContext(join(pasta, "perfil-" + nome), {
    executablePath,
    ignoreDefaultArgs: ["--disable-extensions"], headless: true,
    args: [
      "--enable-unsafe-extension-debugging", "--disable-background-networking",
      "--proxy-server=http://127.0.0.1:1", "--proxy-bypass-list=127.0.0.1"
    ]
  });
  contextos.set(nome, navegador);
  const cd = await navegador.browser().newBrowserCDPSession();
  const versao = await cd.send("Browser.getVersion");
  const carregada = await cd.send("Extensions.loadUnpacked", { path: extensao });
  assert.equal(carregada.id, new URL(origem).hostname);
  return { navegador, versao };
}

try {
  await escutarLocal(servidor, 0);
  await controle.escutar();
  const porta = servidor.address().port;
  const destino = "http://127.0.0.1:" + porta;
  manifesto.content_security_policy.extension_pages = manifesto.content_security_policy.extension_pages.replaceAll(":17661", ":" + porta);
  await writeFile(manifestoPath, JSON.stringify(manifesto));
  const limitesPath = join(extensao, "limites.js");
  const limites = (await readFile(limitesPath, "utf8")).replace("PORTA_PONTE = 17661", "PORTA_PONTE = " + porta);
  await writeFile(limitesPath, limites);

  const { navegador, versao } = await iniciarNavegador("edge", "Microsoft/Edge/Application/msedge.exe");
  assert.match(versao.product, /^Edg\//);
  if (comTodos) {
    await iniciarNavegador("chrome", "Google/Chrome/Application/chrome.exe");
    await iniciarNavegador("brave", "BraveSoftware/Brave-Browser/Application/brave.exe");
  }

  const [principal] = navegador.pages();
  for (const contexto of contextos.values()) await contexto.pages()[0].goto(destino + "/demo");
  await navegador.newPage();
  const prazo = Date.now() + 12000;
  let estado;
  do {
    estado = await rodarControle({ operacao: "estado" }, cliente);
    if (estado.conectados.length < contextos.size) await esperar(100);
  } while (estado.conectados.length < contextos.size && Date.now() < prazo);
  assert.deepEqual(estado.conectados.sort(), Array.from(contextos.keys()).sort());

  const foco = await executar("focar", { url: destino + "/demo" });
  assert.equal(foco.ativa, true);
  const abas = await executar("abas");
  assert.equal(abas.abas.find(item => item.aba === foco.aba).ativa, true);
  assert.equal(abas.abas.find(item => item.aba === foco.aba).controlada, true);
  const visual = principal.locator("#abaqui-controle-visual");
  const indicador = visual.locator("#indicador");
  const ponteiro = visual.locator("#ponteiro");
  const seta = ponteiro.locator(".seta");
  const posicaoPonteiro = () => ponteiro.evaluate(cursor => {
    const { x, y } = cursor.getBoundingClientRect();
    return { x, y };
  });
  await indicador.waitFor({ state: "visible" });
  await seta.waitFor({ state: "visible" });
  assert.equal(await ponteiro.getAttribute("data-alvo"), null);
  const repouso = await posicaoPonteiro();
  assert(posicaoNaJanela(repouso, principal.viewportSize()));
  await esperar(850);
  assert.equal(await seta.isVisible(), true);
  assert.deepEqual(await posicaoPonteiro(), repouso);
  assert(!Object.hasOwn(abas.abas[0], "url"));
  const leitura = await executar("ler", { aba: foco.aba });
  assert(!Object.hasOwn(leitura, "texto"));
  const seletor = leitura.controles.find(controle => controle.tipo === "selecionar");
  const novembro = seletor.opcoes.find(opcao => opcao.rotulo === "Novembro");
  await executar("selecionar", { aba: foco.aba, leitura: leitura.leitura, controle: seletor.id, opcao: novembro.id });
  assert.match(await principal.locator("#total").innerText(), /Novembro · Total de R\$ 2\.360,00/);
  const leituraNova = await executar("ler", { aba: foco.aba, conteudo: true });
  assert.match(leituraNova.texto, /2\.360,00/);

  await principal.evaluate(() => {
    const area = document.createElement("section");
    area.innerHTML = '<label for="mensagem-teste">Mensagem de teste</label><textarea id="mensagem-teste"></textarea><button type="button" id="teste-controle">Aplicar mensagem</button><output id="teste-resultado"></output>';
    document.querySelector("main").append(area);
    area.style.minHeight = "130vh";
    const campo = area.querySelector("textarea");
    const botao = area.querySelector("button");
    botao.style.display = "block";
    botao.style.margin = "180px 0 0 min(300px, 35vw)";
    botao.onclick = () => {
      const resposta = area.querySelector("output");
      const cursor = document.getElementById("abaqui-controle-visual")?.shadowRoot?.getElementById("ponteiro");
      const alvo = botao.getBoundingClientRect();
      const ponta = cursor?.getBoundingClientRect();
      const distancia = ponta ? Math.hypot(ponta.x - (alvo.left + alvo.right) / 2,
        ponta.y - (alvo.top + alvo.bottom) / 2) : Infinity;
      resposta.dataset.ponteiroNoAlvo = String(Boolean(cursor && !cursor.hidden && distancia < 2));
      resposta.textContent = campo.value;
    };
  });
  const editar = await executar("ler", { aba: foco.aba });
  const campo = editar.controles.find(controle => controle.tipo === "preencher");
  await executar("preencher", { aba: foco.aba, leitura: editar.leitura, controle: campo.id, texto: "Abaqui local" });
  const acionar = await executar("ler", { aba: foco.aba });
  const botao = acionar.controles.find(controle => controle.rotulo === "Aplicar mensagem");
  const antesClique = await posicaoPonteiro();
  await Promise.all([
    executar("clicar", { aba: foco.aba, leitura: acionar.leitura, controle: botao.id }),
    principal.waitForFunction(({ x, y }) => {
      const ponteiro = document.getElementById("abaqui-controle-visual")?.shadowRoot?.getElementById("ponteiro");
      const animacao = ponteiro?.getAnimations().find(animacao => animacao.playState === "running");
      const progresso = animacao?.effect.getComputedTiming().progress;
      if (!(progresso > 0.15 && progresso < 0.75) || ponteiro.hidden) return false;
      const ponta = ponteiro.getBoundingClientRect();
      const alvo = document.getElementById("teste-controle").getBoundingClientRect();
      return Math.hypot(ponta.x - x, ponta.y - y) > 5 &&
        Math.hypot(ponta.x - (alvo.left + alvo.right) / 2, ponta.y - (alvo.top + alvo.bottom) / 2) > 5 &&
        !document.getElementById("teste-resultado").textContent;
    }, antesClique, { timeout: 4000 })
  ]);
  assert.equal(await principal.locator("#teste-resultado").innerText(), "Abaqui local");
  assert.equal(await principal.locator("#teste-resultado").getAttribute("data-ponteiro-no-alvo"), "true");
  const depoisClique = await posicaoPonteiro();
  await esperar(850);
  assert.equal(await seta.isVisible(), true);
  assert.equal(await ponteiro.getAttribute("data-alvo"), null);
  assert.deepEqual(await posicaoPonteiro(), depoisClique);
  await executar("rolar", { aba: foco.aba, pixels: 450 });
  await principal.waitForFunction(() => window.scrollY > 0);
  assert.deepEqual(await posicaoPonteiro(), depoisClique);

  const enderecoMateria = destino + "/demo?teste=materia";
  const centroLink = await principal.evaluate(url => {
    const link = document.createElement("a");
    link.textContent = "Abrir matéria de teste";
    link.href = url;
    link.style.cssText = "position:fixed;left:48px;top:112px;width:156px;height:30px";
    document.querySelector("main").append(link);
    const caixa = link.getBoundingClientRect();
    return { x: caixa.left + caixa.width / 2, y: caixa.top + caixa.height / 2 };
  }, enderecoMateria);
  const leituraLink = await executar("ler", { aba: foco.aba });
  const link = leituraLink.controles.find(controle => controle.rotulo === "Abrir matéria de teste");
  await Promise.all([
    principal.waitForURL(enderecoMateria),
    executar("clicar", { aba: foco.aba, leitura: leituraLink.leitura, controle: link.id })
  ]);
  await seta.waitFor({ state: "visible" });
  await principal.waitForFunction(({ x, y }) => {
    const cursor = document.getElementById("abaqui-controle-visual")?.shadowRoot?.getElementById("ponteiro");
    const ponta = cursor?.getBoundingClientRect();
    return ponta && !cursor.hidden && Math.hypot(ponta.x - x, ponta.y - y) < 2;
  }, centroLink, { timeout: 4000 });
  await principal.setViewportSize({ width: 390, height: 844 });
  assert.equal(await seta.isVisible(), true);
  assert(posicaoNaJanela(await posicaoPonteiro(), principal.viewportSize()));
  assert(await principal.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const aberta = await executar("abrir", { url: destino + "/demo?teste=nova" });
  assert.notEqual(aberta.aba, foco.aba);
  assert(aberta.grupo >= 0);
  assert.equal(aberta.abertaPeloAbaqui, true);
  await indicador.waitFor({ state: "hidden" });
  await seta.waitFor({ state: "hidden" });
  const segunda = await executar("abrir", { url: destino + "/demo?teste=outra" });
  assert.equal(segunda.grupo, aberta.grupo);
  assert.equal(segunda.controlada, true);

  const painel = await navegador.newPage();
  await painel.goto(origem + "/painel.html");
  const grupoNativo = await painel.evaluate(grupo => chrome.tabGroups.get(grupo), segunda.grupo);
  assert.equal(grupoNativo.title, "Abaqui");
  const original = (await executar("abas")).abas.find(aba => aba.aba === foco.aba);
  assert.equal(original.grupo, -1);
  assert.equal(original.abertaPeloAbaqui, false);
  await painel.close();

  assert.deepEqual(await executar("liberar", { aba: aberta.aba }), { aba: aberta.aba, fechada: true });
  assert.deepEqual(await executar("liberar"), { aba: segunda.aba, fechada: true });
  await executar("focar", { aba: foco.aba });
  await indicador.waitFor({ state: "visible" });
  await seta.waitFor({ state: "visible" });
  assert.deepEqual(await executar("liberar", { aba: foco.aba }), { aba: foco.aba, fechada: false });
  assert.equal(principal.isClosed(), false);
  await indicador.waitFor({ state: "hidden" });
  await seta.waitFor({ state: "hidden" });

  console.log(versao.product + " · ponteiro visível em repouso, percurso antes do clique, restauração após navegação e liberação seletiva verificados.");

  if (comTodos) {
    await assert.rejects(rodarControle({ operacao: "abas" }, cliente), /--navegador/);
    const meses = ["Outubro", "Novembro", "Dezembro"];
    await Promise.all(Array.from(contextos, async ([nome, contexto], indice) => {
      const [pagina] = contexto.pages();
      const url = destino + "/demo";
      const resposta = await pagina.goto(url);
      assert.equal(resposta.status(), 200, "O relatório de teste deve abrir em " + nome + ".");
      const marcador = "Relatório neste perfil de " + nome;
      await pagina.locator("main").evaluate((area, rotulo) => {
        const texto = document.createElement("p");
        texto.textContent = rotulo;
        area.prepend(texto);
      }, marcador);
      const leitura = await executar("ler", { navegador: nome, url, conteudo: true });
      assert(leitura.texto.includes(marcador));
      const mes = meses[indice];
      const seletor = leitura.controles.find(controle => controle.tipo === "selecionar");
      const opcao = seletor.opcoes.find(controle => controle.rotulo === mes);
      await executar("selecionar", {
        navegador: nome, aba: leitura.aba, leitura: leitura.leitura, controle: seletor.id, opcao: opcao.id
      });
      assert.equal(await pagina.locator("#mes").inputValue(), mes);
      assert((await pagina.locator("#total").innerText()).startsWith(mes));
      const aberta = await executar("abrir", { navegador: nome, url });
      assert(aberta.grupo >= 0 && aberta.abertaPeloAbaqui);
      assert.deepEqual(await executar("liberar", { navegador: nome, aba: aberta.aba }), { aba: aberta.aba, fechada: true });
      assert.equal(pagina.isClosed(), false);
    }));
    console.log("Edge, Chrome e Brave · conexões e comandos simultâneos, seleção e grupos separados por navegador.");
  }
} finally {
  await Promise.all(Array.from(contextos.values(), contexto => contexto.close()));
  await controle.encerrar();
  servidor.closeAllConnections();
  servidor.close();
}
