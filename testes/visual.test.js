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
