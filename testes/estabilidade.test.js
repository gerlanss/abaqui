import assert from "node:assert/strict";
import test from "node:test";
import { acompanharEstabilidade, aguardarPagina } from "../src/extensao/estabilidade.js";

test("uma edição em segundo plano aguarda o recálculo tardio e a última mudança dos campos", () => {
  const verificar = acompanharEstabilidade({ operacao: "preencher", formulario: true });
  const inicial = { mudou: true, camposMudaram: true, oculta: true };
  assert(!verificar(inicial, 0).estavel);
  assert(!verificar({}, 900).formularioEstavel);
  assert(!verificar({ camposMudaram: true }, 1010).estavel);
  assert(!verificar({}, 1250).estavel);
  assert.deepEqual(verificar({}, 1330), { estavel: true, formularioEstavel: true });
  assert.deepEqual(verificar({ incompleta: true }, 1400), { estavel: false, formularioEstavel: false });
});

test("uma atualização ARIA reinicia a espera e uma mudança de texto não apaga o estado do formulário", () => {
  const verificar = acompanharEstabilidade({ operacao: "ler", formulario: true, estavelMs: 600 });
  verificar({ mudou: true, camposMudaram: true }, 0);
  assert(!verificar({ ocupada: true }, 800).estavel);
  assert(!verificar({}, 1399).estavel);
  assert.deepEqual(verificar({ mudou: true }, 1400), { estavel: false, formularioEstavel: true });
  assert(verificar({}, 2000).estavel);
});

test("uma página recém-carregada recebe tempo para exibir os primeiros dados", () => {
  const verificar = acompanharEstabilidade({ operacao: "ler" });
  verificar({ mudou: true, recente: true }, 0);
  assert(!verificar({}, 190).estavel);
  assert(!verificar({ mudou: true }, 315).estavel);
  assert(!verificar({}, 430).estavel);
  assert.deepEqual(verificar({}, 500), { estavel: true });
});

test("a espera respeita a origem, o documento e o prazo mesmo se a injeção ficar pendente", async t => {
  const origem = "https://example.invalid";
  let url = "https://outro.invalid";
  let tentativas = 0;
  globalThis.chrome = {
    tabs: { get: async () => ({ url, status: "complete" }) },
    scripting: {
      executeScript: async ({ args: [pedido] }) => {
        if (pedido.encerrar) return [{ result: { encerrada: true } }];
        if (++tentativas > 2) return new Promise(() => {});
        return [{ documentId: String(tentativas), result: { carregada: true, url, mudou: true } }];
      }
    }
  };
  t.after(() => { delete globalThis.chrome; });
  const observar = ms => aguardarPagina({ abaId: 17, origem }, { operacao: "ler", ate: Date.now() + ms });
  await assert.rejects(observar(500), /origem/);
  assert.equal(tentativas, 0);
  url = origem + "/demo";
  await assert.rejects(observar(1000), /documento/);
  await assert.rejects(observar(100), /demorou/);
});
