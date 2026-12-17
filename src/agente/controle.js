// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Liga clientes locais do Windows à extensão Abaqui pelo loopback.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { userInfo } from "node:os";
import { fileURLToPath } from "node:url";
import { WebSocket, WebSocketServer } from "ws";
import { HOST_LOCAL, LIMITE_RESPOSTA } from "../extensao/limites.js";
import {
  ARQUIVO_IDENTIDADE, CAMINHO_CONTROLE, LIMITE_BYTES_RESULTADOS, LIMITE_RESULTADOS,
  NAVEGADORES, VALIDADE_RESULTADO, exigeObservacaoAtualizada, identificadorValido, rotuloConversa, validarComando
} from "../extensao/protocolo-controle.js";

const raiz = fileURLToPath(new URL("../../", import.meta.url)).toLowerCase();
const nome = createHash("sha256").update(userInfo().username.toLowerCase() + ":" + raiz).digest("hex").slice(0, 20);
export const ENDERECO_CONTROLE = "\\\\.\\pipe\\abaqui-" + nome;
export const IDENTIDADE_CONTROLE = new URL("../extensao/" + ARQUIVO_IDENTIDADE, import.meta.url);

const limiteMensagem = 65536;

function erroTexto(erro) {
  return String(erro?.message ?? erro).slice(0, 300);
}

export function criarControle({
  endereco = ENDERECO_CONTROLE,
  identidade = IDENTIDADE_CONTROLE,
  tempoResposta = 18000
} = {}) {
  const chave = randomBytes(32).toString("base64url");
  const automacao = new WebSocketServer({ noServer: true, maxPayload: LIMITE_RESPOSTA });
  const navegadoresAtivos = new Map();
  const operacoes = new Map();
  const clientesIpc = new Set();
  let bytesResultados = 0;

  function limparOperacoes(vagas = 0) {
    const agora = Date.now();
    for (const [id, registro] of operacoes) {
      if (registro.estado === "pendente") continue;
      if (registro.ate > agora && operacoes.size + vagas <= LIMITE_RESULTADOS && bytesResultados <= LIMITE_BYTES_RESULTADOS) continue;
      operacoes.delete(id);
      bytesResultados -= registro.tamanho;
    }
  }
  const limpeza = setInterval(limparOperacoes, 30000).unref();

  function dadosOperacao(registro) {
    return { ...registro.dados, estado: registro.estado };
  }

  function responder(registro, resposta) {
    clearTimeout(registro.timer);
    registro.resolver?.(resposta);
    registro.timer = undefined;
    registro.resolver = undefined;
  }

  function interromper(registro, erro) {
    if (registro.estado !== "pendente") return;
    registro.estado = "indeterminada";
    registro.resposta = { erro };
    registro.ate = Date.now() + VALIDADE_RESULTADO;
    responder(registro, { erro, pendencia: dadosOperacao(registro) });
  }

  function concluir(registro, mensagem, tamanho) {
    const erro = typeof mensagem.erro === "string" && mensagem.erro.slice(0, 300);
    const { resultado } = mensagem;
    if (!erro && (!resultado || typeof resultado !== "object" || Array.isArray(resultado))) {
      interromper(registro, "A extensão devolveu uma confirmação inválida.");
      return;
    }
    const resposta = erro ? { erro } : { resultado };
    registro.estado = erro ? "erro" : "concluida";
    registro.resposta = resposta;
    registro.ate = Date.now() + VALIDADE_RESULTADO;
    registro.tamanho = tamanho;
    registro.socket = undefined;
    registro.sessao = undefined;
    bytesResultados += tamanho;
    responder(registro, resposta);
    operacoes.delete(registro.dados.id);
    operacoes.set(registro.dados.id, registro);
    limparOperacoes();
  }

  function receberResultado(socket, mensagem, tamanho) {
    if (!identificadorValido(mensagem.id)) return;
    const origem = navegadoresAtivos.get(socket);
    const registro = operacoes.get(mensagem.id);
    const mesmaSessao = registro?.sessao && registro.sessao === origem.sessao && registro.dados.navegador === origem.nome;
    if (registro && (registro.socket === socket || mesmaSessao) && ["pendente", "indeterminada"].includes(registro.estado)) {
      concluir(registro, mensagem, tamanho);
    }
    if (origem.sessao) {
      socket.send(JSON.stringify({ tipo: "recebido", id: mensagem.id }));
    }
  }

  function encaminhar(entrada, idCliente) {
    const comando = validarComando(entrada);
    if (comando.operacao === "consultar") {
      limparOperacoes();
      const registro = operacoes.get(comando.id);
      if (!registro || registro.conversa !== comando.conversa) return { resultado: { id: comando.id, estado: "desconhecida" } };
      return { resultado: { ...dadosOperacao(registro), ...registro.resposta } };
    }
    const destinos = [...navegadoresAtivos].filter(([ws, { nome }]) => ws.readyState === WebSocket.OPEN &&
      (!comando.navegador || comando.navegador === nome));
    if (comando.operacao === "estado") {
      const estado = { conectados: destinos.map(([, { nome }]) => nome) };
      if (comando.conversa) estado.conversa = rotuloConversa(comando.conversa);
      return estado;
    }
    if (!destinos.length) throw new Error("A extensão atualizada ainda não conectou a esse navegador.");
    if (destinos.length > 1) {
      const nomes = new Set(destinos.map(([, { nome }]) => nome));
      if (nomes.size > 1) throw new Error("Há mais de um navegador conectado. Escolha o destino com --navegador.");
      throw new Error("Há mais de um perfil deste navegador conectado. Deixe aberto o perfil que deseja usar.");
    }
    const [socket, { nome, sessao, multichat, estabilidade }] = destinos[0];
    if (exigeObservacaoAtualizada(comando) && !estabilidade) {
      throw new Error("O navegador não reconhece as opções de leitura. Atualize o Abaqui e recarregue a extensão.");
    }
    if (comando.conversa && !multichat) {
      throw new Error("A extensão conectada não distingue conversas. Atualize o Abaqui e recarregue a extensão no navegador.");
    }
    if (idCliente !== undefined && !identificadorValido(idCliente)) throw new Error("Identificador de operação inválido.");
    limparOperacoes();
    const id = idCliente?.toLowerCase() ?? randomUUID();
    if (operacoes.has(id)) throw new Error("Identificador de operação já utilizado. Consulte o resultado com consultar --id " + id + ".");
    limparOperacoes(1);
    if (operacoes.size >= LIMITE_RESULTADOS) throw new Error("O Abaqui tem muitas operações aguardando confirmação.");
    const ate = Date.now() + tempoResposta;
    return new Promise(resolver => {
      const dados = { id, operacao: comando.operacao, navegador: nome };
      if (comando.aba !== undefined) dados.aba = comando.aba;
      const registro = { dados, socket, sessao, conversa: comando.conversa, estado: "pendente", tamanho: 0, resolver };
      registro.timer = setTimeout(() => interromper(registro, "O navegador não confirmou a execução a tempo."), tempoResposta);
      operacoes.set(id, registro);
      socket.send(JSON.stringify({ tipo: "comando", id, ate, comando }), erro => {
        if (erro) interromper(registro, "O navegador se desconectou durante o envio.");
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
        const resultado = await encaminhar(pedido.comando, pedido.id);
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
    if (mensagem?.tipo !== "inicio" || !identidadeValida(mensagem.chave) || !NAVEGADORES.includes(mensagem.navegador) ||
        (mensagem.sessao !== undefined && !identificadorValido(mensagem.sessao))) {
      socket.close(1008, "Identidade local inválida");
      return;
    }
    navegadoresAtivos.set(socket, {
      nome: mensagem.navegador, sessao: mensagem.sessao,
      multichat: mensagem.multichat === true, estabilidade: mensagem.estabilidade === true
    });
    socket.send(JSON.stringify({ tipo: "conectado", recuperacao: mensagem.sessao ? true : undefined }));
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
        limparOperacoes();
        receberResultado(socket, mensagem, dados.length);
      }
    });
    socket.once("close", () => {
      clearTimeout(limite);
      navegadoresAtivos.delete(socket);
      for (const registro of operacoes.values()) {
        if (registro.socket !== socket) continue;
        interromper(registro, "A extensão se desconectou antes de confirmar a execução.");
        registro.socket = undefined;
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
      await writeFile(identidade, JSON.stringify({ chave, multichat: true, estabilidade: true }), { mode: 0o600 });
    },
    async encerrar() {
      clearInterval(limpeza);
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
