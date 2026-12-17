import assert from "node:assert/strict";
import test from "node:test";

test("a primeira captura aguarda o aviso de depuração e recusa cliques depois de um novo redimensionamento", async t => {
  const vinculo = { abaId: 8, origem: "https://example.invalid" };
  const vista = {
    url: vinculo.origem + "/demo", largura: 1920, altura: 911,
    x: 0, y: 0, pixelsPorUnidade: 1, escala: 1
  };
  const alturasCapturadas = [];
  const eventos = [];
  let leituras = 0;
  let mudarDuranteCaptura = false;
  globalThis.chrome = {
    tabs: {
      get: async () => ({ url: vista.url }),
      onRemoved: { addListener() {} },
      onUpdated: { addListener() {} }
    },
    scripting: {
      async executeScript({ args: [comando] }) {
        if (comando.tipo === "apontar") return [{ result: { posicaoPonteiro: comando.ponto } }];
        assert.equal(comando.tipo, "vista");
        leituras++;
        if (leituras === 2) vista.altura = 855;
        return [{ documentId: "documento", result: { ...vista } }];
      }
    },
    debugger: {
      onDetach: { addListener() {} },
      async attach() {},
      async detach() {},
      async sendCommand(alvo, metodo, dados) {
        if (metodo === "Input.dispatchMouseEvent") {
          eventos.push(dados.type);
          return;
        }
        assert.equal(metodo, "Page.captureScreenshot");
        assert.equal(dados.optimizeForSpeed, true);
        assert.equal(dados.quality, 82);
        alturasCapturadas.push(vista.altura);
        if (mudarDuranteCaptura) vista.altura = 855;
        return { data: "AA==" };
      }
    }
  };
  globalThis.createImageBitmap = async () => ({ width: 1920, height: alturasCapturadas.at(-1), close() {} });
  const { capturarAba, clicarPonto, encerrarVisao } = await import("../src/extensao/visual.js");
  t.after(async () => {
    await encerrarVisao();
    delete globalThis.chrome;
    delete globalThis.createImageBitmap;
  });

  const primeira = await capturarAba(vinculo);
  assert.equal(primeira.tentativas, 1);
  assert.equal(primeira.motivoNovaTentativa, undefined);
  assert(Number.isFinite(primeira.duracaoMs) && primeira.duracaoMs >= 0);
  assert.equal(primeira.altura, 855);
  assert.deepEqual(alturasCapturadas, [855]);
  await clicarPonto(vinculo, { captura: primeira.captura, x: 80, y: 150 });
  assert.deepEqual(eventos, ["mouseMoved", "mousePressed", "mouseReleased"]);

  const leiturasAntes = leituras;
  const seguinte = await capturarAba(vinculo);
  assert.equal(leituras - leiturasAntes, 2, "Uma sessão existente dispensa a espera inicial.");
  vista.altura = 911;
  await assert.rejects(clicarPonto(vinculo, { captura: seguinte.captura, x: 80, y: 150 }), /área visível mudou/);
  assert.equal(eventos.length, 3);

  await encerrarVisao();
  mudarDuranteCaptura = true;
  const nova = await capturarAba(vinculo);
  assert.equal(nova.tentativas, 2);
  assert.equal(nova.motivoNovaTentativa, "redimensionamento");
  assert.equal(nova.altura, 855);
  assert.deepEqual(alturasCapturadas.slice(-2), [911, 855]);
});

test("abas distintas mantêm capturas, cliques e encerramentos independentes", async t => {
  const origem = "https://example.invalid";
  const a = { abaId: 18, origem };
  const b = { abaId: 25, origem };
  const anexadas = new Set();
  const cliques = [];
  let aoDesanexar, aoRemover, aoAtualizar;
  let aguardarAnexo;
  globalThis.chrome = {
    tabs: {
      get: async () => ({ url: origem }),
      onRemoved: { addListener(fn) { aoRemover = fn; } },
      onUpdated: { addListener(fn) { aoAtualizar = fn; } }
    },
    scripting: {
      async executeScript({ target, args: [comando] }) {
        const result = comando.tipo === "apontar" ? { posicaoPonteiro: comando.ponto } : {
          url: origem, largura: 900, altura: 640, x: 0, y: 0, pixelsPorUnidade: 1, escala: 1
        };
        return [{ documentId: "doc-" + target.tabId, result }];
      }
    },
    debugger: {
      onDetach: { addListener(fn) { aoDesanexar = fn; } },
      async attach({ tabId }) {
        if (aguardarAnexo) await aguardarAnexo();
        assert(!anexadas.has(tabId));
        anexadas.add(tabId);
      },
      async detach({ tabId }) { anexadas.delete(tabId); },
      async sendCommand({ tabId }, metodo, dados) {
        assert(anexadas.has(tabId));
        if (metodo === "Page.captureScreenshot") return { data: "AA==" };
        if (dados.type === "mousePressed") cliques.push(tabId);
      }
    }
  };
  globalThis.createImageBitmap = async () => ({ width: 900, height: 640, close() {} });
  const { capturarAba, clicarPonto, encerrarVisao } = await import("../src/extensao/visual.js?duas-abas");
  t.after(async () => {
    await encerrarVisao();
    delete globalThis.chrome;
    delete globalThis.createImageBitmap;
  });
  const clicar = (aba, { captura }) => clicarPonto(aba, { captura, x: 30, y: 20 });
  const [primeira, segunda] = await Promise.all([capturarAba(a), capturarAba(b)]);
  assert.deepEqual(anexadas, new Set([18, 25]));
  await assert.rejects(clicar(a, segunda), /Capture essa aba/);
  const clique = clicar(a, primeira);
  await assert.rejects(clicar(a, primeira), /operação visual em andamento/);
  await clique;
  await encerrarVisao(a.abaId);
  assert.deepEqual(anexadas, new Set([25]));
  await clicar(b, segunda);
  assert.deepEqual(cliques, [18, 25]);

  const terceira = await capturarAba(a);
  const quarta = await capturarAba(b);
  aoAtualizar(a.abaId, { status: "loading" });
  await assert.rejects(clicar(a, terceira), /Capture essa aba/);
  aoDesanexar({ tabId: a.abaId });
  anexadas.delete(a.abaId);
  const proxima = await capturarAba(b, quarta.captura);
  aoRemover(b.abaId);
  anexadas.delete(b.abaId);
  await assert.rejects(clicar(b, proxima), /Capture essa aba/);

  // A devolução chega durante o attach. O novo pedido da mesma aba deve esperar o detach.
  const inicio = Promise.withResolvers();
  const fim = Promise.withResolvers();
  aguardarAnexo = () => { inicio.resolve(); return fim.promise; };
  const interrompida = capturarAba(a);
  await inicio.promise;
  const devolver = encerrarVisao(a.abaId);
  const reabrir = capturarAba(a);
  fim.resolve();
  await assert.rejects(interrompida, /controle visual mudou/);
  await devolver;
  const antiga = await reabrir;
  const depois = Date.parse(antiga.validaAte) + 1;
  const relogio = t.mock.method(Date, "now", () => depois);
  const recente = await capturarAba(b);
  await assert.rejects(clicar(a, antiga), /Capture essa aba/);
  await clicar(b, recente);
  assert.deepEqual(cliques, [18, 25, 25]);
  relogio.mock.restore();
  assert.deepEqual(anexadas, new Set([18, 25]));
  await encerrarVisao();
  assert.equal(anexadas.size, 0);
});

async function simularDepurador(t) {
  const vinculo = { abaId: 9, origem: "https://example.invalid" };
  const vista = { url: vinculo.origem + "/pedido", largura: 640, altura: 480, x: 0, y: 0, pixelsPorUnidade: 1, escala: 1 };
  const eventos = [];
  const sim = { vinculo, vista, eventos, documento: "original", imagem: () => ({ data: "AA==" }) };
  globalThis.chrome = {
    tabs: {
      get: async () => ({ url: vista.url }),
      onRemoved: { addListener(fn) { sim.removida = fn; } },
      onUpdated: { addListener(fn) { sim.atualizada = fn; } }
    },
    scripting: {
      async executeScript({ args: [comando] }) {
        assert.equal(comando.tipo, "vista");
        return [{ documentId: sim.documento, result: { ...vista } }];
      }
    },
    debugger: {
      onDetach: { addListener(fn) { sim.cancelada = fn; } },
      async attach() { eventos.push("anexar"); },
      async detach() { eventos.push("soltar"); await sim.aoSoltar?.(); },
      async sendCommand(alvo, metodo, opcoes) {
        assert.equal(alvo.tabId, vinculo.abaId);
        if (metodo === "Page.startScreencast" || metodo === "Page.stopScreencast") {
          eventos.push(metodo);
          return sim.renderizar(metodo, opcoes);
        }
        assert.equal(metodo, "Page.captureScreenshot");
        eventos.push("capturar");
        return sim.imagem();
      }
    }
  };
  globalThis.createImageBitmap = async () => ({ width: 640, height: 480, close() {} });
  // Acelere a estabilização e os dois timeouts do depurador, mantendo o
  // orçamento do chamador e o encerramento por ociosidade em tempo real.
  const temporizador = globalThis.setTimeout;
  const intervalos = new Map([[100, 1], [200, 1], [1000, 10], [3000, 15], [5000, 25]]);
  t.mock.method(globalThis, "setTimeout", (acao, ms) => temporizador(acao, intervalos.get(ms) ?? ms));
  const visual = await import("../src/extensao/visual.js?simulacao=" + encodeURIComponent(t.name));
  t.after(async () => {
    await visual.encerrarVisao();
    delete globalThis.chrome;
    delete globalThis.createImageBitmap;
  });
  sim.capturar = (anterior, opcoes) => visual.capturarAba(vinculo, anterior, opcoes);
  sim.devolver = () => visual.encerrarVisao(vinculo.abaId);
  return sim;
}

test("só a aba oculta mantém a renderização durante o JPEG, inclusive se o pedido expirar", async t => {
  const sim = await simularDepurador(t);
  sim.vista.oculta = true;
  const inicio = "Page.startScreencast", fim = "Page.stopScreencast";
  sim.renderizar = (metodo, opcoes) => {
    if (metodo === inicio) assert(opcoes.everyNthFrame >= 1000);
  };
  sim.imagem = () => {
    sim.imagem = () => ({ data: "AA==" });
    return new Promise(() => {});
  };
  const quadro = await sim.capturar();
  assert.equal(quadro.motivoNovaTentativa, "timeout");
  assert.deepEqual(sim.eventos, [
    "anexar", inicio, "capturar", fim, "soltar", "anexar", inicio, "capturar", fim
  ]);
  sim.eventos.length = 0;
  sim.vista.oculta = false;
  await sim.capturar(quadro.captura);
  assert.deepEqual(sim.eventos, ["capturar"]);
});

test("início ou término pendente da renderização exige desanexar antes de tentar de novo", async t => {
  const sim = await simularDepurador(t);
  sim.vista.oculta = true;
  const inicio = "Page.startScreencast", fim = "Page.stopScreencast";
  for (const pendente of [inicio, fim]) {
    sim.eventos.length = 0;
    const atrasada = Promise.withResolvers();
    sim.renderizar = metodo => {
      if (metodo === pendente) {
        sim.renderizar = () => {};
        return atrasada.promise;
      }
    };
    const quadro = await sim.capturar();
    atrasada.resolve();
    await sim.devolver();
    assert.equal(quadro.tentativas, 2);
    assert.equal(quadro.motivoNovaTentativa, "timeout");
    assert.deepEqual(sim.eventos, ["anexar", inicio, ...(pendente === fim ? ["capturar", fim] : []),
      "soltar", "anexar", inicio, "capturar", fim, "soltar"]);
  }
});

test("a captura oculta tolera método ausente e respeita cancelamento e recusa de acesso", async t => {
  const sim = await simularDepurador(t);
  sim.vista.oculta = true;
  sim.renderizar = () => { throw new Error("'Page.startScreencast' wasn't found"); };
  assert.equal((await sim.capturar()).tentativas, 1);
  assert.deepEqual(sim.eventos, ["anexar", "Page.startScreencast", "capturar"]);
  sim.eventos.length = 0;
  sim.renderizar = () => { throw new Error("Permission denied"); };
  await assert.rejects(sim.capturar(), /1 tentativa.*Permission denied/);
  assert.deepEqual(sim.eventos, ["Page.startScreencast", "soltar"]);
  sim.eventos.length = 0;
  sim.renderizar = () => sim.cancelada({ tabId: sim.vinculo.abaId });
  await assert.rejects(sim.capturar(), /controle visual mudou/);
  assert.deepEqual(sim.eventos, ["anexar", "Page.startScreencast"]);
});

test("a sessão é encerrada se o navegador não conseguir parar a renderização auxiliar", async t => {
  const sim = await simularDepurador(t);
  sim.vista.oculta = true;
  sim.renderizar = metodo => {
    if (metodo === "Page.stopScreencast") throw new Error("Falha ao parar");
  };
  await assert.rejects(sim.capturar(), /1 tentativa.*Falha ao parar/);
  assert.deepEqual(sim.eventos, ["anexar", "Page.startScreencast", "capturar", "Page.stopScreencast", "soltar"]);
  sim.eventos.length = 0;
  sim.imagem = () => { throw new Error("Permission denied"); };
  sim.renderizar = metodo => {
    if (metodo === "Page.stopScreencast") return new Promise(() => {});
  };
  await assert.rejects(sim.capturar(), /1 tentativa.*Permission denied/);
  assert.deepEqual(sim.eventos, ["anexar", "Page.startScreencast", "capturar", "Page.stopScreencast", "soltar"]);
});

test("timeout repete só a imagem na mesma sequência e ignora a resposta atrasada", async t => {
  const sim = await simularDepurador(t);
  const inicial = await sim.capturar();
  const atrasada = Promise.withResolvers();
  sim.imagem = () => {
    sim.imagem = () => ({ data: "AQ==" });
    return atrasada.promise;
  };
  const nova = await sim.capturar(inicial.captura, { documento: sim.documento, url: sim.vista.url });
  assert.equal(nova.tentativas, 2);
  assert.equal(nova.imagem, "AQ==");
  assert.deepEqual(sim.eventos, ["anexar", "capturar", "capturar", "soltar", "anexar", "capturar"]);
  atrasada.resolve({ data: "Ag==" });
  await assert.rejects(sim.capturar(inicial.captura), /sequência/);
  const continua = await sim.capturar(nova.captura);
  assert.equal(continua.tentativas, 1);
  sim.eventos.length = 0;
  let agora = Date.parse(continua.validaAte) - 100;
  t.mock.method(Date, "now", () => agora);
  sim.aoSoltar = () => { agora += 200; };
  sim.imagem = () => ({ data: "" });
  await assert.rejects(sim.capturar(continua.captura), /1 tentativa.*sequência.*venceu/);
  assert.deepEqual(sim.eventos, ["capturar", "soltar"]);
});

test("dois timeouts encerram só a sessão da captura e invalidam a referência anterior", async t => {
  const sim = await simularDepurador(t);
  const primeira = await sim.capturar();
  sim.imagem = () => new Promise(() => {});
  await assert.rejects(sim.capturar(primeira.captura), /2 tentativas.*a tempo/);
  await assert.rejects(sim.capturar(primeira.captura), /sequência/);
  assert.deepEqual(sim.eventos, ["anexar", "capturar", "capturar", "soltar", "anexar", "capturar", "soltar"]);
});

test("o prazo da operação limita a captura inteira, até durante a reanexação", async t => {
  const sim = await simularDepurador(t);
  await assert.rejects(sim.capturar(null, { ate: Date.now() - 1 }), /prazo/);
  assert.deepEqual(sim.eventos, []);
  sim.imagem = () => { throw new Error("Unable to capture screenshot"); };
  const soltar = Promise.withResolvers();
  sim.aoSoltar = () => soltar.promise;
  await assert.rejects(sim.capturar(null, { ate: Date.now() + 150 }), /1 tentativa.*prazo/);
  soltar.resolve();
  await sim.devolver();
  assert.deepEqual(sim.eventos, ["anexar", "capturar", "soltar"]);
});

test("recuperação interrompida por cancelamento, carregamento ou remoção não retoma o controle", async t => {
  const sim = await simularDepurador(t);
  const id = sim.vinculo.abaId;
  for (const interromper of [() => sim.cancelada({ tabId: id }), () => sim.atualizada(id, { status: "loading" }),
    () => sim.removida(id), () => sim.devolver()]) {
    sim.eventos.length = 0;
    sim.aoSoltar = () => { void interromper(); };
    sim.imagem = () => ({ data: "" });
    await assert.rejects(sim.capturar(), /controle visual mudou/);
    assert.deepEqual(sim.eventos, ["anexar", "capturar", "soltar"]);
  }
});

test("o documento, o endereço e o zoom são conferidos antes de repetir uma captura", async t => {
  const sim = await simularDepurador(t);
  await assert.rejects(sim.capturar(null, { documento: "outro" }), /mudou/);
  await assert.rejects(sim.capturar(null, { url: sim.vista.url + "#outro" }), /mudou/);
  assert(!sim.eventos.includes("capturar"));
  for (const mudar of [() => { sim.documento = "novo"; }, () => { sim.vista.url += "#a"; },
    () => { sim.vista.escala = 2; }]) {
    sim.eventos.length = 0;
    sim.imagem = () => { mudar(); throw new Error("Unable to capture screenshot"); };
    await assert.rejects(sim.capturar(), /mudou/);
    assert.equal(sim.eventos.filter(item => item === "capturar").length, 1);
    assert.equal(sim.eventos.at(-1), "soltar");
  }
  sim.imagem = () => { throw new Error("Permission denied"); };
  await assert.rejects(sim.capturar(), /1 tentativa.*Permission denied/);
});
