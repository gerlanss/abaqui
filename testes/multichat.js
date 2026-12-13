import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as esperar } from "node:timers/promises";

// A extensão pode concluir a leitura antes que o Playwright receba o evento
// da nova página. Só prossiga quando a URL exata aparecer no perfil de teste.
async function localizarPagina(contexto, endereco) {
  const limite = Date.now() + 5000;
  do {
    const pagina = contexto.pages().find(item => item.url() === endereco);
    if (pagina) return pagina;
    await esperar(25);
  } while (Date.now() < limite);
  assert.fail("A página de teste não apareceu em " + endereco);
}

// Uma leitura só prossegue quando a outra conversa também chegar ao documento.
// Assim detectamos uma fila global sem comparar os tempos de execução das abas.
async function sincronizarLeituras(worker, ids) {
  await worker.evaluate(ids => {
    const injetar = chrome.scripting.executeScript;
    const faltam = new Set(ids);
    let continuar;
    const prontas = new Promise(resolve => { continuar = resolve; });
    chrome.scripting.executeScript = async function (injecao) {
      if (injecao.args?.[0]?.tipo === "ler" && faltam.delete(injecao.target.tabId)) {
        if (faltam.size === 0) {
          chrome.scripting.executeScript = injetar;
          continuar();
        } else {
          const limite = setTimeout(continuar, 5000);
          await prontas;
          clearTimeout(limite);
          if (faltam.size) throw new Error("Uma conversa bloqueou a leitura da outra.");
        }
      }
      return injetar.call(this, injecao);
    };
  }, ids);
}

async function testarDisputa(painel, aba, vinculoAntigo, conversas, chamar) {
  const tentativas = await Promise.allSettled(conversas.map(conversa => chamar(conversa, "ler", { aba })));
  const vencedoras = tentativas.filter(resultado => resultado.status === "fulfilled");
  assert.equal(vencedoras.length, 1, "Só uma conversa pode assumir a aba livre.");
  assert(vencedoras[0].value.leitura);
  const vencedora = conversas[tentativas.indexOf(vencedoras[0])];
  for (const resultado of tentativas) {
    if (resultado.status === "rejected") assert.match(resultado.reason.message, /outra conversa/i);
  }

  // Reproduz o clique atrasado em um botão do painel anterior à troca de controle.
  const resposta = await painel.evaluate(({ id, vinculo }) =>
    chrome.runtime.sendMessage({ tipo: "devolverControle", id, vinculo }), { id: aba, vinculo: vinculoAntigo });
  assert.match(resposta.erro, /mudou de controle/i);
  const atual = (await chamar(vencedora, "abas")).abas.find(item => item.aba === aba);
  assert(atual.controlada && !atual.ocupada);
  await assert.rejects(chamar(conversas.find(item => item !== vencedora), "ler", { aba }), /outra conversa/i);
  assert.deepEqual(await chamar(vencedora, "devolver", { aba }), { aba, fechada: false });
}

async function verificarPainel(contexto, origem, abas, tarefa, chamar) {
  const painel = await contexto.newPage();
  await painel.setViewportSize({ width: 360, height: 700 });
  await painel.goto(origem + "/painel.html");
  const linha = aba => painel.locator('li.aba[data-aba="' + aba + '"]');
  const botao = aba => linha(aba).getByRole("button", { name: "Devolver controle", exact: true });
  await botao(abas[0].aba).waitFor({ state: "visible", timeout: 6000 });
  const grupos = await painel.locator(".conversa").evaluateAll(secoes => secoes.map(secao =>
    Array.from(secao.querySelectorAll("li.aba"), item => Number(item.dataset.aba))));
  assert.equal(grupos.length, 4);
  const exibido = await painel.locator("body").innerText();
  for (const { aba, conversa } of abas) {
    assert(!exibido.includes(conversa), "O painel expôs o identificador da conversa.");
    const par = abas.filter(item => item.conversa === conversa).map(item => item.aba);
    assert.deepEqual(new Set(grupos.find(ids => ids.includes(aba))), new Set(par));
    assert.equal(await botao(aba).count(), 1);
    assert((await linha(aba).locator(".tarefa").innerText()).includes(tarefa));
  }
  assert(await painel.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const [primeira] = abas;
  const estado = await painel.evaluate(() => chrome.runtime.sendMessage({ tipo: "estadoPainel" }));
  const { vinculo } = estado.abas.find(item => item.id === primeira.aba);
  await botao(primeira.aba).click();
  await linha(primeira.aba).waitFor({ state: "hidden" });
  await primeira.visual.waitFor({ state: "detached" });
  assert(!primeira.pagina.isClosed());
  for (const { aba } of abas.slice(1)) assert.equal(await botao(aba).count(), 1);
  const outras = new Set(abas.map(item => item.conversa));
  outras.delete(primeira.conversa);
  await testarDisputa(painel, primeira.aba, vinculo, Array.from(outras), chamar);
  await painel.close();
}

export async function testarMultichat({ nome, contexto, origem, url, executar, executarComAmbiente, pontoDaImagem }) {
  const worker = contexto.serviceWorkers().find(item => item.url().startsWith(origem + "/"));
  const ativa = () => worker.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].id);
  const inicial = await ativa();
  const chamar = (conversa, operacao, opcoes) => executar(operacao, { navegador: nome, conversa, ...opcoes });
  const cli = (conversa, ...args) => executarComAmbiente({ ...process.env, CODEX_THREAD_ID: conversa },
    ...args, "--navegador", nome);
  const conversas = Array.from({ length: 4 }, () => randomUUID());
  const tarefa = "Revisão de pedidos";

  // A primeira aba de cada par vem de um processo da CLI e a outra do cliente local.
  const abas = await Promise.all(Array.from({ length: 8 }, async (_, indice) => {
    const conversa = conversas[Math.floor(indice / 2)];
    const endereco = url + "#multichat-" + indice;
    const aberta = indice % 2 === 0
      ? await cli(conversa, "abrir", "--url", endereco, "--tarefa", tarefa, "--ler")
      : await chamar(conversa, "abrir", { url: endereco, tarefa, ler: true });
    assert(aberta.leitura && aberta.abertaPeloAbaqui && aberta.controlada && !aberta.ativa);
    assert(aberta.grupo >= 0);
    const pagina = await localizarPagina(contexto, endereco);
    await pagina.evaluate(indice => {
      document.title = "Pedido " + indice;
      document.body.innerHTML = '<input aria-label="Pedido"><button type="button">Conferir</button>';
      const botao = document.querySelector("button");
      botao.style.cssText = "position:fixed;top:135px;left:" + (40 + 40 * indice) + "px";
      botao.onclick = evento => {
        botao.dataset.cliques = String(Number(botao.dataset.cliques ?? 0) + 1);
        const campo = document.querySelector("input");
        if (evento.isTrusted) botao.dataset.pedido = campo.value;
        campo.focus();
        campo.select();
      };
    }, indice);
    return {
      aba: aberta.aba, grupo: aberta.grupo, conversa, pagina, visual: pagina.locator("#abaqui-controle-visual"),
      agir: (operacao, opcoes) => chamar(conversa, operacao, { aba: aberta.aba, ...opcoes })
    };
  }));
  assert.equal(await ativa(), inicial);
  assert.equal(new Set(abas.map(item => item.grupo)).size, conversas.length);
  for (const conversa of conversas) {
    const proprias = abas.filter(item => item.conversa === conversa);
    assert.equal(proprias[0].grupo, proprias[1].grupo);
    await assert.rejects(chamar(conversa, "devolver"), /--aba/);
    const lista = await cli(conversa, "abas", "--detalhes");
    for (const item of abas) {
      const info = lista.abas.find(aba => aba.aba === item.aba);
      const minha = conversa === item.conversa;
      assert.equal(info.ocupada, !minha);
      assert.equal(info.controlada, minha);
      assert.equal(Object.hasOwn(info, "titulo"), minha);
      assert.equal(Object.hasOwn(info, "url"), minha);
    }
  }

  await sincronizarLeituras(worker, [abas[0].aba, abas[2].aba]);
  const quadros = await Promise.all(abas.map(async ({ agir, pagina }, indice) => {
    const leitura = await agir("ler");
    const controle = leitura.controles.find(item => item.rotulo === "Pedido").id;
    const texto = "Pedido " + indice;
    const resposta = await agir("preencher", { leitura: leitura.leitura, controle, texto, ler: true, formulario: true });
    assert.equal(resposta.controles.find(item => item.id === controle).valor, texto);
    assert.equal(await pagina.locator("input").inputValue(), texto);
    const quadro = await agir("capturar");
    assert.match(quadro.imagem, /^\/9j\//);
    return { captura: quadro.captura, ...await pontoDaImagem(quadro, pagina.locator("button")) };
  }));
  assert.equal(new Set(quadros.map(item => item.captura)).size, 8);
  assert.equal(await ativa(), inicial);

  for (const conversa of [conversas[1], undefined]) {
    assert.equal((await chamar(conversa, "abas", { busca: "#multichat-0" })).total, 0);
    for (const operacao of ["capturar", "ler", "focar", "devolver", "fechar", "liberar", "abrir", "clicar-ponto", "digitar"]) {
      const opcoes = operacao === "abrir" ? { url } : operacao === "clicar-ponto" ? quadros[0] : {};
      if (operacao === "digitar") opcoes.texto = "incorreto";
      await assert.rejects(chamar(conversa, operacao, { aba: abas[0].aba, ...opcoes }), /outra conversa/i);
    }
  }

  // Cada uma das oito capturas deve continuar utilizável mesmo após as ações das demais conversas.
  await Promise.all(abas.map(({ agir }, indice) => agir("clicar-ponto", quadros[indice])));
  assert.equal(await ativa(), inicial);
  for (const [indice, { pagina, visual }] of abas.entries()) {
    const botao = pagina.locator("button");
    assert.equal(await botao.getAttribute("data-cliques"), "1");
    assert.equal(await botao.getAttribute("data-pedido"), "Pedido " + indice);
    assert(await visual.locator("#indicador").isVisible());
    assert(await visual.locator(".seta").isVisible());
    const posicao = await visual.locator("#ponteiro").evaluate(el => el.getBoundingClientRect().x);
    const caixa = await botao.boundingBox();
    assert(Math.abs(posicao - (caixa.x + caixa.width / 2)) < 2);
  }

  await Promise.all(abas.map(async ({ agir, pagina }, indice) => {
    const texto = "Conferido " + indice;
    const editada = await agir("digitar", { texto, ler: true, formulario: true });
    assert.equal(editada.controles.find(campo => campo.emFoco)?.valor, texto);
    assert.equal(await pagina.locator("input").inputValue(), texto);
  }));
  assert.equal(await ativa(), inicial);

  await verificarPainel(contexto, origem, abas, tarefa, chamar);
  assert.equal((await abas[1].agir("fechar")).fechada, true);
  const lista = await chamar(conversas[0], "abas");
  assert(!lista.abas.some(item => item.aba === abas[1].aba));
  const devolvida = lista.abas.find(item => item.aba === abas[0].aba);
  assert(!devolvida.ocupada && !devolvida.controlada && !devolvida.abertaPeloAbaqui);
  for (const { visual, agir } of abas.slice(2)) {
    assert(await visual.locator("#indicador").isVisible());
    assert((await agir("ler")).leitura);
  }
  assert((await abas[2].agir("focar")).ativa);
  assert.equal(await ativa(), abas[2].aba);
  const extra = await cli(conversas[2], "abrir", "--conversa", conversas[0], "--url", url, "--ativar", "--ler");
  assert(extra.ativa && extra.aba === await ativa());
  assert((await chamar(conversas[0], "fechar", { aba: extra.aba })).fechada);
  await Promise.all(abas.slice(2).map(async ({ agir }) => assert((await agir("liberar")).fechada)));
  assert(!abas[0].pagina.isClosed());
  console.log(nome + " · quatro conversas, oito abas simultâneas, capturas, cliques, digitação, painel e isolamento verificados.");
}
