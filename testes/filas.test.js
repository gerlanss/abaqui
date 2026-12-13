import assert from "node:assert/strict";
import test from "node:test";
import { criarFilaPorChave } from "../src/extensao/filas.js";

test("uma aba lenta ou com erro mantém a ordem local e deixa as demais avançarem", { timeout: 3000 }, async () => {
  const enfileirar = criarFilaPorChave();
  const liberar = Promise.withResolvers();
  const ordem = [];

  const primeira = enfileirar(7, async () => {
    ordem.push("início");
    await liberar.promise;
    throw new Error("interrompida");
  });
  const segunda = enfileirar(7, () => ordem.push("segunda"));
  const terceira = enfileirar(7, () => ordem.push("terceira"));
  await enfileirar(8, () => ordem.push("outra aba"));
  assert.deepEqual(ordem, ["início", "outra aba"]);
  liberar.resolve();
  await assert.rejects(primeira, /interrompida/);
  await Promise.all([segunda, terceira]);
  await enfileirar(7, () => ordem.push("última"));
  assert.deepEqual(ordem, ["início", "outra aba", "segunda", "terceira", "última"]);
});
