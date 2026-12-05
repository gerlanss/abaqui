// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Lê texto visível e atua no documento principal do Chrome.
// Esta função roda no mundo isolado do Chrome, no documento principal.
export async function interagirPagina(comando) {
  if (location.origin !== comando.origem) throw new Error("O endereço da aba mudou.");
  const chave = "__abaquiObservacao";
  const compactar = (texto, limite) => (texto ?? "").replace(/\s+/g, " ").trim().slice(0, limite);
  const visivel = elemento => elemento instanceof HTMLElement &&
    !elemento.closest("[hidden], [inert], [aria-hidden='true']") &&
    elemento.getClientRects().length > 0 && getComputedStyle(elemento).visibility === "visible";

  function enderecoLocal(endereco) {
    const url = new URL(endereco, location.href);
    return url.origin === location.origin && !url.username && !url.password ? url.href : null;
  }

  function descrever(elemento) {
    if (!visivel(elemento) || elemento.matches(":disabled, [aria-disabled='true']")) return null;
    const rotulo = compactar(
      elemento.getAttribute("aria-label") ||
      Array.from(elemento.labels ?? [], label => label.innerText).join(" ") ||
      (elemento.matches("input, textarea") ? elemento.placeholder : elemento.innerText) ||
      elemento.title,
      100
    );
    if (!rotulo) return null;

    if (elemento instanceof HTMLAnchorElement) {
      if (elemento.hasAttribute("download") || (elemento.target && elemento.target !== "_self")) return null;
      const destino = enderecoLocal(elemento.href);
      return destino ? { tipo: "abrir", rotulo, destino } : null;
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
    if (elemento instanceof HTMLButtonElement && elemento.form && elemento.type === "submit") {
      const alvo = elemento.getAttribute("formtarget") ?? elemento.form.target;
      const destino = enderecoLocal(elemento.getAttribute("formaction") ?? elemento.form.action);
      if (!destino || (alvo && alvo !== "_self")) return null;
      return { tipo: "clicar", rotulo, destino };
    }
    return { tipo: "clicar", rotulo };
  }


  const chaveInterface = "__abaquiInterfaceControle";

  function interfaceDaPagina(criar = true) {
    const existente = globalThis[chaveInterface];
    if (existente?.hospedeiro.isConnected) return existente;

    // O navegador pode manter o elemento de uma versão anterior após recarregar a extensão.
    const anterior = document.getElementById("abaqui-controle-visual");
    if (anterior?.shadowRoot?.getElementById("ponteiro")) anterior.remove();
    if (!criar) return null;

    const hospedeiro = document.createElement("div");
    hospedeiro.id = "abaqui-controle-visual";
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

  async function moverPonteiro(elemento) {
    elemento.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    const caixa = elemento.getBoundingClientRect();
    const { clientWidth: largura, clientHeight: altura } = document.documentElement;
    const posicao = {
      x: Math.max(3, Math.min(largura - 3, (Math.max(0, caixa.left) + Math.min(largura, caixa.right)) / 2)),
      y: Math.max(3, Math.min(altura - 3, (Math.max(0, caixa.top) + Math.min(altura, caixa.bottom)) / 2))
    };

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
      await movimento.finished;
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
    const visual = interfaceDaPagina(comando.ativo);
    if (comando.ativo && visual) {
      if (comando.posicao && !visual.movimentado) posicionar(visual.ponteiro, comando.posicao);
      visual.indicador.hidden = false;
      visual.ponteiro.hidden = false;
    } else if (visual) {
      clearTimeout(visual.retirarDestaque);
      visual.hospedeiro.remove();
      delete globalThis[chaveInterface];
    }
    return { executada: true };
  }

  if (comando.tipo === "rolar") {
    window.scrollBy({ top: comando.pixels, behavior: "instant" });
    return { executada: true };
  }

  if (comando.tipo === "ler") {
    if (!document.body) throw new Error("A página ainda está carregando.");
    const itens = new Map();
    for (const elemento of document.querySelectorAll("button, input, textarea, select, a[href]")) {
      if (itens.size >= comando.limites.controles) break;
      const descricao = descrever(elemento);
      if (descricao) itens.set(itens.size + 1, { elemento, descricao });
    }

    const texto = [];
    let caracteres = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let no = walker.nextNode(), lidos = 0; no && lidos < 10000; no = walker.nextNode(), lidos++) {
      if (caracteres >= comando.limites.texto) break;
      const pai = no.parentElement;
      if (!pai || pai.closest("input, textarea, select, [contenteditable], script, style, noscript") || !visivel(pai)) continue;
      const trecho = compactar(no.nodeValue, comando.limites.texto - caracteres);
      if (!trecho) continue;
      texto.push(trecho);
      caracteres += trecho.length + 1;
    }

    const numero = (globalThis[chave]?.numero ?? 0) + 1;
    globalThis[chave] = { numero, itens, url: location.href };
    return {
      numero,
      texto: texto.join("\n").slice(0, comando.limites.texto),
      controles: Array.from(itens, ([id, { descricao }]) => ({ id, ...descricao }))
    };
  }

  const anterior = globalThis[chave];
  const alvo = anterior?.itens.get(comando.alvo);
  if (!alvo || anterior.numero !== comando.numero || anterior.url !== location.href || !alvo.elemento.isConnected) {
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

  const posicaoPonteiro = await moverPonteiro(elemento);
  if (globalThis[chave] !== anterior || !elemento.isConnected || anterior.url !== location.href ||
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
    const classe = elemento instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(classe.prototype, "value").set.call(elemento, comando.texto);
    elemento.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
    elemento.dispatchEvent(new Event("change", { bubbles: true }));
  } else {
    throw new Error("Ação desconhecida.");
  }
  anterior.itens.delete(comando.alvo);
  return { executada: true, posicaoPonteiro };
}
