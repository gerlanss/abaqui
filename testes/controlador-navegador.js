import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { criarControle } from "../src/agente/controle.js";
import { rodarControle } from "../src/agente/cli.js";
import { criarServidor, escutarLocal, origemExtensao } from "../src/agente/ponte.js";
import { ARQUIVO_IDENTIDADE } from "../src/extensao/protocolo-controle.js";
import { testarEstabilidade } from "./estabilidade.js";
import { testarFormularios } from "./formularios.js";
import { testarMultichat } from "./multichat.js";

// A sessão do assistente que roda a suíte não deve interferir nos testes do modo legado.
for (const nome of ["ABAQUI_CONVERSA", "CODEX_THREAD_ID", "CODEX_SESSION_ID"]) delete process.env[nome];

const root = fileURLToPath(new URL("../", import.meta.url));
const pastaTeste = join(root, ".abaqui");
await mkdir(pastaTeste, { recursive: true });
const pasta = await mkdtemp(join(pastaTeste, "e2e-controle-"));
const extensao = join(pasta, "src", "extensao");
const agente = join(pasta, "src", "agente");
await cp(join(root, "src", "agente"), agente, { recursive: true });
await cp(join(root, "src", "extensao"), extensao, {
  recursive: true,
  filter: origem => !origem.endsWith(ARQUIVO_IDENTIDADE)
});

const manifestoPath = join(extensao, "manifest.json");
const manifesto = JSON.parse(await readFile(manifestoPath, "utf8"));
const origem = origemExtensao(manifesto);
// A cópia da CLI usa um canal próprio, derivado do caminho isolado deste teste.
const { ENDERECO_CONTROLE: endereco } = await import(pathToFileURL(join(agente, "controle.js")));
const identidade = pathToFileURL(join(extensao, ARQUIVO_IDENTIDADE));
const controle = criarControle({ endereco, identidade });
const servidor = criarServidor({ origem, controlador: controle });
const cliente = { endereco, identidade };
const executar = (operacao, opcoes = {}) => rodarControle({ operacao, navegador: "edge", ...opcoes }, cliente);
const executarCLI = (...argumentos) => executarComAmbiente(process.env, ...argumentos);
async function executarComAmbiente(env, ...argumentos) {
  const { stdout } = await promisify(execFile)(process.execPath, [join(agente, "cli.js"), ...argumentos], { env });
  return JSON.parse(stdout);
}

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
  // No Chrome e no Brave, uma extensão local fica desativada ao recarregar
  // se o perfil temporário não estiver no modo de desenvolvedor.
  if (nome === "chrome" || nome === "brave") {
    const guia = await navegador.newPage();
    await guia.goto("chrome://extensions/");
    const modo = guia.locator("#devMode");
    await modo.waitFor({ state: "visible" });
    if (!await modo.evaluate(botao => botao.checked)) await modo.click();
    await guia.locator("#devMode[checked]").waitFor({ state: "visible" });
    await guia.close();
  }
  const cd = await navegador.browser().newBrowserCDPSession();
  const versao = await cd.send("Browser.getVersion");
  const carregada = await cd.send("Extensions.loadUnpacked", { path: extensao });
  assert.equal(carregada.id, new URL(origem).hostname);
  return { navegador, versao };
}

async function testarRecarga(nome, contexto, url) {
  const chamar = (operacao, opcoes) => executar(operacao, { ...opcoes, navegador: nome });
  const abrir = conversa => Promise.all([
    contexto.waitForEvent("page"),
    chamar("abrir", { url, tarefa: "Teste de recarga", ler: true, conversa })
  ]);
  const [temporaria, criada] = await abrir();
  const [devolvida, outra] = await abrir();
  assert(criada.leitura && criada.abertaPeloAbaqui && criada.grupo >= 0);
  assert.equal(outra.grupo, criada.grupo);
  await assert.rejects(chamar("fechar", { aba: criada.aba, conversa: "Conversa A" }), /outra conversa/i);
  assert.deepEqual(await chamar("devolver", { aba: outra.aba }), { aba: outra.aba, fechada: false });
  const protegidas = [];
  for (const conversa of ["Conversa A", "Conversa B"]) {
    const [pagina, { aba, leitura }] = await abrir(conversa);
    assert(leitura);
    const inicio = await pagina.evaluate(() => performance.timeOrigin);
    protegidas.push({ conversa, aba, pagina, inicio });
  }

  // Mesmo endereço e mesmo grupo não bastam para uma aba pertencer ao Abaqui.
  const pessoal = await contexto.newPage();
  await pessoal.goto(url);
  const daExtensao = worker => worker.url().startsWith(origem + "/");
  const antigo = contexto.serviceWorkers().find(daExtensao);
  const idPessoal = await antigo.evaluate(async grupo => {
    const [aba] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    await chrome.tabs.group({ tabIds: aba.id, groupId: grupo });
    return aba.id;
  }, criada.grupo);
  assert(![criada.aba, outra.aba].includes(idPessoal));
  await antigo.evaluate(async ({ idPessoal, criada, outra }) => {
    const { abaquiAbasAuxiliares } = await chrome.storage.local.get("abaquiAbasAuxiliares");
    const cache = new Map(abaquiAbasAuxiliares);
    const auxiliar = cache.get(criada.aba);
    if (cache.has(outra.aba) || !auxiliar?.documento ||
        Object.keys(auxiliar).sort().join() !== "documento,grupo,janela") {
      throw new Error("Registro de recuperação de abas inesperado.");
    }
    // Simule um ID de aba reutilizado com a mesma janela, o mesmo grupo e outra página.
    cache.set(idPessoal, auxiliar);
    await chrome.storage.local.set({ abaquiAbasAuxiliares: Array.from(cache) });
  }, { idPessoal, criada, outra });

  // O Playwright pode reutilizar a referência ao worker. Confira a recarga
  // pelo fim da sessão da extensão, além de verificar a reconexão à ponte.
  await antigo.evaluate(async () => {
    await chrome.storage.session.set({ antesDaRecarga: true });
    setTimeout(() => chrome.runtime.reload(), 50);
  });
  const limite = Date.now() + 12000;
  while (true) {
    const worker = contexto.serviceWorkers().find(daExtensao);
    const novaSessao = worker && await worker.evaluate(async () =>
      (await chrome.storage.session.get("antesDaRecarga")).antesDaRecarga === undefined
    ).catch(() => false);
    if (novaSessao && (await chamar("estado")).conectados.includes(nome)) break;
    assert(Date.now() < limite, "A extensão não reconectou após a recarga em " + nome);
    await esperar(100);
  }

  const { abas } = await chamar("abas");
  const situacao = id => abas.find(item => item.aba === id);
  assert.equal(situacao(criada.aba).abertaPeloAbaqui, true, "A aba temporária perdeu o vínculo em " + nome);
  assert.equal(situacao(criada.aba).controlada, false);
  const recuperadas = await contexto.serviceWorkers().find(daExtensao).evaluate(async () =>
    (await chrome.storage.local.get("abaquiAbasAuxiliares")).abaquiAbasAuxiliares.map(([id]) => id));
  assert(recuperadas.includes(criada.aba) && !recuperadas.includes(idPessoal));
  await assert.rejects(chamar("ler", { conversa: "Nova conversa" }), /--aba/);
  await assert.rejects(chamar("fechar", { aba: criada.aba, conversa: "Conversa A" }), /outra conversa/i);
  for (const { aba, conversa, pagina, inicio } of protegidas) {
    assert.equal(await pagina.evaluate(() => performance.timeOrigin), inicio);
    assert(recuperadas.includes(aba) && situacao(aba).ocupada);
    const minha = (await chamar("abas", { conversa })).abas.find(item => item.aba === aba);
    assert(minha.abertaPeloAbaqui && !minha.ocupada && !minha.controlada);
    const alheia = protegidas.find(item => item.conversa !== conversa).conversa;
    for (const operacao of ["ler", "devolver", "fechar", "liberar"]) {
      await assert.rejects(chamar(operacao, { conversa: alheia, aba }), /outra conversa/i);
    }
    await assert.rejects(chamar("ler", { aba }), /outra conversa/i);
    assert.equal((await chamar("ler", { conversa })).aba, aba);
    const [, adicional] = await abrir(conversa);
    assert.equal(adicional.grupo, minha.grupo);
    assert((await chamar("liberar", { aba: adicional.aba, conversa })).fechada);
    assert(!pagina.isClosed());
  }
  for (const { aba, conversa } of protegidas) {
    assert.deepEqual(await chamar("liberar", { aba, conversa }), { aba, fechada: true });
  }
  for (const aba of [outra.aba, idPessoal]) {
    assert.equal(situacao(aba).abertaPeloAbaqui, false);
    assert.deepEqual(await chamar("liberar", { aba }), { aba, fechada: false });
  }
  assert.deepEqual(await chamar("liberar", { aba: criada.aba }), { aba: criada.aba, fechada: true });
  if (!temporaria.isClosed()) await temporaria.waitForEvent("close", { timeout: 3000 });
  assert(!devolvida.isClosed() && !pessoal.isClosed());
  assert((await chamar("abas")).abas.some(item => item.aba === idPessoal && item.ativa));
  await assert.rejects(chamar("fechar", { aba: outra.aba }), /--leitura/);
  await assert.rejects(chamar("fechar", { aba: idPessoal }), /--leitura/);
  const antiga = await chamar("ler", { aba: outra.aba });
  await assert.rejects(chamar("fechar", { aba: idPessoal, leitura: antiga.leitura }), /mesma aba/);
  await devolvida.reload();
  await assert.rejects(chamar("fechar", { aba: outra.aba, leitura: antiga.leitura }), /documento mudou|sem navegação/i);
  assert(!devolvida.isClosed());
  const atual = await chamar("ler", { aba: outra.aba });
  await devolvida.evaluate(() => history.pushState(null, "", "#outra"));
  await assert.rejects(chamar("fechar", { aba: outra.aba, leitura: atual.leitura }), /aba mudou|sem navegação/i);
  await devolvida.evaluate(() => history.replaceState(null, "", location.pathname));
  await assert.rejects(chamar("fechar", { aba: outra.aba, leitura: atual.leitura }), /sem navegação/i);
  const confirmada = await chamar("ler", { aba: outra.aba });
  assert.deepEqual(await chamar("fechar", { aba: outra.aba, leitura: confirmada.leitura }), { aba: outra.aba, fechada: true });
  if (!devolvida.isClosed()) await devolvida.waitForEvent("close", { timeout: 3000 });
  assert((await chamar("abas")).abas.some(item => item.aba === idPessoal && item.ativa));
  const [extra, auxiliar] = await abrir();
  await pessoal.bringToFront();
  assert.deepEqual(await chamar("fechar", { aba: auxiliar.aba }), { aba: auxiliar.aba, fechada: true });
  if (!extra.isClosed()) await extra.waitForEvent("close", { timeout: 3000 });
  assert((await chamar("abas")).abas.some(item => item.aba === idPessoal && item.ativa));
  console.log(nome + " · recarga preservou as abas pessoal e devolvida e permitiu fechar a temporária em segundo plano.");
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

  await principal.evaluate(() => {
    const externo = document.createElement("section");
    externo.id = "painel-externo-teste";
    externo.setAttribute("aria-label", "Editor de teste");
    externo.style.cssText = "position:fixed;top:100px;right:20px;width:250px;height:190px;overflow:auto";
    externo.innerHTML = '<h2 id="titulo-interno">Opções do editor</h2><div id="painel-interno-teste" aria-labelledby="titulo-interno" style="height:80px;overflow-y:auto"><div style="height:400px"></div></div><div style="height:320px"></div>';
    document.body.append(externo);
  });
  const paineis = await executar("paineis", { aba: foco.aba });
  const interno = paineis.paineis.find(painel => painel.rotulo === "Opções do editor");
  const externo = paineis.paineis.find(painel => painel.rotulo === "Editor de teste");
  assert(interno?.area && externo?.area && interno.id !== externo.id);
  assert.equal(interno.alturaVisivel, 80);
  assert.equal(interno.alturaTotal, 400);
  const alvoRolagem = { aba: foco.aba, paineis: paineis.lista, painel: interno.id };
  const janelaAntes = await principal.evaluate(() => window.scrollY);
  assert.deepEqual(await executar("rolar", { ...alvoRolagem, pixels: 150 }), {
    aba: foco.aba, executada: true, painel: interno.id, topo: 150, deslocamento: 150
  });
  assert.equal((await executar("rolar", { ...alvoRolagem, pixels: -50 })).topo, 100);
  assert.equal(await principal.locator("#painel-interno-teste").evaluate(painel => painel.scrollTop), 100);
  assert.equal(await principal.locator("#painel-externo-teste").evaluate(painel => painel.scrollTop), 0);
  assert.equal(await principal.evaluate(() => window.scrollY), janelaAntes);
  const novaLista = await executar("paineis", { aba: foco.aba });
  await assert.rejects(executar("rolar", alvoRolagem), /Liste os painéis/);

  const worker = navegador.serviceWorkers().find(item => item.url().startsWith(origem));
  assert(worker);
  await worker.evaluate(() => {
    const enviar = WebSocket.prototype.send;
    WebSocket.prototype.send = function (texto) {
      const mensagem = JSON.parse(texto);
      if (mensagem.tipo === "resultado" && mensagem.resultado?.deslocamento === 70) {
        WebSocket.prototype.send = enviar;
        this.close();
      } else {
        enviar.call(this, texto);
      }
    };
  });
  let pendencia;
  await assert.rejects(executar("rolar", {
    ...alvoRolagem, paineis: novaLista.lista, pixels: 70, ler: true, capturar: true
  }), erro => {
    pendencia = erro.pendencia;
    assert.equal(pendencia?.operacao, "rolar");
    assert.equal(pendencia.navegador, "edge");
    assert.equal(pendencia.aba, foco.aba);
    assert.match(erro.message, /consultar --id/);
    return true;
  });
  let confirmacao;
  const prazoReconexao = Date.now() + 12000;
  do {
    confirmacao = await rodarControle({ operacao: "consultar", id: pendencia.id }, cliente);
    if (confirmacao.estado === "indeterminada") await esperar(100);
  } while (confirmacao.estado === "indeterminada" && Date.now() < prazoReconexao);
  assert.equal(confirmacao.estado, "concluida");
  assert.equal(confirmacao.resultado.deslocamento, 70);
  const consulta = await executarCLI("consultar", "--id", pendencia.id);
  assert.equal(consulta.resultado.leitura, confirmacao.resultado.leitura);
  const recuperado = consulta.resultado.quadro;
  assert(!("imagem" in recuperado));
  assert.equal((await readFile(recuperado.arquivo)).toString("base64"), confirmacao.resultado.quadro.imagem);
  assert.deepEqual(await executarCLI("consultar", "--id", pendencia.id), consulta);
  const parcial = await executarCLI("rolar", "--aba", String(foco.aba), "--navegador", "edge",
    "--paineis", novaLista.lista, "--painel", String(interno.id), "--pixels", "0",
    "--ler", "--formulario", "--capturar", "--arquivo", recuperado.arquivo);
  assert.equal(parcial.executada, true);
  assert(parcial.leitura);
  assert.match(parcial.erroCaptura, /Falha ao salvar/);
  assert.equal((await readFile(recuperado.arquivo)).toString("base64"), confirmacao.resultado.quadro.imagem);
  assert.equal(await principal.locator("#painel-interno-teste").evaluate(painel => painel.scrollTop), 170);
  const alvoAtual = { ...alvoRolagem, paineis: novaLista.lista, pixels: 1000 };
  assert.equal((await executar("rolar", alvoAtual)).topo, 320);
  assert.equal((await executar("rolar", alvoAtual)).deslocamento, 0);
  await principal.locator("#painel-externo-teste").evaluate(painel => painel.remove());
  await assert.rejects(executar("rolar", alvoAtual), /painel mudou|aba mudou/i);
  assert.equal(await principal.evaluate(() => window.scrollY), janelaAntes);

  await principal.evaluate(() => {
    const area = document.createElement("section");
    area.id = "controles-aria-teste";
    area.innerHTML = `
      <span id="nome-acao" hidden>Aplicar edição</span>
      <div role="tab" tabindex="0" aria-selected="false">Detalhes da edição</div>
      <div role="button" tabindex="0" aria-labelledby="nome-acao" aria-label="Rótulo alternativo">✓</div>
      <div aria-disabled="true"><div role="button" tabindex="0">Ação desativada</div></div>
      <div contenteditable="true" role="textbox" aria-placeholder="Mensagem para editar"><p>Rascunho de teste</p></div>
      <div contenteditable="plaintext-only" aria-label="Editor sem formatação" style="min-height: 20px"></div>
      <div contenteditable="false" aria-label="Edição desativada">Indisponível</div>
      <div contenteditable="true" aria-readonly="true" aria-label="Somente leitura">Imutável</div>`;
    const guia = area.querySelector('[role="tab"]');
    const acao = area.querySelector('[aria-labelledby]');
    const editor = area.querySelector('[role="textbox"]');
    guia.addEventListener("click", () => guia.setAttribute("aria-selected", "true"));
    acao.addEventListener("click", () => { acao.dataset.aplicada = "true"; });
    editor.addEventListener("input", evento => { editor.dataset.entrada = evento.inputType; });
    document.querySelector("main").append(area);
  });
  const areaAria = principal.locator("#controles-aria-teste");
  const editorAria = areaAria.locator('[role="textbox"]');
  const leituraAria = await executar("ler", { aba: foco.aba, conteudo: true });
  assert(!leituraAria.texto.includes("Rascunho de teste"));
  for (const rotulo of ["Rótulo alternativo", "Ação desativada", "Edição desativada", "Somente leitura"]) {
    assert(!leituraAria.controles.some(controle => controle.rotulo === rotulo));
  }
  for (const [rotulo, operacao, texto] of [
    ["Detalhes da edição", "clicar"],
    ["Aplicar edição", "clicar"],
    ["Mensagem para editar", "preencher", "<b>Nova mensagem</b>"],
    ["Editor sem formatação", "preencher", "Texto simples\nSegunda linha"]
  ]) {
    const leitura = await executar("ler", { aba: foco.aba });
    const alvo = leitura.controles.find(controle => controle.rotulo === rotulo);
    assert.equal(alvo?.tipo, operacao);
    await executar(operacao, { aba: foco.aba, leitura: leitura.leitura, controle: alvo.id, texto });
  }
  assert.equal(await areaAria.locator('[role="tab"]').getAttribute("aria-selected"), "true");
  assert.equal(await areaAria.locator('[aria-labelledby]').getAttribute("data-aplicada"), "true");
  assert.equal(await editorAria.innerText(), "<b>Nova mensagem</b>");
  assert.equal(await editorAria.locator("b").count(), 0);
  assert.equal(await editorAria.getAttribute("data-entrada"), "insertText");
  assert.equal(await areaAria.locator('[contenteditable="plaintext-only"]').innerText(), "Texto simples\nSegunda linha");
  await areaAria.evaluate(area => area.remove());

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
  const aberta = await executar("abrir", { url: destino + "/demo" });
  assert.notEqual(aberta.aba, foco.aba);
  assert(aberta.grupo >= 0);
  assert.equal(aberta.abertaPeloAbaqui, true);
  await indicador.waitFor({ state: "hidden" });
  await seta.waitFor({ state: "hidden" });
  const segunda = await executar("abrir", { url: destino + "/demo?teste=outra" });
  assert.equal(segunda.grupo, aberta.grupo);
  assert.equal(segunda.controlada, true);

  const painel = await navegador.newPage();
  await painel.setViewportSize({ width: 390, height: 840 });
  await painel.goto(origem + "/painel.html");
  await painel.locator("#estado-conexao").filter({ hasText: "Conexão local" }).waitFor({ timeout: 8000 });
  const itemPainel = aba => painel.locator('[data-aba="' + aba + '"]');
  const botaoDevolver = aba => itemPainel(aba).getByRole("button", { name: "Devolver controle", exact: true });
  await botaoDevolver(segunda.aba).waitFor({ state: "visible" });
  assert(await painel.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await painel.waitForFunction(async grupo => (await chrome.tabGroups.get(grupo)).title === "Relatório de pedidos",
    segunda.grupo, { polling: 100, timeout: 4000 });
  const original = (await executar("abas")).abas.find(aba => aba.aba === foco.aba);
  assert.equal(original.grupo, -1);
  assert.equal(original.abertaPeloAbaqui, false);
  assert.deepEqual(await executar("devolver", { aba: aberta.aba }), { aba: aberta.aba, fechada: false });
  const preservada = (await executar("abas")).abas.find(aba => aba.aba === aberta.aba);
  assert(preservada && !preservada.abertaPeloAbaqui && !preservada.controlada);
  const paginaPreservada = navegador.pages().find(pagina => pagina.url() === destino + "/demo");
  assert(paginaPreservada);
  await paginaPreservada.close();
  assert.deepEqual(await executar("liberar"), { aba: segunda.aba, fechada: true });

  await executar("abrir", { aba: foco.aba, url: destino + "/demo" });
  await principal.waitForURL(destino + "/demo");
  const leituraPendente = await executar("ler", { aba: foco.aba, url: destino + "/demo" });
  const seletorPendente = leituraPendente.controles.find(controle => controle.tipo === "selecionar");
  assert(seletorPendente);
  await seta.waitFor({ state: "visible" });
  await itemPainel(foco.aba).locator(".titulo-aba").filter({ hasText: "Relatório de pedidos" }).waitFor();
  const devolver = botaoDevolver(foco.aba);
  await devolver.click();
  await devolver.waitFor({ state: "hidden" });
  await indicador.waitFor({ state: "hidden" });
  await seta.waitFor({ state: "hidden" });
  assert.equal(principal.isClosed(), false);

  await assert.rejects(executar("selecionar", {
    aba: foco.aba, leitura: leituraPendente.leitura, controle: seletorPendente.id, opcao: 1
  }), /Observe a aba novamente/);
  assert.equal(await seta.isVisible(), false);

  await principal.evaluate(() => {
    for (const _ of [1, 2]) {
      const host = document.createElement("div");
      host.id = "abaqui-controle-visual";
      const raiz = host.attachShadow({ mode: "open" });
      for (const id of ["indicador", "ponteiro"]) {
        const elemento = document.createElement("div");
        elemento.id = id;
        raiz.append(elemento);
      }
      document.documentElement.append(host);
    }
  });
  assert.equal(await visual.count(), 2);
  assert.deepEqual(await executar("devolver", { aba: foco.aba }), { aba: foco.aba, fechada: false });
  assert.equal(await visual.count(), 0);
  await painel.close();

  console.log(versao.product + " · ponteiro, painel, aba devolvida e limpeza de indicadores antigos verificados.");

  await executar("focar", { aba: foco.aba });
  await principal.evaluate(() => {
    const iframe = document.createElement("iframe");
    iframe.id = "grafico-teste";
    iframe.style.cssText = "position:fixed;left:40px;top:92px;border:0;width:240px;height:120px";
    iframe.srcdoc = '<body style="margin:0"><canvas width="240" height="120"></canvas></body>';
    document.body.append(iframe);
  });
  const tela = principal.frameLocator("#grafico-teste").locator("canvas");
  await tela.evaluate(async canvas => {
    const desenho = canvas.getContext("2d");
    desenho.fillStyle = "#fc5520";
    desenho.fillRect(0, 0, canvas.width, canvas.height);
    canvas.addEventListener("click", evento => {
      canvas.dataset.cliques = String(Number(canvas.dataset.cliques ?? 0) + 1);
      canvas.dataset.confiavel = String(evento.isTrusted);
    });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });

  async function pontoDaImagem(quadro, alvo = principal.locator("#grafico-teste")) {
    return alvo.evaluate((elemento, tamanho) => {
      const caixa = elemento.getBoundingClientRect();
      return {
        x: Math.floor((caixa.left + caixa.width / 2) * tamanho.largura / innerWidth),
        y: Math.floor((caixa.top + caixa.height / 2) * tamanho.altura / innerHeight)
      };
    }, { largura: quadro.largura, altura: quadro.altura });
  }

  async function corNaImagem(quadro) {
    return principal.evaluate(async ({ dados, x, y }) => {
      const bytes = Uint8Array.from(atob(dados), caractere => caractere.charCodeAt(0));
      const imagem = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
      const desenho = new OffscreenCanvas(1, 1).getContext("2d");
      desenho.drawImage(imagem, x, y, 1, 1, 0, 0, 1, 1);
      imagem.close();
      return Array.from(desenho.getImageData(0, 0, 1, 1).data);
    }, { dados: quadro.imagem, ...await pontoDaImagem(quadro) });
  }

  const primeiro = await executar("capturar", { aba: foco.aba });
  assert.equal(primeiro.url, destino + "/demo");
  assert.equal(Date.parse(primeiro.validaAte) - Date.parse(primeiro.capturadaEm), 60000);
  assert.match(primeiro.imagem, /^\/9j\//);
  const [vermelho, , azul] = await corNaImagem(primeiro);
  assert(vermelho > 200 && azul < 80, "A captura deve incluir os pixels do canvas.");

  const frente = await navegador.newPage();
  const urlFrente = destino + "/demo?teste=primeiro-plano";
  await frente.goto(urlFrente);
  await frente.bringToFront();
  const { abas: [abaFrente] } = await executar("abas", { url: urlFrente });
  assert.equal(abaFrente.ativa, true);
  assert.equal((await executar("abas")).abas.find(aba => aba.aba === foco.aba).ativa, false);

  await tela.evaluate(canvas => {
    const desenho = canvas.getContext("2d");
    desenho.fillStyle = "#254de0";
    desenho.fillRect(0, 0, canvas.width, canvas.height);
  });
  const seguinte = await executar("capturar", { aba: foco.aba, captura: primeiro.captura });
  const [vermelhoNovo, , azulNovo] = await corNaImagem(seguinte);
  assert(vermelhoNovo < 90 && azulNovo > 170,
    "O novo quadro deve mostrar o gráfico atualizado (R=" + vermelhoNovo + ", B=" + azulNovo + ").");
  assert.notEqual(seguinte.captura, primeiro.captura);

  const cliqueAntigo = { aba: foco.aba, captura: seguinte.captura, ...await pontoDaImagem(seguinte) };
  await principal.setViewportSize({ width: 430, height: 810 });
  await assert.rejects(executar("clicar-ponto", cliqueAntigo), /área visível mudou/);

  await principal.evaluate(() => { document.body.style.minHeight = "220vh"; });
  const antesDaRolagem = await executar("capturar", { aba: foco.aba });
  const posicaoAnterior = await principal.evaluate(() => window.scrollY);
  await principal.evaluate(() => window.scrollBy({ top: 40, behavior: "instant" }));
  assert.equal(await principal.evaluate(() => window.scrollY), posicaoAnterior + 40);
  await assert.rejects(executar("clicar-ponto", {
    aba: foco.aba, captura: antesDaRolagem.captura, ...await pontoDaImagem(antesDaRolagem)
  }), /área visível mudou/);

  // A primeira leitura simula a posição antes de a rolagem estabilizar durante a captura.
  // A última oscilação de meio pixel ocorre somente entre o novo quadro e o clique.
  await worker.evaluate(() => {
    const injetar = chrome.scripting.executeScript;
    const desvios = [-40, 0, 0, 0.5, 0.5];
    chrome.scripting.executeScript = async function (injecao) {
      const resultados = await injetar.call(this, injecao);
      if (injecao.args?.[0]?.tipo === "vista") {
        resultados[0].result.y += desvios.shift();
        if (!desvios.length) chrome.scripting.executeScript = injetar;
      }
      return resultados;
    };
  });
  const atual = await executar("capturar", { aba: foco.aba });
  const clique = { aba: foco.aba, captura: atual.captura, ...await pontoDaImagem(atual) };
  assert.deepEqual(await executar("clicar-ponto", clique), { aba: foco.aba, executada: true });
  assert.equal(await tela.getAttribute("data-confiavel"), "true");
  await assert.rejects(executar("clicar-ponto", clique), /novamente/);
  assert.equal(await tela.getAttribute("data-cliques"), "1");
  const depois = await executar("abas");
  assert.equal(depois.abas.find(aba => aba.aba === abaFrente.aba).ativa, true);
  assert.equal(depois.abas.find(aba => aba.aba === foco.aba).ativa, false);

  const pendente = await executar("capturar", { aba: foco.aba });
  assert.deepEqual(await executar("devolver", { aba: foco.aba }), { aba: foco.aba, fechada: false });
  await assert.rejects(executar("capturar", { aba: foco.aba, captura: pendente.captura }), /sequência.*interrompida/);
  await seta.waitFor({ state: "hidden" });
  await frente.close();
  console.log(versao.product + " · captura em sequência e clique no canvas em segundo plano, com a aba ativa preservada.");

  const tituloGrupo = grupo => worker.evaluate(async id => (await chrome.tabGroups.get(id)).title, grupo);
  const revisao = "Revisão · Entrega Clara";
  const atendimento = "Atendimento do WhatsApp";
  const resumo = await executar("abrir", { url: destino + "/demo", tarefa: revisao });
  const detalhes = await executar("abrir", { url: destino + "/demo?teste=detalhes", tarefa: revisao });
  const mensagem = await executar("abrir", { url: destino + "/demo?teste=mensagem", tarefa: atendimento });
  assert.equal(detalhes.grupo, resumo.grupo);
  assert.notEqual(mensagem.grupo, resumo.grupo);
  assert.equal(await tituloGrupo(resumo.grupo), revisao);
  assert.equal(await tituloGrupo(mensagem.grupo), atendimento);

  const nomeRevisado = "Conferir relatório de pedidos";
  const revisado = await executar("focar", { aba: resumo.aba, tarefa: nomeRevisado });
  assert.equal(revisado.ativa, true);
  assert.equal(await tituloGrupo(resumo.grupo), nomeRevisado);
  const outraRevisao = await executar("abrir", { url: destino + "/demo?teste=conferencia", tarefa: nomeRevisado });
  assert.equal(outraRevisao.grupo, resumo.grupo);
  const movida = await executar("abrir", {
    aba: detalhes.aba, url: destino + "/demo?teste=mensagem-ampliada", tarefa: atendimento
  });
  assert.equal(movida.grupo, mensagem.grupo);
  const aposMover = (await executar("abas")).abas;
  assert.equal(aposMover.find(aba => aba.aba === resumo.aba).grupo, resumo.grupo);
  assert.equal(aposMover.find(aba => aba.aba === detalhes.aba).grupo, mensagem.grupo);
  assert.equal(await tituloGrupo(mensagem.grupo), atendimento);

  const grupoPessoal = await worker.evaluate(async aba => {
    const grupo = await chrome.tabs.group({ tabIds: aba });
    await chrome.tabGroups.update(grupo, { title: "Grupo pessoal" });
    return grupo;
  }, foco.aba);
  await executar("focar", { aba: foco.aba });
  assert.equal(await tituloGrupo(grupoPessoal), "Grupo pessoal");
  const nomePessoal = "Revisão em grupo pessoal";
  await executar("focar", { aba: foco.aba, tarefa: nomePessoal });
  const abaPessoal = (await executar("abas")).abas.find(aba => aba.aba === foco.aba);
  assert.equal(abaPessoal.grupo, grupoPessoal);
  assert.equal(abaPessoal.ativa, true);
  assert.equal(abaPessoal.abertaPeloAbaqui, false);
  assert.equal(await tituloGrupo(grupoPessoal), nomePessoal);
  const homonima = await executar("abrir", { url: destino + "/demo?teste=grupo-homonimo", tarefa: nomePessoal });
  assert.notEqual(homonima.grupo, grupoPessoal);
  assert.deepEqual(await executar("liberar", { aba: foco.aba }), { aba: foco.aba, fechada: false });
  assert.equal(await tituloGrupo(grupoPessoal), nomePessoal);
  await worker.evaluate(aba => chrome.tabs.ungroup(aba), foco.aba);
  await assert.rejects(executar("focar", { aba: foco.aba, tarefa: nomePessoal }), /grupo/i);
  const semGrupo = (await executar("abas")).abas.find(aba => aba.aba === foco.aba);
  assert.equal(semGrupo.grupo, -1);
  assert.equal(semGrupo.ativa, false);

  for (const { aba } of [resumo, detalhes, mensagem, outraRevisao, homonima]) {
    assert.deepEqual(await executar("liberar", { aba }), { aba, fechada: true });
  }
  console.log(versao.product + " · nomes por site e tarefa, transferência e preservação de grupos pessoais verificadas.");

  const paginada = await navegador.newPage();
  const urlPaginada = destino + "/demo?teste=leitura-paginada";
  await paginada.goto(urlPaginada);
  const textoLongo = "A".repeat(4499) + "💬" + "B".repeat(4700);
  await paginada.evaluate(texto => {
    const longo = document.createElement("p");
    longo.id = "trecho-longo";
    longo.textContent = texto;
    const final = document.createElement("p");
    final.id = "trecho-final";
    final.textContent = "Fim da leitura";
    const botoes = Array.from({ length: 40 }, (_, indice) => {
      const botao = document.createElement("button");
      botao.type = "button";
      botao.id = "pagina-botao-" + (indice + 1);
      botao.setAttribute("aria-label", "Botão da página " + (indice + 1));
      botao.onclick = () => { botao.dataset.clicado = "sim"; };
      return botao;
    });
    document.body.replaceChildren(longo, final, ...botoes);
  }, textoLongo);
  const { aba: abaPaginada } = await executar("focar", { url: urlPaginada });
  const paginaUm = await executar("ler", { aba: abaPaginada, conteudo: true });
  assert.deepEqual(paginaUm.cortes, { controles: true, texto: true });
  assert.equal(paginaUm.continuar, paginaUm.leitura);
  assert.equal(paginaUm.texto, "A".repeat(4499));
  assert.equal(paginaUm.controles.length, 36);
  const paginaDois = await executar("ler", { aba: abaPaginada, continuar: paginaUm.continuar });
  assert.deepEqual(paginaDois.cortes, { controles: false, texto: true });
  assert.deepEqual(paginaDois.controles.map(item => item.rotulo), [37, 38, 39, 40].map(i => "Botão da página " + i));
  assert(paginaDois.texto.startsWith("💬"));
  const paginaTres = await executar("ler", { aba: abaPaginada, continuar: paginaDois.continuar });
  assert.deepEqual(paginaTres.cortes, { controles: false, texto: false });
  assert.equal(paginaTres.continuar, undefined);
  assert.deepEqual(paginaTres.controles, []);
  assert.equal(paginaUm.texto + paginaDois.texto + paginaTres.texto, textoLongo + "\nFim da leitura");
  await assert.rejects(executar("ler", { aba: abaPaginada, continuar: paginaUm.continuar }), /Comece uma leitura nova/);

  const soControles = await executar("ler", { aba: abaPaginada });
  assert.deepEqual(soControles.cortes, { controles: true });
  const ultimosControles = await executar("ler", { aba: abaPaginada, continuar: soControles.continuar });
  assert.deepEqual(ultimosControles.cortes, { controles: false });
  assert.equal(ultimosControles.texto, undefined);
  const ultimoControle = ultimosControles.controles.at(-1);
  await assert.rejects(executar("clicar", {
    aba: abaPaginada, leitura: soControles.leitura, controle: ultimoControle.id
  }), /Observe a aba novamente/);
  await executar("clicar", { aba: abaPaginada, leitura: ultimosControles.leitura, controle: ultimoControle.id });
  assert.equal(await paginada.locator("#pagina-botao-40").getAttribute("data-clicado"), "sim");

  const antesDeMudar = await executar("ler", { aba: abaPaginada, conteudo: true });
  await paginada.locator("#trecho-longo").evaluate(trecho => { trecho.hidden = true; });
  await assert.rejects(executar("ler", { aba: abaPaginada, continuar: antesDeMudar.continuar }), /Comece uma leitura nova/);
  const antesDeRecarregar = await executar("ler", { aba: abaPaginada });
  await paginada.reload();
  await assert.rejects(executar("ler", { aba: abaPaginada, continuar: antesDeRecarregar.continuar }), /Comece uma leitura nova/);

  await paginada.evaluate(() => {
    const oculto = document.createElement("div");
    oculto.hidden = true;
    for (let i = 0; i < 10000; i++) oculto.appendChild(document.createTextNode("Oculto"));
    const exato = document.createElement("p");
    exato.textContent = "A".repeat(4500);
    const botoes = Array.from({ length: 36 }, (_, indice) => {
      const botao = document.createElement("button");
      botao.setAttribute("aria-label", "Controle " + (indice + 1));
      return botao;
    });
    document.body.replaceChildren(oculto, exato, ...botoes);
  });
  const aposNosOcultos = await executar("ler", { aba: abaPaginada, conteudo: true });
  assert.equal(aposNosOcultos.controles.length, 36);
  assert.equal(aposNosOcultos.texto, "");
  assert.deepEqual(aposNosOcultos.cortes, { controles: false, texto: true });
  const limiteExato = await executar("ler", { aba: abaPaginada, continuar: aposNosOcultos.continuar });
  assert.equal(limiteExato.texto, "A".repeat(4500));
  assert.deepEqual(limiteExato.cortes, { controles: false, texto: false });
  assert.equal(limiteExato.continuar, undefined);
  await executar("devolver", { aba: abaPaginada });
  await paginada.close();
  console.log(versao.product + " · leitura paginada, acionamento em página posterior e rejeição de referências antigas verificados.");

  await Promise.all(Array.from(contextos, async ([nome, contexto]) => {
    const chamar = (operacao, opcoes) => executar(operacao, { ...opcoes, navegador: nome });
    const [pagina, inicio] = await Promise.all([
      contexto.waitForEvent("page"),
      chamar("abrir", { url: destino + "/demo", ler: true, conteudo: true, formulario: true, capturar: true })
    ]);
    const { aba } = inicio;
    assert.match(inicio.texto, /Relatório de pedidos/);
    assert.equal(inicio.controles.find(item => item.campo === "select").valor, "Outubro");
    assert.match(inicio.quadro.imagem, /^\/9j\//);
    await testarFormularios(pagina, chamar, aba);

    const leitura = await chamar("ler", { aba, capturar: true });
    const preco = pagina.locator("#preco");
    const clicado = await chamar("clicar-ponto", {
      aba, captura: leitura.quadro.captura, ...await pontoDaImagem(leitura.quadro, preco), ler: true, formulario: true
    });
    assert.equal(await preco.evaluate(campo => document.activeElement === campo), true);
    assert.equal(clicado.controles.find(item => item.emFoco)?.rotulo, "Preço");
    const resposta = await chamar("digitar", { aba, texto: "125,50", ler: true, formulario: true });
    assert.equal(resposta.executada, true);
    assert.equal(await preco.inputValue(), "125.50");
    const controle = resposta.controles.find(item => item.rotulo === "Preço");
    assert.equal(controle.valor, "125.50");
    const revisao = await chamar("preencher", {
      aba, leitura: resposta.leitura, controle: controle.id, texto: "100", ler: true, formulario: true
    });
    assert.equal(revisao.controles.find(item => item.rotulo === "Preço").valor, "100");

    await pagina.evaluate(() => {
      history.replaceState(null, "", "/formulario");
      const link = document.createElement("a");
      link.href = "/demo#relatorio";
      link.textContent = "Ver relatório";
      document.body.replaceChildren(link);
    });
    const link = await chamar("ler", { aba });
    const destinoLink = await chamar("clicar", {
      aba, leitura: link.leitura, controle: link.controles[0].id, ler: true, conteudo: true
    });
    assert.equal(destinoLink.executada, true);
    assert.match(destinoLink.texto, /Relatório de pedidos/);
    assert.equal(pagina.url(), destino + "/demo#relatorio");
    assert.deepEqual(await chamar("liberar", { aba }), { aba, fechada: true });
    console.log(nome + " · formulários, clique visual, digitação em foco e ações com leitura e captura verificados.");
  }));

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
      await executar("focar", { navegador: nome, aba: leitura.aba });
      const quadro = await executar("capturar", { navegador: nome, aba: leitura.aba });
      assert.match(quadro.imagem, /^\/9j\//);
      assert.equal(quadro.url, url);
      // A extensão recusa fechar uma aba enquanto a navegação está pendente.
      const aberta = await executar("abrir", { navegador: nome, url, ler: true });
      assert(aberta.leitura && aberta.grupo >= 0 && aberta.abertaPeloAbaqui);
      assert.deepEqual(await executar("liberar", { navegador: nome, aba: aberta.aba }), { aba: aberta.aba, fechada: true });
      assert.equal(pagina.isClosed(), false);
    }));
    console.log("Edge, Chrome e Brave · conexões e comandos simultâneos, seleção e grupos separados por navegador.");
  }

  await Promise.all(Array.from(contextos, ([nome, contexto]) => testarRecarga(nome, contexto, destino + "/demo")));
  // Limite o teste de oito capturas simultâneas a um navegador de cada vez.
  for (const [nome, contexto] of contextos) {
    await testarMultichat({ nome, contexto, origem, url: destino + "/demo", executar, executarComAmbiente, pontoDaImagem });
  }
  await Promise.all(Array.from(contextos, ([nome, contexto]) =>
    testarEstabilidade({ nome, contexto, origem, url: destino + "/demo", executar, executarCLI })));
} finally {
  await Promise.all(Array.from(contextos.values(), contexto => contexto.close()));
  await controle.encerrar();
  servidor.closeAllConnections();
  servidor.close();
}
