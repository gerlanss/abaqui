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
