import assert from "node:assert/strict";

export async function testarFormularios(principal, executar, aba) {
  await principal.evaluate(() => {
    document.body.innerHTML = `
      <label>Preço<input id="preco" type="number" value="23.50" min="1" max="5000" step="0.01"><span hidden>segredo</span></label>
      <input name="prazo" type="number" min="1" step="1" value="7">
      <input id="mascara" type="tel" inputmode="decimal" value="R$ 100">
      <input type="number" value="50">
      <label><input type="checkbox" checked>Disponível</label>
      <label><input type="radio" name="moeda" value="BRL">Real</label>
      <div role="checkbox" aria-checked="mixed">Todas</div>
      <label>Plano<select><option>A</option><option selected value="b">B</option></select></label>
      <fieldset disabled><input aria-label="Total" type="number" value="200"></fieldset>
      <textarea readonly aria-label="Resumo">Valor fechado</textarea>
      <div contenteditable="true" aria-label="Proposta">Olá</div>
      <input type="password" aria-label="Senha" value="segredo">
      <input autocomplete="cc-number" aria-label="Cartão" value="segredo">
      <input autocomplete="one-time-code" aria-label="Código" value="segredo">
      <input hidden aria-label="Oculto" value="segredo">
      <input type="date" aria-label="Início" value="2026-12-10">
      <select aria-label="Canais" multiple><option selected disabled value="">Nenhum</option>
        <option selected value="site">Site</option></select>
      <label>Sua oferta<input id="oferta" type="tel" value="60,00"></label>
      <label>Oferta final<input id="final" type="tel" value="66,67"></label>
      <label>Duração estimada<input id="duracao" type="tel"></label>
      <div id="hospedeiro"></div>`;
    const oferta = document.querySelector("#oferta");
    oferta.addEventListener("blur", () => {
      const valor = Number(oferta.value.replace(",", "."));
      document.querySelector("#final").value = (valor / 0.9).toFixed(2).replace(".", ",");
    });
    const preco = document.querySelector("#preco");
    for (const evento of ["input", "change"]) {
      preco.addEventListener(evento, () => { preco.dataset[evento] = preco.value; });
    }
    const raiz = document.querySelector("#hospedeiro").attachShadow({ mode: "open" });
    raiz.innerHTML = '<input id="interno" value="ABC">';
  });

  const ler = () => executar("ler", { aba, formulario: true });
  const localizar = (leitura, rotulo) => leitura.controles.find(controle => controle.rotulo === rotulo);
  const agir = async (operacao, rotulo, opcoes) => {
    const leitura = await ler();
    return executar(operacao, { aba, leitura: leitura.leitura, controle: localizar(leitura, rotulo).id, ...opcoes });
  };
  const comum = await executar("ler", { aba, conteudo: true });
  assert(!JSON.stringify(comum).includes("segredo"));
  assert(!comum.controles.some(controle => "valor" in controle));
  assert.equal(localizar(comum, "Preço").tipo, "preencher");
  assert.equal(localizar(comum, "prazo").campo, "number");
  assert.equal(localizar(comum, "mascara").modoEntrada, "decimal");
  assert(localizar(comum, "Campo numérico"));
  assert(!localizar(comum, "Resumo"));
  assert(!localizar(comum, "Total"));
  const formulario = await ler();
  assert(!JSON.stringify(formulario).includes("segredo"));
  for (const rotulo of ["Senha", "Cartão", "Código", "Oculto"]) assert(!localizar(formulario, rotulo));
  const preco = localizar(formulario, "Preço");
  assert.deepEqual([preco.valor, preco.min, preco.max, preco.step], ["23.50", "1", "5000", "0.01"]);
  assert.equal(localizar(formulario, "Total").desativado, true);
  assert.equal(localizar(formulario, "Resumo").somenteLeitura, true);
  assert.equal(localizar(formulario, "Resumo").valor, "Valor fechado");
  assert.equal(localizar(formulario, "Início").valor, "2026-12-10");
  assert.equal(localizar(formulario, "Proposta").valor, "Olá");
  assert.equal(localizar(formulario, "Disponível").marcado, true);
  assert.equal(localizar(formulario, "Real").marcado, false);
  assert.equal(localizar(formulario, "Todas").marcado, "mixed");
  assert.deepEqual(localizar(formulario, "Plano").selecionadas, [{ id: 1, rotulo: "B", valor: "b" }]);
  assert.deepEqual(localizar(formulario, "Canais").selecionadas, [
    { id: 0, rotulo: "Nenhum", valor: "" }, { id: 1, rotulo: "Site", valor: "site" }
  ]);
  await assert.rejects(agir("preencher", "Resumo", { texto: "Alterar" }));
  await assert.rejects(agir("preencher", "Total", { texto: "500" }));
  await agir("clicar", "Disponível");
  assert.equal(localizar(await ler(), "Disponível").marcado, false);
  await agir("preencher", "Preço", { texto: "1.234,56" });
  const campoPreco = principal.locator("#preco");
  assert.equal(await campoPreco.inputValue(), "1234.56");
  for (const evento of ["input", "change"]) assert.equal(await campoPreco.getAttribute("data-" + evento), "1234.56");
  for (const texto of ["inválido", "0", "5001", "9.9999"]) {
    await assert.rejects(agir("preencher", "Preço", { texto }), /número|passo/);
    assert.equal(await campoPreco.inputValue(), "1234.56");
  }
  await agir("preencher", "prazo", { texto: "10" });
  await assert.rejects(agir("preencher", "prazo", { texto: "1,5" }), /passo/);
  assert.equal(localizar(await ler(), "prazo").valor, "10");

  // Como no 99Freelas, a oferta final só é calculada ao sair do campo com máscara.
  const oferta = await agir("preencher", "Sua oferta", { texto: "123,45", ler: true, formulario: true });
  assert.equal(localizar(oferta, "Sua oferta").valor, "123,45");
  assert.equal(localizar(oferta, "Oferta final").valor, "137,17");
  assert(!localizar(oferta, "Sua oferta").emFoco);
  await agir("preencher", "Duração estimada", { texto: "7" });
  assert.equal(localizar(await ler(), "Duração estimada").valor, "7");

  const digitar = texto => executar("digitar", { aba, texto });
  await campoPreco.focus();
  await digitar("57,20");
  assert.equal(await campoPreco.inputValue(), "57.20");
  await assert.rejects(digitar("um"), /número/);
  assert.equal(await campoPreco.inputValue(), "57.20");
  const mascara = principal.locator("#mascara");
  await mascara.evaluate(campo => { campo.focus(); campo.setSelectionRange(3, 6); });
  await digitar("320,45");
  assert.equal(await mascara.inputValue(), "R$ 320,45");
  assert.equal(localizar(await ler(), "mascara").emFoco, true);
  await principal.locator("#interno").evaluate(campo => { campo.focus(); campo.setSelectionRange(1, 2); });
  await digitar("xyz");
  assert.equal(await principal.locator("#interno").inputValue(), "AxyzC");
  const editor = principal.locator("[contenteditable]");
  await editor.evaluate(campo => { campo.focus(); getSelection().collapse(campo.firstChild, 3); });
  await digitar(" <b>mundo</b>");
  assert.equal(await editor.innerText(), "Olá <b>mundo</b>");
  assert.equal(await editor.locator("b").count(), 0);
  for (const seletor of ["[type=password]", "[autocomplete=cc-number]", "[autocomplete=one-time-code]", "[readonly]", "[type=checkbox]"]) {
    const campo = principal.locator(seletor);
    await campo.focus();
    const valor = await campo.inputValue();
    await assert.rejects(digitar("bloqueado"), /foco|Foque/);
    assert.equal(await campo.inputValue(), valor);
  }

  await principal.evaluate(() => {
    const extras = Array.from({ length: 36 }, () => document.createElement("input"));
    extras.at(-1).value = "A".repeat(499) + "💬";
    document.body.append(...extras);
  });
  const primeira = await ler();
  const ultima = await executar("ler", { aba, continuar: primeira.continuar });
  const texto = ultima.controles.at(-1);
  assert.equal(texto.valor, "A".repeat(499));
  assert.equal(texto.valorCortado, true);
}
