import assert from "node:assert/strict";
import test from "node:test";
import { executarTarefa } from "../src/extensao/roteiro.js";

function cenario({ autorizado = true, pedido = "Seleciona novembro e mostra o total" } = {}) {
  let aplicado = false;
  const acoes = [];
  const controle = { id: 1, tipo: "selecionar", rotulo: "Mês", opcoes: [{ id: 1, rotulo: "Novembro" }] };
  const mutacao = { tipo: "selecionar", alvo: 1, opcao: 1, texto: "" };
  const argumentos = {
    pedido,
    ler: () => ({ texto: aplicado ? "R$ 2.360,00" : "R$ 1.480,00", controles: [controle] }),
    planejar: contexto => aplicado
      ? { tipo: "responder", texto: contexto.observacao.texto }
      : mutacao,
    confirmar: proposta => {
      assert.equal(proposta.detalhe, "Novembro");
      assert.equal(aplicado, false);
      return autorizado;
    },
    executar: (_observacao, passo) => {
      acoes.push(passo);
      aplicado = true;
    },
    aguardar: () => {},
    registrar: () => {}
  };
  return { acoes, argumentos };
}

test("a seleção solicitada é aplicada sem confirmação e usa nova leitura", async () => {
  const { argumentos, acoes } = cenario();
  argumentos.confirmar = () => assert.fail("A seleção pedida não deve pedir autorização adicional.");
  assert.equal(await executarTarefa(argumentos), "R$ 2.360,00");
  assert.equal(acoes.length, 1);
});

test("recusar a proposta encerra a tarefa sem alterar a aba", async () => {
  const { argumentos, acoes } = cenario({ autorizado: false, pedido: "Escolha o mês do relatório e mostre o total" });
  assert.match(await executarTarefa(argumentos), /recusada/);
  assert.deepEqual(acoes, []);
});

test("pedido de descrição não oferece cliques nem abre a confirmação", async () => {
  const { argumentos, acoes } = cenario({ pedido: "o que tu enxerga aqui?" });
  argumentos.ler = () => ({ texto: "Relatório", controles: [{ id: 1, tipo: "clicar", rotulo: "Mostrar mais" }] });
  argumentos.confirmar = () => assert.fail("A descrição não deve pedir autorização.");
  argumentos.planejar = ({ observacao }) => {
    assert.deepEqual(observacao.controles, []);
    return { tipo: "responder", texto: observacao.texto };
  };
  assert.equal(await executarTarefa(argumentos), "Relatório");
  argumentos.planejar = () => ({ tipo: "clicar", alvo: 1 });
  await assert.rejects(executarTarefa(argumentos), /pedido de leitura/);
  assert.deepEqual(acoes, []);
});

test("envio de formulário mantém a confirmação mesmo quando solicitado", async () => {
  let confirmada = false;
  const controle = { id: 1, tipo: "clicar", rotulo: "Enviar formulário", destino: "https://example.invalid/dados" };
  await executarTarefa({
    pedido: "Clica em Enviar formulário",
    ler: () => ({ texto: "", controles: [controle] }),
    planejar: () => confirmada ? { tipo: "responder", texto: "Enviado" } : { tipo: "clicar", alvo: 1 },
    confirmar: proposta => {
      assert.equal(proposta.destino, controle.destino);
      confirmada = true;
      return true;
    },
    executar: () => assert(confirmada),
    aguardar: () => {},
    registrar: () => {}
  });
  assert(confirmada);
});

test("encerrar entre confirmação e execução bloqueia o próximo passo", async () => {
  const { argumentos, acoes } = cenario({ pedido: "Escolha o mês do relatório e mostre o total" });
  const controlador = new AbortController();
  argumentos.aguardar = () => controlador.signal.throwIfAborted();
  argumentos.confirmar = () => {
    controlador.abort();
    return true;
  };
  await assert.rejects(executarTarefa(argumentos), { name: "AbortError" });
  assert.deepEqual(acoes, []);
});
