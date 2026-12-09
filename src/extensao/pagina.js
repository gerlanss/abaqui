// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Lê texto visível e atua no documento principal do Chrome.
// Esta função roda no mundo isolado do Chrome, no documento principal.
export async function interagirPagina(comando) {
  if (location.origin !== comando.origem) throw new Error("O endereço da aba mudou.");
  const chave = "__abaquiObservacao";
  const controlesNativos = "button, input, textarea, select, a[href]";
  const papeisClicaveis = ["button", "tab", "checkbox", "radio", "switch", "option", "menuitem", "menuitemcheckbox", "menuitemradio"]
    .map(papel => `[role~="${papel}"]`).join(", ");
  const seletorControles = controlesNativos + ", [contenteditable], " + papeisClicaveis;
  const compactar = (texto, limite) => (texto ?? "").replace(/\s+/g, " ").trim().slice(0, limite);
  const compactarRotulo = texto => compactar(texto, 100);
  const visivel = elemento => elemento instanceof HTMLElement &&
    !elemento.closest("[hidden], [inert], [aria-hidden='true']") &&
    elemento.getClientRects().length > 0 && getComputedStyle(elemento).visibility === "visible";

  function enderecoLocal(endereco) {
    const url = new URL(endereco, location.href);
    return url.origin === location.origin && !url.username && !url.password ? url.href : null;
  }

  function descrever(elemento) {
    if (!visivel(elemento) || elemento.matches(":disabled") || elemento.closest("[aria-disabled='true']")) return null;
    const papelClicavel = elemento.matches(papeisClicaveis);
    const editor = elemento.hasAttribute("contenteditable") && elemento.isContentEditable &&
      !elemento.parentElement?.isContentEditable;
    const campoNativo = elemento.matches("input, textarea");
    const referencias = (elemento.getAttribute("aria-labelledby") ?? "").trim();
    const rotuloReferenciado = referencias && referencias.split(/\s+/)
      .map(id => document.getElementById(id))
      .filter(label => label && !label.isContentEditable)
      .map(label => label.textContent).join(" ");
    const rotulo = compactarRotulo(rotuloReferenciado) ||
      compactarRotulo(elemento.getAttribute("aria-label")) ||
      compactarRotulo(Array.from(elemento.labels ?? [], label => label.innerText).join(" ")) ||
      compactarRotulo(elemento.getAttribute("aria-placeholder")) ||
      (campoNativo && compactarRotulo(elemento.placeholder)) ||
      (!campoNativo && !elemento.isContentEditable && compactarRotulo(elemento.innerText)) ||
      compactarRotulo(elemento.title) || (editor && "Campo de texto editável");
    if (!rotulo) return null;

    if (elemento instanceof HTMLAnchorElement && elemento.hasAttribute("href")) {
      const alvo = elemento.target || (papelClicavel && document.querySelector("base[target]")?.target);
      if (elemento.hasAttribute("download") || (alvo && alvo !== "_self")) return null;
      const destino = enderecoLocal(elemento.href);
      return destino ? { tipo: papelClicavel ? "clicar" : "abrir", rotulo, destino } : null;
    }
    if (elemento instanceof HTMLSelectElement) {
      if (elemento.multiple) return null;
      const opcoes = Array.from(elemento.options).slice(0, 20)
        .map((opcao, id) => ({ id, rotulo: compactar(opcao.label, 80), desativada: opcao.matches(":disabled") }))
        .filter(opcao => !opcao.desativada && opcao.rotulo)
        .map(({ id, rotulo }) => ({ id, rotulo }));
      return opcoes.length ? { tipo: "selecionar", rotulo, opcoes, atual: elemento.selectedIndex } : null;
    }
    if (elemento instanceof HTMLInputElement || elemento instanceof HTMLTextAreaElement) {
      const preenchivel = elemento instanceof HTMLTextAreaElement || ["text", "search", "email"].includes(elemento.type);
      const sensivel = /(?:password|one-time-code|cc-)/i.test(elemento.autocomplete);
      return preenchivel && !sensivel && !elemento.readOnly ? { tipo: "preencher", rotulo } : null;
    }
    if (editor) {
      const sensivel = /(?:password|one-time-code|cc-)/i.test(elemento.getAttribute("autocomplete") ?? "");
      return !sensivel && !elemento.closest("[aria-readonly='true']") ? { tipo: "preencher", rotulo } : null;
    }
    if (elemento instanceof HTMLButtonElement && elemento.form && elemento.type === "submit") {
      const alvo = elemento.getAttribute("formtarget") ?? elemento.form.target;
      const destino = enderecoLocal(elemento.getAttribute("formaction") ?? elemento.form.action);
      if (!destino || (alvo && alvo !== "_self")) return null;
      return { tipo: "clicar", rotulo, destino };
    }
    if (elemento instanceof HTMLButtonElement || (papelClicavel && !elemento.closest(controlesNativos + ", label"))) {
      return { tipo: "clicar", rotulo };
    }
    return null;
  }


  const chaveInterface = "__abaquiInterfaceControle";
  const idInterface = "abaqui-controle-visual";
  const chavePaineis = "__abaquiPaineis";

  function descreverPainel(elemento, id) {
    if (!(elemento instanceof HTMLElement) || elemento === document.scrollingElement ||
        elemento.clientHeight === 0 || elemento.scrollHeight <= elemento.clientHeight || !visivel(elemento) ||
        !["auto", "scroll", "overlay"].includes(getComputedStyle(elemento).overflowY)) return null;

    const rotuloReferenciado = (elemento.getAttribute("aria-labelledby") ?? "").split(/\s+/)
      .map(idRotulo => document.getElementById(idRotulo)?.textContent ?? "").join(" ").trim();
    const rotulo = compactar(rotuloReferenciado || elemento.getAttribute("aria-label") || elemento.title, 100) ||
      "Painel " + id;
    const caixa = elemento.getBoundingClientRect();
    const x = Math.max(0, Math.floor(caixa.left));
    const y = Math.max(0, Math.floor(caixa.top));
    const largura = Math.min(innerWidth, Math.ceil(caixa.right)) - x;
    const altura = Math.min(innerHeight, Math.ceil(caixa.bottom)) - y;
    return {
      id, rotulo, topo: elemento.scrollTop, alturaVisivel: elemento.clientHeight, alturaTotal: elemento.scrollHeight,
      area: largura > 0 && altura > 0 ? { x, y, largura, altura } : null
    };
  }

  function interfacesNaPagina() {
    return Array.from(document.querySelectorAll("#" + idInterface))
      .filter(host => host.shadowRoot?.getElementById("ponteiro") && host.shadowRoot.getElementById("indicador"));
  }

  function removerInterface() {
    const visual = globalThis[chaveInterface];
    if (visual) {
      clearTimeout(visual.retirarDestaque);
      visual.hospedeiro.remove();
      delete globalThis[chaveInterface];
    }
    for (const host of interfacesNaPagina()) host.remove();
  }

  function interfaceDaPagina() {
    const existente = globalThis[chaveInterface];
    if (existente?.hospedeiro.isConnected) return existente;

    // A página pode conservar elementos da extensão após uma recarga.
    removerInterface();

    const hospedeiro = document.createElement("div");
    hospedeiro.id = idInterface;
    const raiz = hospedeiro.attachShadow({ mode: "open" });
    const estilo = new CSSStyleSheet();
    estilo.replaceSync([
      ":host{all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important}",
      "[hidden]{display:none!important}",
      "#indicador{position:fixed;right:14px;bottom:14px;display:flex;align-items:center;gap:7px;padding:5px 9px;border:1px solid #215c4a;border-radius:999px;background:#113e32;color:#f5fffb;box-shadow:0 2px 8px #092a2150;font:600 12px/1.4 system-ui,sans-serif;pointer-events:none}",
      "#indicador::before{content:'';width:7px;height:7px;border-radius:50%;background:#8ff1ca}",
      "#ponteiro{position:fixed;left:clamp(3px,var(--x,min(96px,24vw)),calc(100% - 3px));top:clamp(3px,var(--y,min(96px,24vh)),calc(100% - 3px));width:0;height:0;pointer-events:none}",
      "#ponteiro::before{content:'';position:absolute;inset:-11px;border:2px solid #00865c;border-radius:50%;background:#8dfcc93d;box-shadow:0 0 0 2px white;opacity:0;transform:scale(.75);transition:opacity .14s,transform .14s}",
      "#ponteiro[data-alvo]::before{opacity:1;transform:scale(1)}",
      ".seta{position:absolute;left:-2px;top:-2px;width:26px;height:32px;filter:drop-shadow(0 1px 1px #041e15) drop-shadow(0 0 1px #041e15)}",
      ".seta::before,.seta::after{content:'';position:absolute;inset:0;clip-path:polygon(0 0,100% 60%,61% 65%,78% 91%,58% 100%,39% 71%,6% 94%)}",
      ".seta::before{background:white}",
      ".seta::after{inset:3px;background:#007552}"
    ].join("\n"));
    raiz.adoptedStyleSheets = [estilo];

    const indicador = document.createElement("div");
    indicador.id = "indicador";
    indicador.textContent = "Abaqui";
    indicador.setAttribute("role", "status");
    indicador.setAttribute("aria-label", "Abaqui está controlando esta aba");
    indicador.hidden = true;
    const ponteiro = document.createElement("div");
    ponteiro.id = "ponteiro";
    ponteiro.setAttribute("aria-hidden", "true");
    ponteiro.hidden = true;
    const seta = document.createElement("span");
    seta.className = "seta";
    ponteiro.append(seta);

    raiz.append(indicador, ponteiro);
    document.documentElement.append(hospedeiro);
    const visual = { hospedeiro, indicador, ponteiro, movimentado: false, retirarDestaque: undefined };
    globalThis[chaveInterface] = visual;
    return visual;
  }

  function posicionar(ponteiro, { x, y }) {
    ponteiro.style.setProperty("--x", x + "px");
    ponteiro.style.setProperty("--y", y + "px");
  }

  function centroVisivel(elemento) {
    elemento.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    const caixa = elemento.getBoundingClientRect();
    const { clientWidth: largura, clientHeight: altura } = document.documentElement;
    return {
      x: Math.max(3, Math.min(largura - 3, (Math.max(0, caixa.left) + Math.min(largura, caixa.right)) / 2)),
      y: Math.max(3, Math.min(altura - 3, (Math.max(0, caixa.top) + Math.min(altura, caixa.bottom)) / 2))
    };
  }

  async function moverPonteiro(posicao) {
    const visual = interfaceDaPagina();
    const { ponteiro } = visual;
    clearTimeout(visual.retirarDestaque);
    ponteiro.hidden = false;
    ponteiro.removeAttribute("data-alvo");

    const { left, top } = getComputedStyle(ponteiro);
    const distancia = Math.hypot(posicao.x - parseFloat(left), posicao.y - parseFloat(top));
    for (const anterior of ponteiro.getAnimations()) anterior.cancel();
    if (!document.hidden && distancia > 1) {
      const movimento = ponteiro.animate([
        { left, top },
        { left: posicao.x + "px", top: posicao.y + "px" }
      ], {
        duration: Math.min(860, 410 + distancia * 0.55),
        easing: "cubic-bezier(.36,.05,.24,1)",
        fill: "forwards"
      });
      const concluirAoOcultar = () => {
        if (document.hidden && movimento.playState === "running") movimento.finish();
      };
      document.addEventListener("visibilitychange", concluirAoOcultar);
      try {
        await movimento.finished;
      } finally {
        document.removeEventListener("visibilitychange", concluirAoOcultar);
      }
      posicionar(ponteiro, posicao);
      movimento.cancel();
    } else {
      posicionar(ponteiro, posicao);
    }

    visual.movimentado = true;
    ponteiro.setAttribute("data-alvo", "");
    visual.retirarDestaque = setTimeout(() => {
      ponteiro.removeAttribute("data-alvo");
      if (visual.indicador.hidden) ponteiro.hidden = true;
    }, 640);
    if (!document.hidden) await new Promise(resolve => setTimeout(resolve, 140));
    return posicao;
  }

  if (comando.tipo === "indicador") {
    if (comando.ativo) {
      const visual = interfaceDaPagina();
      if (comando.posicao && !visual.movimentado) posicionar(visual.ponteiro, comando.posicao);
      visual.indicador.hidden = false;
      visual.ponteiro.hidden = false;
    } else {
      removerInterface();
    }
    return { executada: true, indicada: interfacesNaPagina().length > 0 };
  }

  if (comando.tipo === "vista") {
    return {
      url: location.href, largura: innerWidth, altura: innerHeight, x: scrollX, y: scrollY,
      pixelsPorUnidade: devicePixelRatio, escala: visualViewport?.scale ?? 1
    };
  }

  if (comando.tipo === "apontar") {
    return { posicaoPonteiro: await moverPonteiro(comando.ponto) };
  }

  if (comando.tipo === "paineis") {
    const itens = new Map();
    let total = 0;
    for (const elemento of document.querySelectorAll("*")) {
      const painel = descreverPainel(elemento, total + 1);
      if (!painel) continue;
      total++;
      if (itens.size < comando.limites.paineis) itens.set(painel.id, { elemento, painel });
    }
    globalThis[chavePaineis] = { lista: comando.lista, url: location.href, itens };
    return { total, paineis: Array.from(itens.values(), ({ painel }) => painel) };
  }

  if (comando.tipo === "rolar") {
    if (comando.painel !== undefined) {
      const anterior = globalThis[chavePaineis];
      const alvo = anterior?.itens.get(comando.painel);
      if (!alvo?.elemento.isConnected || anterior.lista !== comando.lista || anterior.url !== location.href) {
        throw new Error("O painel mudou. Liste os painéis da aba novamente.");
      }
      const { elemento, painel } = alvo;
      const atual = descreverPainel(elemento, painel.id);
      if (!atual || atual.rotulo !== painel.rotulo) throw new Error("O painel mudou. Liste os painéis da aba novamente.");
      elemento.scrollBy({ top: comando.pixels, behavior: "instant" });
      return { executada: true, painel: painel.id, topo: elemento.scrollTop, deslocamento: elemento.scrollTop - atual.topo };
    }
    window.scrollBy({ top: comando.pixels, behavior: "instant" });
    return { executada: true };
  }

  function textoLegivel(no) {
    const pai = no.parentElement;
    return pai && !pai.closest("input, textarea, select, [contenteditable], script, style, noscript") && visivel(pai);
  }

  function lerTexto(cursor, limite) {
    let conteudo = "";
    if (!cursor) return { conteudo, cortado: false };
    if (cursor.inicio < cursor.trecho.length &&
        (!document.body.contains(cursor.no) || !textoLegivel(cursor.no) || cursor.no.nodeValue !== cursor.valor)) {
      throw new Error("O trecho pendente mudou. Comece uma leitura nova.");
    }

    let examinados = 0;
    while (true) {
      if (cursor.inicio === cursor.trecho.length) {
        const no = cursor.nos.nextNode();
        if (!no) return { conteudo, cortado: false };
        if (examinados >= 10000) {
          cursor.nos.previousNode();
          return { conteudo, cortado: true };
        }
        examinados++;
        if (!textoLegivel(no)) continue;
        const valor = no.nodeValue;
        const trecho = compactar(valor);
        if (!trecho) continue;
        cursor.no = no;
        cursor.valor = valor;
        cursor.trecho = cursor.separador + trecho;
        cursor.inicio = 0;
        cursor.separador = "\n";
      }

      let fim = Math.min(cursor.inicio + limite - conteudo.length, cursor.trecho.length);
      if (fim === cursor.inicio) return { conteudo, cortado: true };
      if (fim < cursor.trecho.length && cursor.trecho.codePointAt(fim - 1) > 0xFFFF) fim--;
      conteudo += cursor.trecho.slice(cursor.inicio, fim);
      cursor.inicio = fim;
      if (fim < cursor.trecho.length) return { conteudo, cortado: true };
    }
  }

  if (comando.tipo === "ler") {
    if (!document.body) throw new Error("A página ainda está carregando.");
    const anterior = globalThis[chave];
    let cursor;
    if (comando.continuar !== undefined) {
      if (anterior?.numero !== comando.continuar || anterior.url !== location.href ||
          anterior.cursor?.corpo !== document.body) {
        throw new Error("A página mudou. Comece uma leitura nova.");
      }
      cursor = anterior.cursor;
    } else {
      cursor = {
        corpo: document.body,
        elementos: document.querySelectorAll(seletorControles),
        indice: 0,
        texto: comando.conteudo ? {
          nos: document.createNodeIterator(document.body, NodeFilter.SHOW_TEXT),
          trecho: "", inicio: 0, separador: ""
        } : null
      };
    }

    const texto = comando.conteudo ? lerTexto(cursor.texto, comando.limites.texto) : null;
    if (!texto?.cortado) cursor.texto = null;
    const itens = new Map();
    while (cursor.elementos && cursor.indice < cursor.elementos.length) {
      const elemento = cursor.elementos[cursor.indice];
      const descricao = elemento.getRootNode() === document && descrever(elemento);
      if (descricao && itens.size >= comando.limites.controles) break;
      cursor.indice++;
      if (descricao) itens.set(itens.size + 1, { elemento, descricao });
    }
    if (cursor.indice === cursor.elementos?.length) cursor.elementos = null;
    const cortes = { controles: cursor.elementos !== null };
    if (texto) cortes.texto = texto.cortado;

    const numero = (anterior?.numero ?? 0) + 1;
    globalThis[chave] = { numero, itens, url: location.href, cursor: cortes.controles || cortes.texto ? cursor : null };
    return {
      numero,
      cortes,
      ...(texto && { texto: texto.conteudo }),
      controles: Array.from(itens, ([id, { descricao }]) => ({ id, ...descricao }))
    };
  }

  const anterior = globalThis[chave];
  const alvo = anterior?.itens.get(comando.alvo);
  if (!alvo || anterior.numero !== comando.numero || anterior.url !== location.href || alvo.elemento.getRootNode() !== document) {
    throw new Error("A página mudou. Revise o alvo antes de tentar novamente.");
  }
  const { elemento, descricao } = alvo;
  if (comando.tipo !== descricao.tipo || JSON.stringify(descrever(elemento)) !== JSON.stringify(descricao)) {
    throw new Error("O controle ou o destino mudou desde a leitura.");
  }

  if (comando.tipo === "selecionar" && !descricao.opcoes.some(opcao => opcao.id === comando.opcao)) {
    throw new Error("Opção inválida.");
  }
  if (comando.tipo === "preencher" &&
      (typeof comando.texto !== "string" || comando.texto.length > comando.limites.digitacao)) {
    throw new Error("O texto ultrapassa o limite de preenchimento.");
  }

  const posicaoPonteiro = await moverPonteiro(centroVisivel(elemento));
  if (globalThis[chave] !== anterior || elemento.getRootNode() !== document || anterior.url !== location.href ||
      JSON.stringify(descrever(elemento)) !== JSON.stringify(descricao)) {
    throw new Error("O alvo mudou antes da ação. Observe a aba novamente.");
  }

  if (comando.tipo === "clicar") {
    elemento.click();
  } else if (comando.tipo === "abrir") {
    setTimeout(() => location.assign(descricao.destino), 0);
  } else if (comando.tipo === "selecionar") {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "selectedIndex").set;
    setter.call(elemento, comando.opcao);
    elemento.dispatchEvent(new Event("input", { bubbles: true }));
    elemento.dispatchEvent(new Event("change", { bubbles: true }));
  } else if (comando.tipo === "preencher") {
    if (elemento instanceof HTMLInputElement || elemento instanceof HTMLTextAreaElement) {
      const classe = elemento instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
      Object.getOwnPropertyDescriptor(classe.prototype, "value").set.call(elemento, comando.texto);
      elemento.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
      elemento.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      elemento.focus({ preventScroll: true });
      if (document.activeElement !== elemento || anterior.url !== location.href ||
          JSON.stringify(descrever(elemento)) !== JSON.stringify(descricao)) {
        throw new Error("O campo editável mudou ao receber foco. Observe a aba novamente.");
      }
      const intervalo = document.createRange();
      intervalo.selectNodeContents(elemento);
      const selecao = document.getSelection();
      selecao.removeAllRanges();
      selecao.addRange(intervalo);
      // A edição nativa insere texto literal e notifica os editores pelo evento input.
      if (!document.execCommand(comando.texto ? "insertText" : "delete", false, comando.texto)) {
        throw new Error("O navegador não conseguiu preencher o campo editável.");
      }
    }
  } else {
    throw new Error("Ação desconhecida.");
  }
  anterior.itens.delete(comando.alvo);
  anterior.cursor = null;
  return { executada: true, posicaoPonteiro };
}
