// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Expõe a demonstração e liga o canal autenticado no loopback.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { HOST_LOCAL, PORTA_PONTE } from "../extensao/limites.js";

const arquivosDemo = new Map([
  ["/demo", ["index.html", "text/html; charset=utf-8"]],
  ["/demo.js", ["painel.js", "text/javascript; charset=utf-8"]]
]);

export function origemExtensao(manifesto) {
  const chave = Buffer.from(manifesto.key, "base64");
  const hex = createHash("sha256").update(chave).digest("hex").slice(0, 32);
  const id = [...hex].map(digito => String.fromCharCode(97 + Number.parseInt(digito, 16))).join("");
  return "chrome-extension://" + id;
}

function responderErro(resposta, codigo, erro) {
  resposta.writeHead(codigo, { "Content-Type": "application/json; charset=utf-8" });
  resposta.end(JSON.stringify({ erro }));
}

export function criarServidor({ origem, controlador } = {}) {
  const servidor = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, async (pedido, resposta) => {
    resposta.setHeader("Cache-Control", "no-store");
    resposta.setHeader("X-Content-Type-Options", "nosniff");

    const destino = HOST_LOCAL + ":" + pedido.socket.localPort;
    if (pedido.socket.localAddress !== HOST_LOCAL || pedido.headers.host !== destino) {
      responderErro(resposta, 421, "Endereço local inválido.");
      return;
    }

    const arquivo = arquivosDemo.get(pedido.url);
    if (pedido.method !== "GET" || !arquivo) {
      responderErro(resposta, 404, "Caminho indisponível.");
      return;
    }

    try {
      const [nome, tipo] = arquivo;
      const conteudo = await readFile(new URL("../demo/" + nome, import.meta.url));
      resposta.writeHead(200, {
        "Content-Type": tipo,
        "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'"
      });
      resposta.end(conteudo);
    } catch {
      responderErro(resposta, 500, "A página de demonstração não pôde ser lida.");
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
