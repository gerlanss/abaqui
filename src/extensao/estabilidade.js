// A espera roda no worker. Os temporizadores de uma aba em segundo plano
// podem ser limitados pelo navegador mesmo com o documento já carregado.
import { medirPagina } from "./aba.js";
import { comPrazo } from "./prazos.js";
import { urlWeb } from "./protocolo-controle.js";

const intervalo = 90;
const aguardar = ms => new Promise(resolve => setTimeout(resolve, ms));

// Observe mudanças no documento e nos campos separadamente. Um contador
// animado, por exemplo, pode continuar mudando depois do recálculo da oferta.
export function acompanharEstabilidade({ formulario, operacao, estavelMs = 0 }) {
  const edicao = ["preencher", "digitar", "selecionar"].includes(operacao);
  const pausa = Math.max(estavelMs, ["ler", "capturar"].includes(operacao) ? 180 : 360);
  const pausaCampos = Math.max(estavelMs, 320);
  let primeira, ultimaMudanca, ultimaEdicao, minimo = 0;
  return (amostra, agora) => {
    primeira ??= agora;
    // Em segundo plano, o site pode receber o primeiro temporizador de
    // recálculo apenas no segundo seguinte. Depois dele, espere nova quietude.
    if (formulario || edicao) minimo = Math.max(minimo, amostra.oculta ? 1150 : 750);
    else if (amostra.recente) minimo = 420;
    if (amostra.mudou || amostra.ocupada) ultimaMudanca = agora;
    if (amostra.camposMudaram || amostra.ocupada) ultimaEdicao = agora;
    const tempoSuficiente = agora - primeira >= minimo;
    const formularioEstavel = !amostra.incompleta && !amostra.ocupada &&
      tempoSuficiente && agora - ultimaEdicao >= pausaCampos;
    const estavel = tempoSuficiente && !amostra.ocupada &&
      agora - ultimaMudanca >= pausa && (!formulario || formularioEstavel);
    return { estavel, ...(formulario && { formularioEstavel }) };
  };
}

export async function aguardarPagina(vinculo, opcoes) {
  const inicio = Date.now();
  const limiteCarga = Math.min(inicio + 5000, opcoes.ate);
  const pedido = { id: crypto.randomUUID(), formulario: opcoes.formulario, campos: opcoes.campos };
  const avaliar = acompanharEstabilidade(opcoes);
  let documento, url, limite;
  const erroPrazo = new Error("O navegador demorou a confirmar a página. Confira a aba novamente.");
  const consultar = acao => comPrazo(acao, Math.min(2000, opcoes.ate - Date.now()), erroPrazo);
  try {
    while (Date.now() < opcoes.ate) {
      const aba = await consultar(() => chrome.tabs.get(vinculo.abaId));
      const carregada = aba.status === "complete" && !aba.pendingUrl && aba.url !== opcoes.urlAnterior;
      if (!carregada) {
        if (documento) throw new Error("A aba começou a navegar. Confira a página novamente.");
        if (Date.now() >= limiteCarga) break;
        await aguardar(intervalo);
        continue;
      }
      if (urlWeb(aba.url)?.origin !== vinculo.origem) {
        throw new Error("Confira a nova origem da aba antes de observá-la.");
      }
      const amostra = await consultar(() => medirPagina(vinculo, pedido, documento));
      const agora = Date.now();
      if (!amostra.carregada && !documento) {
        if (agora >= limiteCarga) break;
        await aguardar(intervalo);
        continue;
      }
      documento ??= amostra.documento;
      url ??= aba.url;
      if (!documento || amostra.documento !== documento || amostra.url !== url || aba.url !== url) {
        throw new Error("O documento ou endereço da aba mudou. Confira a página novamente.");
      }
      limite ??= Math.min(opcoes.ate, agora + Math.max(2400, (opcoes.estavelMs ?? 0) + 1000));
      const estado = avaliar(amostra, agora);
      if (estado.estavel || agora >= limite) {
        const pagina = { carregada: true, ...estado, esperaMs: agora - inicio };
        if (!estado.estavel) pagina.aviso = amostra.incompleta
          ? "Há mais campos do que foi possível acompanhar. Confira os valores antes de prosseguir."
          : "A página ainda pode mudar. Faça outra leitura antes de usar o resultado.";
        return { documento, url, pagina };
      }
      await aguardar(Math.min(intervalo, limite - agora));
    }
    throw new Error("A página ainda está carregando. Observe a aba novamente.");
  } finally {
    if (documento) {
      const encerrar = () => medirPagina(vinculo, { id: pedido.id, encerrar: true }, documento);
      await comPrazo(encerrar, 150, erroPrazo).catch(() => {});
    }
  }
}
