// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Valida os comandos tipados que os clientes locais enviam ao navegador.
import { LIMITE_DIGITACAO } from "./limites.js";

export const CAMINHO_CONTROLE = "/v1/controlador";
export const ARQUIVO_IDENTIDADE = "identidade-controlador.json";
export const OPERACOES = Object.freeze(["estado", "abas", "focar", "abrir", "ler", "rolar", "clicar", "preencher", "selecionar", "liberar"]);
export const NAVEGADORES = Object.freeze(["edge", "chrome", "brave", "chromium"]);
const interacoes = new Set(["clicar", "preencher", "selecionar"]);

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

export function validarComando(dados) {
  if (!dados || !OPERACOES.includes(dados.operacao)) throw new Error("Operação desconhecida. Use --ajuda.");
  const comando = { operacao: dados.operacao };
  if (dados.navegador !== undefined) {
    if (!NAVEGADORES.includes(dados.navegador)) throw new Error("Informe edge, chrome, brave ou chromium.");
    comando.navegador = dados.navegador;
  }
  if (dados.aba !== undefined) comando.aba = inteiro(dados.aba, "aba", 1, Number.MAX_SAFE_INTEGER);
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
  if (comando.operacao === "ler") comando.conteudo = dados.conteudo === true;
  if (comando.operacao === "rolar") comando.pixels = inteiro(dados.pixels ?? 500, "pixels", -3200, 3200);

  if (interacoes.has(comando.operacao)) {
    if (!comando.aba || typeof dados.leitura !== "string" || !/^[0-9a-f-]{36}$/i.test(dados.leitura)) {
      throw new Error("Informe a aba e a leitura devolvidas pelo comando ler.");
    }
    comando.leitura = dados.leitura;
    comando.controle = inteiro(dados.controle, "controle", 1, 36);
    if (comando.operacao === "selecionar") comando.opcao = inteiro(dados.opcao, "opção", 0, 19);
    if (comando.operacao === "preencher") {
      if (typeof dados.texto !== "string" || dados.texto.length > LIMITE_DIGITACAO) {
        throw new Error("Informe um texto de até " + LIMITE_DIGITACAO + " caracteres.");
      }
      comando.texto = dados.texto;
    }
  }
  return comando;
}
