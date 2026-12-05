// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Conduz leituras e interações solicitadas no painel.
import { LIMITE_PASSOS, LIMITE_DIGITACAO } from "./limites.js";

const verbos = {
  abrir: /^(?:abre|abra|abrir|acessa|acesse|acessar|entra|entre|entrar|clica|clique|clicar)\b/,
  clicar: /^(?:clica|clique|clicar|aperta|aperte|apertar|pressiona|pressione)\b/,
  selecionar: /^(?:seleciona|selecione|selecionar|escolhe|escolha|escolher|muda|mude|troca|troque|filtra|filtre|filtrar)\b/,
  preencher: /^(?:preenche|preencha|preencher|digita|digite|digitar|escreve|escreva|escrever)\b/
};
const consulta = /^(?:o que|que (?:tu|voce)|quais?|quant[oa]s?|(?:me )?(?:diz|diga|ve|le|leia|ler|resume|resuma|resumir|descreve|descreva|lista|liste|mostra|mostre))\b/;
const efeitoRelevante = /\b(?:enviar|envie|publicar|publique|comprar|compre|pagar|pague|excluir|exclua|deletar|apagar|remover|confirmar|send|publish|buy|pay|delete|remove)\b/;

function normalizar(texto) {
  return texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function partesDoPedido(pedido) {
  return pedido.split(/[!?;\n]|\.\s+|\s+(?:e(?:\s+depois)?|depois|então)\s+/iu)
    .map(parte => normalizar(parte).replace(/^(?:(?:por favor|pode|podes|consegue|consegues|tu consegue|voce pode|quero que)\s+)*/, ""))
    .filter(Boolean);
}

function menciona(parte, valor) {
  const termo = normalizar(valor);
  return termo !== "" && (" " + parte + " ").includes(" " + termo + " ");
}

function controlesPedidos(controles, partes) {
  return controles.flatMap(controle => {
    const ordens = partes.filter(parte => verbos[controle.tipo]?.test(parte));
    if (!ordens.length) return [];
    if (controle.tipo !== "selecionar") {
      return ordens.some(parte => menciona(parte, controle.rotulo)) ? [controle] : [];
    }
    const opcoes = controle.opcoes.filter(opcao => ordens.some(parte => menciona(parte, opcao.rotulo)));
    return opcoes.length ? [{ ...controle, opcoes }] : [];
  });
}

function correspondeAoPedido(passo, proposta, controles, pedido) {
  const direto = controles.some(controle => controle.id === passo.alvo && controle.tipo === passo.tipo &&
    (passo.tipo !== "selecionar" || controle.opcoes.some(opcao => opcao.id === passo.opcao)));
  if (!direto) return false;
  if (passo.tipo === "preencher") return passo.texto !== "" && pedido.includes(passo.texto);
  if (passo.tipo === "clicar") return !proposta.destino && !efeitoRelevante.test(normalizar(proposta.rotulo));
  return true;
}

function resumir(passo, observacao) {
  const alvo = observacao.controles.find(controle => controle.id === passo.alvo && controle.tipo === passo.tipo);
  if (!alvo) throw new Error("O modelo escolheu um controle que não está disponível na aba.");

  const resumo = { rotulo: alvo.rotulo, detalhe: "", destino: alvo.destino };
  if (passo.tipo === "selecionar") {
    const opcao = alvo.opcoes.find(item => item.id === passo.opcao);
    if (!opcao) throw new Error("O modelo escolheu uma opção que não está disponível.");
    resumo.rotulo = "Selecionar em " + alvo.rotulo;
    resumo.detalhe = opcao.rotulo;
  } else if (passo.tipo === "preencher") {
    if (typeof passo.texto !== "string" || passo.texto.length > LIMITE_DIGITACAO) throw new Error("Preenchimento inválido.");
    resumo.rotulo = "Preencher " + alvo.rotulo;
    resumo.detalhe = passo.texto;
  } else if (passo.tipo === "abrir") {
    resumo.rotulo = "Abrir " + alvo.rotulo;
  } else {
    resumo.rotulo = "Clicar em " + alvo.rotulo;
  }
  return resumo;
}

export async function executarTarefa({ pedido, ler, planejar, executar, confirmar, aguardar, registrar }) {
  const historico = [];
  const partes = partesDoPedido(pedido);
  const pedeInteracao = partes.some(parte => Object.values(verbos).some(verbo => verbo.test(parte)));
  const somenteLeitura = consulta.test(partes[0] ?? "") && !pedeInteracao;
  let tarefaDireta = false;

  for (let indice = 0; indice < LIMITE_PASSOS; indice++) {
    await aguardar();
    const observacao = await ler();
    await aguardar();
    registrar("Lendo a aba");
    const diretos = somenteLeitura ? [] : controlesPedidos(observacao.controles, partes);
    tarefaDireta ||= diretos.length > 0;
    const disponiveis = somenteLeitura ? [] : tarefaDireta ? diretos : observacao.controles;
    const contexto = {
      pedido,
      observacao: {
        texto: observacao.texto,
        controles: disponiveis.map(({ destino: _local, ...controle }) => controle)
      },
      historico
    };
    const passo = await planejar(contexto);
    await aguardar();
    if (passo.tipo === "responder") return passo.texto;
    if (somenteLeitura) throw new Error("O modelo sugeriu uma ação para um pedido de leitura.");

    const proposta = resumir(passo, { controles: disponiveis });
    if (!correspondeAoPedido(passo, proposta, diretos, pedido)) {
      const aprovado = await confirmar(proposta);
      await aguardar();
      if (!aprovado) return "Ação recusada. O Abaqui deixou a aba sob teu controle.";
    }

    await executar(observacao, passo);
    const registro = proposta.detalhe ? proposta.rotulo + " · " + proposta.detalhe : proposta.rotulo;
    historico.push(registro);
    registrar(registro);
  }
  throw new Error("Limite de passos atingido. Revise o que foi feito antes de continuar.");
}
