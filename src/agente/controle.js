// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Liga clientes locais do Windows à extensão Abaqui pelo loopback.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { userInfo } from "node:os";
import { fileURLToPath } from "node:url";
import { WebSocket, WebSocketServer } from "ws";
import { HOST_LOCAL } from "../extensao/limites.js";
import { ARQUIVO_IDENTIDADE, CAMINHO_CONTROLE, NAVEGADORES, validarComando } from "../extensao/protocolo-controle.js";

const raiz = fileURLToPath(new URL("../../", import.meta.url)).toLowerCase();
const nome = createHash("sha256").update(userInfo().username.toLowerCase() + ":" + raiz).digest("hex").slice(0, 20);
export const ENDERECO_CONTROLE = "\\\\.\\pipe\\abaqui-" + nome;
export const IDENTIDADE_CONTROLE = new URL("../extensao/" + ARQUIVO_IDENTIDADE, import.meta.url);

const limiteMensagem = 65536;
const tempoResposta = 18000;

function erroTexto(erro) {
  return String(erro?.message ?? erro).slice(0, 300);
}

export function criarControle({
  endereco = ENDERECO_CONTROLE,
  identidade = IDENTIDADE_CONTROLE
} = {}) {
  const chave = randomBytes(32).toString("base64url");
  const automacao = new WebSocketServer({ noServer: true, maxPayload: limiteMensagem });
  const navegadoresAtivos = new Map();
  const aguardando = new Map();
  const clientesIpc = new Set();

  function concluir(id, socket, resposta) {
    const pendente = aguardando.get(id);
    if (!pendente || pendente.socket !== socket) return;
    aguardando.delete(id);
    clearTimeout(pendente.timer);
    pendente.resolver(resposta);
  }

  function encaminhar(entrada) {
    const comando = validarComando(entrada);
    const destinos = [...navegadoresAtivos].filter(([ws, nome]) => ws.readyState === WebSocket.OPEN &&
      (!comando.navegador || comando.navegador === nome));
    if (comando.operacao === "estado") {
      return { conectados: destinos.map(([, nome]) => nome) };
    }
    if (!destinos.length) throw new Error("A extensão atualizada ainda não conectou a esse navegador.");
    if (destinos.length > 1) {
      const nomes = new Set(destinos.map(([, nome]) => nome));
      if (nomes.size > 1) throw new Error("Há mais de um navegador conectado. Escolha o destino com --navegador.");
      throw new Error("Há mais de um perfil deste navegador conectado. Deixe aberto o perfil que deseja usar.");
    }
    const [socket] = destinos[0];
    const id = randomUUID();
    const ate = Date.now() + tempoResposta;
    return new Promise(resolver => {
      const timer = setTimeout(() => concluir(id, socket, { erro: "O navegador não confirmou a execução a tempo." }), tempoResposta);
      aguardando.set(id, { socket, resolver, timer });
      socket.send(JSON.stringify({ tipo: "comando", id, ate, comando }), erro => {
        if (erro) concluir(id, socket, { erro: "O navegador se desconectou durante o envio." });
      });
    });
  }

  const canal = createServer(socket => {
    clientesIpc.add(socket);
    socket.setEncoding("utf8");
    socket.on("error", () => {});
    socket.on("close", () => clientesIpc.delete(socket));
    socket.setTimeout(tempoResposta + 5000, () => socket.destroy());
    let texto = "";
    const receber = async parte => {
      texto += parte;
      if (texto.length > limiteMensagem) return socket.destroy();
      const fim = texto.indexOf("\n");
      if (fim < 0) return;
      socket.off("data", receber);
      try {
        const pedido = JSON.parse(texto.slice(0, fim));
        if (!identidadeValida(pedido?.chave)) throw new Error("O cliente local não pertence a esta sessão do Abaqui.");
        const resultado = await encaminhar(pedido.comando);
        if (!socket.destroyed) socket.end(JSON.stringify(resultado) + "\n");
      } catch (erro) {
        if (!socket.destroyed) socket.end(JSON.stringify({ erro: erroTexto(erro) }) + "\n");
      }
    };
    socket.on("data", receber);
  });

  function identidadeValida(recebida) {
    return typeof recebida === "string" && /^[A-Za-z0-9_-]{43}$/.test(recebida) &&
      timingSafeEqual(Buffer.from(chave), Buffer.from(recebida));
  }

  function autenticar(socket, mensagem) {
    if (mensagem?.tipo !== "inicio" || !identidadeValida(mensagem.chave) || !NAVEGADORES.includes(mensagem.navegador)) {
      socket.close(1008, "Identidade local inválida");
      return;
    }
    navegadoresAtivos.set(socket, mensagem.navegador);
  }

  automacao.on("connection", socket => {
    const limite = setTimeout(() => {
      if (!navegadoresAtivos.has(socket)) socket.close(1008, "Identidade local ausente");
    }, 4200);
    socket.on("error", () => {});
    socket.on("message", dados => {
      let mensagem;
      try { mensagem = JSON.parse(dados.toString()); } catch { return socket.close(1003, "Mensagem inválida"); }
      if (!navegadoresAtivos.has(socket)) {
        clearTimeout(limite);
        autenticar(socket, mensagem);
      } else if (mensagem?.tipo === "resultado") {
        const resposta = typeof mensagem.erro === "string"
          ? { erro: mensagem.erro.slice(0, 300) }
          : { resultado: mensagem.resultado };
        concluir(mensagem.id, socket, resposta);
      }
    });
    socket.once("close", () => {
      clearTimeout(limite);
      navegadoresAtivos.delete(socket);
      for (const [id, pendente] of aguardando) {
        if (pendente.socket === socket) concluir(id, socket, { erro: "A extensão se desconectou antes de confirmar a execução." });
      }
    });
  });

  return {
    ligar(servidor, origem) {
      servidor.on("upgrade", (pedido, socket, primeiroQuadro) => {
        socket.on("error", () => {});
        const destino = HOST_LOCAL + ":" + pedido.socket.localPort;
        if (pedido.url !== CAMINHO_CONTROLE || pedido.socket.remoteAddress !== HOST_LOCAL ||
            pedido.headers.host !== destino || pedido.headers.origin !== origem) {
          socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
          return;
        }
        automacao.handleUpgrade(pedido, socket, primeiroQuadro, ws => automacao.emit("connection", ws));
      });
    },
    async escutar() {
      await new Promise((resolve, reject) => {
        canal.once("error", reject);
        canal.listen({ path: endereco, readableAll: false, writableAll: false }, () => {
          canal.off("error", reject);
          resolve();
        });
      });
      await writeFile(identidade, JSON.stringify({ chave }), { mode: 0o600 });
    },
    async encerrar() {
      for (const socket of automacao.clients) socket.terminate();
      for (const socket of clientesIpc) socket.destroy();
      automacao.close();
      if (canal.listening) canal.close();
      try {
        const dados = JSON.parse(await readFile(identidade, "utf8"));
        if (dados.chave === chave) await unlink(identidade);
      } catch (erro) {
        if (erro.code !== "ENOENT") throw erro;
      }
    }
  };
}
