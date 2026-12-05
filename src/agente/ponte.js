// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Mantém a conexão autenticada entre a extensão e o agente no loopback.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import {
  HOST_LOCAL, LIMITE_CONTROLES, LIMITE_PASSOS, LIMITE_PEDIDO, LIMITE_TEXTO, PORTA_PONTE
} from "../extensao/limites.js";

const arquivosDemo = new Map([
  ["/demo", ["index.html", "text/html; charset=utf-8"]],
  ["/demo.js", ["painel.js", "text/javascript; charset=utf-8"]]
]);
const caminhoSessao = "/v1/sessao";
const validadeSessao = 8 * 60 * 60 * 1000;
const caminhoPasso = "/v1/passo";
const limiteCorpo = 65536;

export function origemExtensao(manifesto) {
  const chave = Buffer.from(manifesto.key, "base64");
  const hex = createHash("sha256").update(chave).digest("hex").slice(0, 32);
  const id = [...hex].map(digito => String.fromCharCode(97 + Number.parseInt(digito, 16))).join("");
  return "chrome-extension://" + id;
}

function responder(resposta, codigo, corpo) {
  resposta.writeHead(codigo, { "Content-Type": "application/json; charset=utf-8" });
  resposta.end(JSON.stringify(corpo));
}

function assinarSessao(dados, chave) {
  return createHmac("sha256", chave).update(dados).digest("base64url");
}

function criarSessao(chave) {
  const dados = randomBytes(18).toString("base64url") + "." + (Date.now() + validadeSessao);
  return dados + "." + assinarSessao(dados, chave);
}

function credencialValida(cabecalho, chave) {
  if (typeof cabecalho !== "string") return false;
  const partes = /^Bearer ((?:[A-Za-z0-9_-]{24})\.(\d{13}))\.([A-Za-z0-9_-]{43})$/.exec(cabecalho);
  if (!partes || Number(partes[2]) <= Date.now()) return false;
  const esperado = assinarSessao(partes[1], chave);
  return timingSafeEqual(Buffer.from(partes[3], "ascii"), Buffer.from(esperado, "ascii"));
}

async function lerCorpo(pedido) {
  if (pedido.headers["content-type"] !== "application/json") {
    throw new Error("A ponte aceita apenas JSON.");
  }
  const partes = [];
  let tamanho = 0;
  for await (const parte of pedido) {
    tamanho += parte.length;
    if (tamanho > limiteCorpo) throw new Error("O contexto da aba excedeu o limite.");
    partes.push(parte);
  }
  return JSON.parse(Buffer.concat(partes).toString("utf8"));
}

function contextoValido(dados) {
  return dados && typeof dados.pedido === "string" && dados.pedido.trim() &&
    dados.pedido.length <= LIMITE_PEDIDO &&
    typeof dados.observacao?.texto === "string" && dados.observacao.texto.length <= LIMITE_TEXTO &&
    Array.isArray(dados.observacao.controles) && dados.observacao.controles.length <= LIMITE_CONTROLES &&
    Array.isArray(dados.historico) && dados.historico.length < LIMITE_PASSOS &&
    dados.historico.every(passo => typeof passo === "string" && passo.length <= 800);
}

export function criarServidor({ origem, planejador, controlador }) {
  const chaveSessao = randomBytes(32);
  const servidor = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, async (pedido, resposta) => {
    resposta.setHeader("Cache-Control", "no-store");
    resposta.setHeader("X-Content-Type-Options", "nosniff");

    const destino = HOST_LOCAL + ":" + pedido.socket.localPort;
    if (pedido.socket.localAddress !== HOST_LOCAL || pedido.headers.host !== destino) {
      responder(resposta, 421, { erro: "Endereço local inválido." });
      return;
    }

    const arquivo = arquivosDemo.get(pedido.url);
    if (pedido.method === "GET" && arquivo) {
      try {
        const conteudo = await readFile(new URL("../demo/" + arquivo[0], import.meta.url));
        resposta.writeHead(200, {
          "Content-Type": arquivo[1],
          "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'"
        });
        resposta.end(conteudo);
      } catch {
        responder(resposta, 500, { erro: "O painel de exemplo não pôde ser lido." });
      }
      return;
    }

    if (![caminhoSessao, caminhoPasso].includes(pedido.url)) {
      responder(resposta, 404, { erro: "Caminho indisponível." });
      return;
    }
    if (pedido.headers.origin !== origem) {
      responder(resposta, 403, { erro: "Origem não autorizada." });
      return;
    }

    resposta.setHeader("Vary", "Origin");
    resposta.setHeader("Access-Control-Allow-Origin", origem);
    if (pedido.method === "OPTIONS") {
      resposta.writeHead(204, {
        "Access-Control-Allow-Methods": "POST",
        "Access-Control-Allow-Headers": "Authorization, Content-Type"
      });
      resposta.end();
      return;
    }
    if (pedido.method !== "POST") {
      responder(resposta, 405, { erro: "Método não aceito." });
      return;
    }
    if (pedido.url === caminhoSessao) {
      if (pedido.headers["content-type"] !== "application/json") {
        responder(resposta, 415, { erro: "A abertura de sessão aceita apenas JSON." });
        return;
      }
      responder(resposta, 200, { sessao: criarSessao(chaveSessao) });
      return;
    }
    if (!credencialValida(pedido.headers.authorization, chaveSessao)) {
      responder(resposta, 401, { erro: "A sessão com o agente local expirou." });
      return;
    }

    const controlador = new AbortController();
    resposta.once("close", () => {
      if (!resposta.writableEnded) controlador.abort();
    });

    let contexto;
    try {
      contexto = await lerCorpo(pedido);
    } catch {
      if (!resposta.destroyed) responder(resposta, 400, { erro: "Pedido local inválido." });
      return;
    }
    if (!contextoValido(contexto)) {
      responder(resposta, 400, { erro: "Contexto incompleto ou acima do limite." });
      return;
    }

    try {
      const { pedido: texto, observacao, historico } = contexto;
      const passo = await planejador({ pedido: texto, observacao, historico }, controlador.signal);
      if (!resposta.destroyed) responder(resposta, 200, { passo });
    } catch {
      if (!resposta.destroyed) {
        responder(resposta, 503, { erro: "O modelo local não devolveu um passo utilizável. Tente um pedido mais curto." });
      }
    }
  });
  controlador?.ligar(servidor, origem);
  return servidor;
}

export async function escutarLocal(servidor, porta = PORTA_PONTE) {
  await new Promise((resolve, reject) => {
    servidor.once("error", reject);
    servidor.listen(porta, HOST_LOCAL, () => {
      servidor.off("error", reject);
      resolve();
    });
  });
}
