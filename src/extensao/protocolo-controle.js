// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Valida os comandos tipados que os clientes locais enviam ao navegador.
import { LIMITE_CONTROLES, LIMITE_DIGITACAO, LIMITE_PAINEIS } from "./limites.js";

export const CAMINHO_CONTROLE = "/v1/controlador";
export const ARQUIVO_IDENTIDADE = "identidade-controlador.json";
export const VALIDADE_RESULTADO = 120000;
export const LIMITE_RESULTADOS = 100;
export const LIMITE_BYTES_RESULTADOS = 8 * 1024 * 1024;
export const LIMITE_NOME_TAREFA = 60;
export const OPERACOES = Object.freeze([
  "estado", "consultar", "abas", "focar", "abrir", "ler", "paineis", "rolar", "capturar",
  "clicar-ponto", "clicar", "preencher", "digitar", "selecionar", "devolver", "liberar", "fechar"
]);
export const NAVEGADORES = Object.freeze(["edge", "chrome", "brave", "chromium"]);
const interacoes = new Set(["clicar", "preencher", "selecionar"]);
const acoesComRetorno = new Set(["abrir", "focar", "rolar", "clicar-ponto", "digitar", ...interacoes]);
const identificador = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function identificadorValido(valor) {
  return typeof valor === "string" && identificador.test(valor);
}

export function urlWeb(valor) {
  try {
    const url = new URL(valor);
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) return url;
  } catch {}
  return null;
}

function inteiro(valor, campo, minimo, maximo) {
  if (!Number.isSafeInteger(valor) || valor < minimo || valor > maximo) throw new Error("Valor inválido para " + campo + ".");
  return valor;
}

export function rotuloConversa(conversa) {
  return conversa ? "Conversa " + conversa.slice(0, 8) : "Sessão local";
}

export function exigeObservacaoAtualizada(comando) {
  return Boolean(comando.estavelMs || comando.campos || comando.listarCampos);
}

export function validarComando(dados) {
  if (!dados || !OPERACOES.includes(dados.operacao)) throw new Error("Operação desconhecida. Use --ajuda.");
  const comando = { operacao: dados.operacao };
  if (dados.conversa !== undefined) {
    if (typeof dados.conversa !== "string" || !/^[0-9a-f]{32}$/.test(dados.conversa)) {
      throw new Error("Identificador de conversa inválido.");
    }
    comando.conversa = dados.conversa;
  }
  if (dados.ativar !== undefined) {
    if (comando.operacao !== "abrir" || typeof dados.ativar !== "boolean") {
      throw new Error("Use --ativar apenas com abrir.");
    }
    if (dados.ativar) comando.ativar = true;
  }
  if (dados.ler === true || dados.capturar === true) {
    const capturaDaLeitura = comando.operacao === "ler" && dados.ler !== true;
    if (!acoesComRetorno.has(comando.operacao) && !capturaDaLeitura) {
      throw new Error("A operação não aceita a leitura ou captura adicional solicitada.");
    }
    if (dados.ler === true) comando.ler = true;
    if (dados.capturar === true) comando.capturar = true;
  }
  if (dados.estavelMs !== undefined) {
    if (!["ler", "capturar"].includes(comando.operacao) && !comando.ler && !comando.capturar) {
      throw new Error("Use --estavel-ms quando pedir uma leitura ou captura.");
    }
    comando.estavelMs = inteiro(dados.estavelMs, "--estavel-ms", 200, 3000);
  }
  if (dados.campos !== undefined || dados.listarCampos !== undefined) {
    if ((comando.operacao !== "ler" && !comando.ler) || dados.continuar !== undefined ||
        dados.conteudo || comando.capturar) {
      throw new Error("Use --campo ou --listar-campos com uma leitura nova, sem --conteudo ou --capturar.");
    }
    if (dados.listarCampos !== undefined) {
      if (dados.listarCampos !== true || dados.campos !== undefined || dados.formulario) {
        throw new Error("Use --listar-campos sem --campo ou --formulario.");
      }
      comando.listarCampos = true;
    } else {
      if (!Array.isArray(dados.campos) || !dados.campos.length || dados.campos.length > LIMITE_CONTROLES ||
          dados.campos.some(nome => typeof nome !== "string" || !nome.trim() || nome.length > 100)) {
        throw new Error("Use --campo com um rótulo de 1 a 100 caracteres. Repita para até " + LIMITE_CONTROLES + " campos.");
      }
      comando.campos = [...new Set(dados.campos.map(nome => nome.trim()))];
      comando.formulario = true;
    }
  }
  if ((dados.formulario === true || dados.conteudo === true) && comando.operacao !== "ler" && !comando.ler) {
    throw new Error("Use --formulario ou --conteudo com ler ou acrescente --ler à ação.");
  }
  if (dados.continuar !== undefined && comando.operacao !== "ler") throw new Error("Use --continuar com o comando ler.");
  if (dados.tarefa !== undefined) {
    if (!["abrir", "focar"].includes(comando.operacao)) throw new Error("Use --tarefa com abrir ou focar.");
    const tarefa = typeof dados.tarefa === "string" && dados.tarefa.replace(/\s+/gu, " ").trim();
    if (!tarefa || Array.from(tarefa).length > LIMITE_NOME_TAREFA) {
      throw new Error("Informe um nome de tarefa de 1 a " + LIMITE_NOME_TAREFA + " caracteres.");
    }
    comando.tarefa = tarefa;
  }
  if (comando.operacao === "consultar") {
    if (!identificadorValido(dados.id)) throw new Error("Informe o identificador da operação com --id.");
    return { ...comando, id: dados.id.toLowerCase() };
  }
  if (dados.navegador !== undefined) {
    if (!NAVEGADORES.includes(dados.navegador)) throw new Error("Informe edge, chrome, brave ou chromium.");
    comando.navegador = dados.navegador;
  }
  if (dados.aba !== undefined) comando.aba = inteiro(dados.aba, "aba", 1, Number.MAX_SAFE_INTEGER);
  if (["devolver", "liberar"].includes(comando.operacao) && (dados.url !== undefined || dados.busca !== undefined)) {
    throw new Error("Use --aba ID para devolver ou liberar uma aba, sem busca ou endereço.");
  }
  if (comando.operacao === "fechar") {
    if (!comando.aba || dados.url !== undefined || dados.busca !== undefined) {
      throw new Error("Para fechar, identifique uma única aba com --aba ID, sem busca ou endereço.");
    }
    if (dados.leitura !== undefined) {
      if (!identificadorValido(dados.leitura)) throw new Error("Informe a leitura da aba com --leitura UUID.");
      comando.leitura = dados.leitura;
    }
    return comando;
  }
  if (dados.url !== undefined) {
    const url = typeof dados.url === "string" && dados.url.length <= 4096 && urlWeb(dados.url);
    if (!url) throw new Error("Informe um endereço HTTP ou HTTPS.");
    comando.url = url.href;
  }
  if (dados.busca !== undefined) {
    if (typeof dados.busca !== "string" || !dados.busca.trim() || dados.busca.length > 160) {
      throw new Error("A busca precisa ter de 1 a 160 caracteres.");
    }
    comando.busca = dados.busca.trim();
  }

  if (comando.operacao === "focar" && !comando.aba && !comando.url && !comando.busca) {
    throw new Error("Informe a aba, o endereço ou um termo de busca.");
  }
  if (comando.operacao === "abrir" && !comando.url) throw new Error("Informe o endereço a abrir.");
  if (comando.operacao === "abas") comando.detalhes = dados.detalhes === true;
  if (comando.operacao === "ler" || comando.ler) {
    comando.conteudo = dados.conteudo === true;
    if (dados.formulario === true) comando.formulario = true;
    if (comando.operacao === "ler" && dados.continuar !== undefined) {
      if (!comando.aba || typeof dados.continuar !== "string" || !identificador.test(dados.continuar)) {
        throw new Error("Informe a aba e o identificador de continuação devolvidos pelo comando ler.");
      }
      comando.continuar = dados.continuar;
    }
  }
  if (comando.operacao === "rolar") {
    comando.pixels = inteiro(dados.pixels ?? 500, "pixels", -3200, 3200);
    if (dados.painel !== undefined || dados.paineis !== undefined) {
      if (!comando.aba || typeof dados.paineis !== "string" || !identificador.test(dados.paineis)) {
        throw new Error("Informe a aba e a lista devolvidas pelo comando paineis.");
      }
      comando.paineis = dados.paineis;
      comando.painel = inteiro(dados.painel, "painel", 1, LIMITE_PAINEIS);
    }
  }

  if (comando.operacao === "clicar-ponto" || (comando.operacao === "capturar" && dados.captura !== undefined)) {
    if (!comando.aba || typeof dados.captura !== "string" || !identificador.test(dados.captura)) {
      throw new Error("Informe a aba e o identificador devolvidos pelo comando capturar.");
    }
    comando.captura = dados.captura;
  }
  if (comando.operacao === "clicar-ponto") {
    comando.x = inteiro(dados.x, "x", 0, Number.MAX_SAFE_INTEGER);
    comando.y = inteiro(dados.y, "y", 0, Number.MAX_SAFE_INTEGER);
  }

  if (interacoes.has(comando.operacao)) {
    if (!comando.aba || typeof dados.leitura !== "string" || !/^[0-9a-f-]{36}$/i.test(dados.leitura)) {
      throw new Error("Informe a aba e a leitura devolvidas pelo comando ler.");
    }
    comando.leitura = dados.leitura;
    comando.controle = inteiro(dados.controle, "controle", 1, LIMITE_CONTROLES);
    if (comando.operacao === "selecionar") comando.opcao = inteiro(dados.opcao, "opção", 0, 19);
  }
  if (comando.operacao === "digitar") {
    if (!comando.aba) throw new Error("Informe a aba com o campo em foco.");
    if (dados.controle !== undefined || dados.leitura !== undefined) {
      throw new Error("Use preencher para atuar em um controle da leitura.");
    }
  }
  if (comando.operacao === "preencher" || comando.operacao === "digitar") {
    if (typeof dados.texto !== "string" || dados.texto.length > LIMITE_DIGITACAO ||
        (comando.operacao === "digitar" && !dados.texto.length)) {
      throw new Error("Informe um texto de até " + LIMITE_DIGITACAO + " caracteres.");
    }
    comando.texto = dados.texto;
  }
  return comando;
}
