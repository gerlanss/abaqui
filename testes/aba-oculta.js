// O Playwright emula foco nas páginas. Conecte o teste só ao worker, sem
// anexar um cliente de automação à aba que precisa permanecer oculta.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { rodarControle } from "../src/agente/cli.js";
import { criarControle } from "../src/agente/controle.js";
import { criarServidor, escutarLocal, origemExtensao } from "../src/agente/ponte.js";
import { ARQUIVO_IDENTIDADE } from "../src/extensao/protocolo-controle.js";
import { comPrazo } from "../src/extensao/prazos.js";

const executaveis = {
  chrome: "Google/Chrome/Application/chrome.exe",
  edge: "Microsoft/Edge/Application/msedge.exe",
  brave: "BraveSoftware/Brave-Browser/Application/brave.exe"
};

function iniciarNavegador(nome, perfil, url) {
  const exe = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA]
    .filter(Boolean).map(base => join(base, executaveis[nome])).find(existsSync);
  assert(exe, "O teste precisa de " + nome + " instalado.");
  const processo = spawn(exe, [
    "--headless", "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
    ...(nome === "edge" ? ["--edge-skip-compat-layer-relaunch", "--disable-edgeupdater",
      "--disable-features=msEdgeUpdateLaunchServicesPreferredVersion"] : []),
    "--proxy-server=http://127.0.0.1:1", "--proxy-bypass-list=127.0.0.1", "--enable-unsafe-extension-debugging",
    "--remote-debugging-pipe", "--user-data-dir=" + perfil, url
  ], { windowsHide: true, stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  let buffer = "", numero = 0;
  const pedidos = new Map();
  processo.stdio[4].setEncoding("utf8").on("data", parte => {
    const mensagens = (buffer + parte).split("\0");
    buffer = mensagens.pop();
    for (const texto of mensagens) {
      const mensagem = JSON.parse(texto);
      pedidos.get(mensagem.id)?.(mensagem);
    }
  });
  async function enviar(method, params, sessionId) {
    const id = ++numero;
    const { promise, resolve, reject } = Promise.withResolvers();
    pedidos.set(id, resolve);
    try {
      processo.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0", erro => erro && reject(erro));
      const resposta = await comPrazo(() => promise, 10000, new Error(nome + " sem resposta em " + method));
      if (resposta.error) throw new Error(resposta.error.message);
      return resposta.result;
    } finally {
      pedidos.delete(id);
    }
  }
  return { enviar, fechar: () => enviar("Browser.close").catch(() => processo.kill()) };
}

async function testarCapturas(worker, executar, aba) {
  await worker(id => {
    const dados = globalThis.contagem = { capturas: 0, inicios: 0, paradas: 0, extras: 0, ativacoes: 0, mouse: [] };
    chrome.tabs.onActivated.addListener(() => dados.ativacoes++);
    chrome.debugger.onEvent.addListener((alvo, metodo) => {
      if (alvo.tabId === id && metodo === "Page.screencastFrame") dados.extras++;
    });
    const enviar = chrome.debugger.sendCommand;
    chrome.debugger.sendCommand = function (alvo, metodo, ...args) {
      if (alvo.tabId === id) {
        if (metodo === "Page.captureScreenshot") dados.capturas++;
        if (metodo === "Page.startScreencast") dados.inicios++;
        if (metodo === "Page.stopScreencast") dados.paradas++;
        if (metodo === "Input.dispatchMouseEvent") dados.mouse.push(args[0].type);
      }
      return enviar.call(this, alvo, metodo, ...args);
    };
  }, aba);
  const estado = cor => worker(async ({ tabId, cor }) => (await chrome.scripting.executeScript({
    target: { tabId }, args: [cor], func: cor => {
      if (!globalThis.monitorando) {
        globalThis.monitorando = true;
        globalThis.mudancas = { visibilidade: 0, foco: 0, cliques: 0 };
        document.addEventListener("visibilitychange", () => globalThis.mudancas.visibilidade++);
        window.addEventListener("focus", () => globalThis.mudancas.foco++);
        const caixa = document.createElement("input");
        caixa.type = "checkbox";
        caixa.setAttribute("aria-label", "Revisado");
        caixa.style.cssText = "position:fixed;left:40%;top:40%;width:20%;height:20%;margin:0";
        caixa.onclick = () => {
          globalThis.mudancas.cliques++;
          document.body.style.backgroundColor = "rgb(40,200,200)";
        };
        document.body.replaceChildren(caixa);
      }
      if (cor) document.body.style.backgroundColor = "rgb(" + cor.join(",") + ")";
      return { oculta: document.hidden, ...globalThis.mudancas };
    }
  }))[0].result, { tabId: aba, cor });

  const ids = new Set();
  const cores = [[240, 20, 30], [20, 220, 30], [30, 40, 230], [220, 210, 20], [220, 30, 220]];
  let quadro;
  for (const cor of [...cores, null]) {
    assert.deepEqual(await estado(cor), { oculta: true, visibilidade: 0, foco: 0, cliques: 0 });
    if (cor) {
      quadro = await executar("capturar", { aba });
    } else {
      // Desta vez só o clique na caixa pode atualizar a cor da página.
      const clique = await executar("clicar-ponto", {
        aba, captura: quadro.captura, x: Math.floor(quadro.largura / 2), y: Math.floor(quadro.altura / 2),
        ler: true, formulario: true, capturar: true
      });
      assert.equal(clique.erroLeitura, undefined);
      assert(clique.executada && clique.controles.some(item => item.rotulo === "Revisado" && item.marcado));
      assert.equal(clique.erroCaptura, undefined);
      quadro = clique.quadro;
    }
    assert.equal(quadro.tentativas, 1, "Uma aba oculta não deve precisar de nova tentativa.");
    assert(quadro.captura && !ids.has(quadro.captura));
    assert.match(quadro.imagem, /^\/9j\//);
    ids.add(quadro.captura);
    const pixel = await worker(async jpeg => {
      const bytes = Uint8Array.from(atob(jpeg), c => c.charCodeAt(0));
      const imagem = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
      const ctx = new OffscreenCanvas(1, 1).getContext("2d");
      ctx.drawImage(imagem, 30, 30, 1, 1, 0, 0, 1, 1);
      imagem.close();
      return Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3));
    }, quadro.imagem);
    const esperada = cor ?? [40, 200, 200];
    assert(pixel.every((canal, i) => Math.abs(canal - esperada[i]) < 12), "Cor esperada " + esperada + ", recebida " + pixel);
  }
  // O clique pode focar o campo dentro da aba, que deve continuar oculta.
  const final = await estado(null);
  assert(final.oculta && final.visibilidade === 0 && final.cliques === 1);
  const contagem = await worker(() => globalThis.contagem);
  assert.deepEqual(contagem, {
    capturas: 6, inicios: 6, paradas: 6, extras: 0, ativacoes: 0, mouse: ["mousePressed", "mouseReleased"]
  });
}

const raiz = fileURLToPath(new URL("../", import.meta.url));
const pasta = join(raiz, ".abaqui");
await mkdir(pasta, { recursive: true });
const temp = await mkdtemp(join(pasta, "e2e-oculta-"));
const extensao = join(temp, "extensao");
await cp(join(raiz, "src/extensao"), extensao, { recursive: true, filter: caminho => !caminho.endsWith(ARQUIVO_IDENTIDADE) });
const cliente = { endereco: "\\\\.\\pipe\\abaqui-" + randomUUID(), identidade: join(extensao, ARQUIVO_IDENTIDADE) };
const controlador = criarControle(cliente);
const manifesto = JSON.parse(await readFile(join(extensao, "manifest.json"), "utf8"));
const origem = origemExtensao(manifesto);
const servidor = criarServidor({ origem, controlador });
try {
  await escutarLocal(servidor, 0);
  await controlador.escutar();
  const porta = servidor.address().port;
  for (const arquivo of ["manifest.json", "limites.js"]) {
    const caminho = join(extensao, arquivo);
    await writeFile(caminho, (await readFile(caminho, "utf8")).replaceAll("17661", String(porta)));
  }
  const url = "http://127.0.0.1:" + porta + "/demo";
  for (const nome of process.argv.includes("--todos") ? Object.keys(executaveis) : ["chrome"]) {
    const navegador = iniciarNavegador(nome, join(temp, "perfil-" + nome), url);
    try {
      await testarNavegador(nome, navegador, url);
      console.log(nome + " · cinco capturas e um clique com leitura e captura de primeira, sem ativar a aba ou receber quadros extras.");
    } finally {
      await navegador.fechar();
    }
  }
} finally {
  await controlador.encerrar();
  servidor.closeAllConnections();
  servidor.close();
}

async function testarNavegador(nome, navegador, url) {
  const { enviar } = navegador;
  assert.equal((await enviar("Extensions.loadUnpacked", { path: extensao })).id, new URL(origem).hostname);
  const executar = (operacao, dados) => rodarControle({ operacao, navegador: nome, conversa: "Oculta", ...dados }, cliente);
  const limite = Date.now() + 12000;
  while (!(await executar("estado")).conectados.includes(nome)) {
    assert(Date.now() < limite, "A extensão não se conectou.");
    await esperar(100);
  }
  const { aba, ativa, leitura } = await executar("abrir", { url: url + "#oculta", ler: true });
  assert(leitura && !ativa);
  const alvo = (await enviar("Target.getTargets")).targetInfos.find(t => t.type === "service_worker" && t.url.startsWith(origem));
  const { sessionId } = await enviar("Target.attachToTarget", { targetId: alvo.targetId, flatten: true });
  const worker = async (fn, arg) => {
    const expression = "(" + fn + ")(" + JSON.stringify(arg) + ")";
    const r = await enviar("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  await testarCapturas(worker, executar, aba);
  assert((await executar("liberar", { aba })).fechada);
}
