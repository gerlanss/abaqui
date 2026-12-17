import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// O primeiro pedido de imagem falha. A segunda tentativa usa o navegador
// de verdade. As capturas seguintes falham imediatamente, inclusive na repetição.
async function simularFalhas(worker, aba, verificar, { expirar = true } = {}) {
  const falhas = await worker.evaluateHandle(({ id, expirar }) => {
    const enviar = chrome.debugger.sendCommand;
    let pedidos = 0;
    chrome.debugger.sendCommand = function (alvo, metodo, dados) {
      if (alvo.tabId === id && metodo === "Page.captureScreenshot") {
        pedidos++;
        if (pedidos === 1 && expirar) return new Promise(() => {});
        if (pedidos !== 2) return Promise.reject(new Error("Unable to capture screenshot"));
      }
      return enviar.call(this, alvo, metodo, dados);
    };
    return {
      get pedidos() { return pedidos; },
      restaurar() { chrome.debugger.sendCommand = enviar; }
    };
  }, { id: aba, expirar });
  try {
    return await verificar(() => falhas.evaluate(simulacao => simulacao.pedidos));
  } finally {
    await falhas.evaluate(simulacao => simulacao.restaurar());
    await falhas.dispose();
  }
}

function conferirPagina(resultado, estavel = true) {
  assert(resultado.pagina, resultado.erroLeitura ?? resultado.erroCaptura ?? "Faltou o estado da página.");
  assert.equal(resultado.pagina.carregada, true);
  assert.equal(resultado.pagina.estavel, estavel);
  assert(Number.isFinite(resultado.pagina.esperaMs) && resultado.pagina.esperaMs >= 0);
}

async function testarCliqueComCaptura({ pagina, worker, aba, chamar, naAbaCLI, ativa, frente }) {
  const caixa = pagina.locator("#revisado");
  const anterior = await chamar("capturar", { aba });
  const { x, y } = await caixa.evaluate((elemento, { largura, altura }) => {
    const r = elemento.getBoundingClientRect();
    return {
      x: Math.floor((r.x + r.width / 2) * largura / innerWidth),
      y: Math.floor((r.y + r.height / 2) * altura / innerHeight)
    };
  }, { largura: anterior.largura, altura: anterior.altura });

  // Só a nova imagem pode ser repetida. O clique consome a captura original.
  const clique = await simularFalhas(worker, aba, async pedidos => {
    const resposta = await naAbaCLI("clicar-ponto", "--captura", anterior.captura,
      "--x", String(x), "--y", String(y), "--ler", "--formulario", "--capturar");
    assert(resposta.executada && resposta.leitura);
    assert.equal(resposta.controles.find(item => item.rotulo === "Revisado").marcado, true);
    assert.equal(await caixa.getAttribute("data-cliques"), "1");
    assert.equal(resposta.erroCaptura, undefined);
    assert.equal(await pedidos(), 2);
    return resposta;
  }, { expirar: false });
  assert.equal(clique.quadro.tentativas, 2);
  assert.equal(clique.quadro.motivoNovaTentativa, "erroNavegador");
  assert(Number.isFinite(clique.quadro.duracaoMs) && clique.quadro.duracaoMs >= 0);
  assert(clique.quadro.captura && clique.quadro.captura !== anterior.captura);
  const jpeg = await readFile(clique.quadro.arquivo);
  assert.deepEqual([...jpeg.subarray(0, 3)], [0xff, 0xd8, 0xff]);
  assert.equal(await ativa(), frente);

  await assert.rejects(chamar("clicar-ponto", { aba, captura: anterior.captura, x, y }), /Capture essa aba novamente/i);
  await assert.rejects(chamar("capturar", { aba, captura: anterior.captura }), /sequência.*interrompida/i);
  const seguinte = await chamar("capturar", { aba, captura: clique.quadro.captura });
  assert.notEqual(seguinte.captura, clique.quadro.captura);
  assert.match(seguinte.imagem, /^\/9j\//);
  assert.equal(await caixa.getAttribute("data-cliques"), "1");
  assert(await caixa.isChecked());
  assert.equal(await ativa(), frente);
}

async function testarCampos(pagina, aba, chamar, lerCLI) {
  await pagina.evaluate(() => {
    // Todos os campos solicitados aparecem só depois do primeiro lote de controles.
    const extras = Array.from({ length: 37 }, (_, indice) =>
      '<input aria-label="Contato ' + indice + '" value="restrito-contato">');
    document.body.insertAdjacentHTML("afterbegin", extras.join("") +
      '<input type="password" aria-label="Senha" value="restrito-senha">' +
      '<input id="liquido" aria-label="Total líquido" value="restrito-liquido">');
    document.body.insertAdjacentHTML("beforeend", `
      <input aria-label="Duração" type="number" value="7">
      <label>Saldo<output>restrito-saldo</output></label>
      <section><output id="cotacao">restrito-cotacao</output><output>restrito-anonimo</output></section>`);
  });

  const primeira = await lerCLI("--listar-campos");
  assert.equal(primeira.controles.length, 36);
  assert(primeira.cortes.controles && primeira.continuar);
  const ultima = await lerCLI("--continuar", primeira.continuar);
  assert(!ultima.continuar);
  const lista = primeira.controles.concat(ultima.controles);
  assert(lista.some(item => item.rotulo === "Total" && item.somenteLeitura));
  assert(!lista.some(item => "valor" in item || ["Senha", "Conferir"].includes(item.rotulo)));
  assert(!JSON.stringify([primeira, ultima]).includes("restrito-"));
  const saidas = lista.filter(item => item.campo === "output");
  assert.deepEqual(saidas.map(item => item.rotulo), ["Saldo", "cotacao"]);
  assert(saidas.every(item => item.somenteLeitura));
  const valores = await lerCLI("--campo", "Saldo", "--campo", "cotacao");
  assert.deepEqual(valores.controles.map(item => [item.rotulo, item.valor]), [
    ["Saldo", "restrito-saldo"], ["cotacao", "restrito-cotacao"]
  ]);

  const parcial = await lerCLI("--campo", "  SUA   oferta ", "--campo", "duracao",
    "--campo", "Ausente", "--campo", "Senha");
  assert.deepEqual(parcial.controles.map(item => item.rotulo), ["Sua oferta", "Duração"]);
  assert(parcial.camposAusentes.includes("Ausente"));
  assert(!JSON.stringify(parcial).includes("restrito-"));

  // Uma atualização em "Total líquido" não deve interferir na leitura exata de "Total".
  const intervalo = await pagina.evaluate(() => {
    const liquido = document.querySelector("#liquido");
    let valor = 0;
    return setInterval(() => { liquido.value = "restrito-" + ++valor; }, 50);
  });
  try {
    const filtrada = await lerCLI("--campo", "Sua oferta", "--campo", "Total", "--campo", "Duração");
    conferirPagina(filtrada);
    assert(filtrada.pagina.formularioEstavel && !filtrada.continuar);
    assert.deepEqual(filtrada.controles.map(item => [item.rotulo, item.valor]), [
      ["Sua oferta", "180,00"], ["Total", "200,00"], ["Duração", "7"]
    ]);
    const editada = await chamar("preencher", {
      aba, leitura: filtrada.leitura, controle: filtrada.controles[0].id,
      texto: "123,45", ler: true, campos: ["Sua oferta", "Total"]
    });
    conferirPagina(editada);
    assert(editada.executada && editada.pagina.formularioEstavel);
    assert.deepEqual(editada.controles.map(item => [item.rotulo, item.valor]), [
      ["Sua oferta", "123,45"], ["Total", "137,17"]
    ]);
    assert(!JSON.stringify([filtrada, editada]).includes("restrito-"));
    assert.notEqual(await pagina.locator("#liquido").inputValue(), "restrito-liquido");
  } finally {
    await pagina.evaluate(id => clearInterval(id), intervalo);
  }
}

export async function testarEstabilidade({ nome, contexto, origem, url, executar, executarCLI }) {
  const worker = contexto.serviceWorkers().find(item => item.url().startsWith(origem + "/"));
  const ativa = () => worker.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].id);
  const frente = await ativa();
  const conversa = "Estabilidade";
  const chamar = (operacao, opcoes) => executar(operacao, { navegador: nome, conversa, ...opcoes });
  const [pagina, criada] = await Promise.all([
    contexto.waitForEvent("page"),
    chamar("abrir", { url, ler: true })
  ]);
  const { aba } = criada;
  assert(criada.leitura && !criada.ativa);

  // Intercepte a navegação numa aba já conhecida pelo Playwright.
  const endereco = url + "?teste=estabilidade";
  const imagem = url + "?teste=recurso-pendente";
  const recurso = Promise.withResolvers();
  await pagina.route(imagem, async rota => {
    await recurso.promise;
    await rota.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>' });
  }, { times: 1 });
  await pagina.route(endereco, rota => rota.fulfill({
    contentType: "text/html; charset=utf-8",
    body: `<!doctype html><title>Estabilidade</title>
      <img src="${imagem}" alt="">
      <p id="estado">Carregando lista</p>
      <label>Sua oferta<input type="tel" id="oferta" value="90,00"></label>
      <label>Total<input type="tel" id="total" value="100,00" readonly></label>
      <button type="button">Conferir</button><output>0</output>
      <label>Revisado<input id="revisado" type="checkbox" data-cliques="0"></label>
      <script>
        const caixa = document.querySelector("#revisado");
        caixa.onclick = () => { caixa.dataset.cliques = String(Number(caixa.dataset.cliques) + 1); };
        window.addEventListener("load", () => {
          setTimeout(() => { document.querySelector("#estado").textContent = "Lista atualizada"; }, 200);
        });
        const oferta = document.querySelector("#oferta");
        oferta.onblur = () => {
          // O recálculo muda a propriedade value sem emitir eventos ou alterar atributos.
          setTimeout(() => {
            const valor = Number(oferta.value.replace(",", "."));
            document.querySelector("#total").value = (valor / 0.9).toFixed(2).replace(".", ",");
          }, 450);
        };
        document.querySelector("button").onclick = () => {
          const saida = document.querySelector("output");
          saida.value = String(Number(saida.value) + 1);
        };
      </script>`
  }), { times: 1 });

  const inicio = await chamar("abrir", { aba, url: endereco, ler: true, capturar: true })
    .finally(() => recurso.resolve());
  assert.equal(inicio.aba, aba);
  assert.match(inicio.erroLeitura, /carregando|carregamento/i);
  assert.equal(inicio.erroCaptura, inicio.erroLeitura);
  assert(!inicio.leitura && !inicio.quadro);

  const leitura = await chamar("ler", { aba, conteudo: true });
  conferirPagina(leitura);
  assert.match(leitura.texto, /Lista atualizada/);
  assert(!leitura.texto.includes("Carregando lista"));
  const controle = (resultado, rotulo) => resultado.controles.find(item => item.rotulo === rotulo);
  const edicao = await chamar("preencher", {
    aba, leitura: leitura.leitura, controle: controle(leitura, "Sua oferta").id,
    texto: "123,45", ler: true, formulario: true
  });
  assert(edicao.executada);
  conferirPagina(edicao);
  assert.equal(edicao.pagina.formularioEstavel, true);
  assert.equal(controle(edicao, "Sua oferta").valor, "123,45");
  assert.equal(controle(edicao, "Total").valor, "137,17");
  assert.equal(controle(edicao, "Total").somenteLeitura, true);
  assert.equal(await pagina.locator("#total").getAttribute("value"), "100,00");

  await simularFalhas(worker, aba, async pedidos => {
    const quadro = await chamar("capturar", { aba });
    conferirPagina(quadro);
    assert.equal(quadro.tentativas, 2);
    assert.equal(quadro.motivoNovaTentativa, "timeout");
    assert.equal(await pedidos(), 2);
    assert.match(quadro.imagem, /^\/9j\//);
    assert.equal(await ativa(), frente);

    const clique = await chamar("clicar", {
      aba, leitura: edicao.leitura, controle: controle(edicao, "Conferir").id, ler: true, capturar: true
    });
    assert(clique.executada && clique.leitura && !clique.quadro);
    assert.match(clique.erroCaptura, /2 tentativas/);
    assert.equal(await pedidos(), 4);
    assert.equal(await pagina.locator("output").innerText(), "1");
    assert.equal(await ativa(), frente);
  });

  const naAbaCLI = (operacao, ...args) => executarCLI(operacao, "--aba", String(aba), "--conversa", conversa,
    "--navegador", nome, ...args);
  await testarCliqueComCaptura({ pagina, worker, aba, chamar, naAbaCLI, ativa, frente });
  const lerCLI = (...args) => naAbaCLI("ler", ...args);
  const explicita = await lerCLI("--estavel-ms", "600");
  conferirPagina(explicita);
  assert(explicita.pagina.esperaMs >= 600);
  assert(!explicita.controles.some(item => "valor" in item));

  // Alguns sites mantêm o formulário ocupado até a resposta do servidor.
  await pagina.evaluate(() => {
    const oferta = document.querySelector("#oferta");
    const recalcular = oferta.onblur;
    oferta.onblur = () => {
      oferta.onblur = recalcular;
      document.body.setAttribute("aria-busy", "true");
      setTimeout(() => {
        document.querySelector("#total").value = "200,00";
        document.body.removeAttribute("aria-busy");
      }, 1000);
    };
  });
  const tardia = await chamar("preencher", {
    aba, leitura: explicita.leitura, controle: controle(explicita, "Sua oferta").id,
    texto: "180,00", ler: true, formulario: true
  });
  conferirPagina(tardia);
  assert(tardia.pagina.formularioEstavel && tardia.pagina.esperaMs >= 1000);
  assert.equal(controle(tardia, "Total").valor, "200,00");

  await testarCampos(pagina, aba, chamar, lerCLI);

  // As alterações contínuas não devem bloquear a resposta nem parecer estáveis.
  await pagina.evaluate(() => {
    const total = document.querySelector("#total");
    let valor = 0;
    setInterval(() => { total.value = String(++valor); }, 50);
  });
  const variando = await chamar("ler", { aba, formulario: true });
  assert(variando.leitura);
  conferirPagina(variando, false);
  assert.equal(variando.pagina.formularioEstavel, false);
  assert(variando.pagina.aviso);
  assert((await chamar("liberar", { aba })).fechada);
  assert.equal(await ativa(), frente);
  console.log(nome + " · carregamento, estabilidade, filtro de campos, recálculo e recuperação de captura sem repetir cliques verificados.");
}
