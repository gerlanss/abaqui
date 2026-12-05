// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Envia ao controlador um comando por meio do canal local do Windows.
import { createConnection } from "node:net";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { ENDERECO_CONTROLE, IDENTIDADE_CONTROLE } from "./controle.js";
import { NAVEGADORES, validarComando } from "../extensao/protocolo-controle.js";

export async function rodarControle(dados, { endereco = ENDERECO_CONTROLE, identidade = IDENTIDADE_CONTROLE } = {}) {
  const comando = validarComando(dados);
  const credencial = await readFile(identidade, "utf8").catch(erro => {
    if (erro.code === "ENOENT") throw new Error("Inicie o agente com npm start.");
    throw erro;
  });
  const { chave } = JSON.parse(credencial);
  return new Promise((resolve, reject) => {
    const socket = createConnection(endereco);
    let resposta = "";
    socket.setEncoding("utf8");
    socket.setTimeout(24000, () => socket.destroy(new Error("O Abaqui não respondeu a tempo.")));
    socket.once("error", erro => {
      reject(erro.code === "ENOENT" ? new Error("Inicie o agente com npm start.") : erro);
    });
    socket.once("connect", () => socket.write(JSON.stringify({ chave, comando }) + "\n"));
    socket.on("data", parte => {
      resposta += parte;
      const fim = resposta.indexOf("\n");
      if (fim < 0) return;
      try {
        const dados = JSON.parse(resposta.slice(0, fim));
        if (dados.erro) reject(new Error(dados.erro));
        else resolve(comando.operacao === "estado" ? dados : dados.resultado);
      } catch (erro) {
        reject(erro);
      }
      socket.end();
    });
    socket.once("end", () => reject(new Error("O controlador encerrou a conexão.")));
  });
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      ajuda: { type: "boolean", short: "h" },
      navegador: { type: "string" }, aba: { type: "string" }, busca: { type: "string" },
      url: { type: "string" }, detalhes: { type: "boolean" }, conteudo: { type: "boolean" },
      pixels: { type: "string" }, leitura: { type: "string" }, controle: { type: "string" },
      opcao: { type: "string" }, texto: { type: "string" }
    }
  });
  if (values.ajuda || positionals.length === 0) {
    console.log([
      "Controlador local do Abaqui · node src/agente/cli.js <comando>",
      "  estado",
      "  abas [--busca TERMO] [--detalhes]",
      "  focar (--aba ID | --url URL | --busca TERMO)",
      "  abrir --url URL [--aba ID]",
      "  ler [--aba ID] [--conteudo]",
      "  rolar [--aba ID] [--pixels NUMERO]",
      "  clicar --aba ID --leitura ID --controle N",
      "  preencher --aba ID --leitura ID --controle N --texto TEXTO",
      "  selecionar --aba ID --leitura ID --controle N --opcao N",
      "  liberar [--aba ID]   Encerra o uso e fecha uma aba criada pelo Abaqui.",
      "Escolha o destino com --navegador <" + NAVEGADORES.join("|") + ">."
    ].join("\n"));
    return;
  }
  if (positionals.length !== 1) throw new Error("Informe uma operação por comando.");
  const comando = { ...values, operacao: positionals[0] };
  for (const campo of ["aba", "pixels", "controle", "opcao"]) {
    if (comando[campo] !== undefined) {
      if (!/^-?\d+$/.test(comando[campo])) throw new Error("Informe um número inteiro para " + campo + ".");
      comando[campo] = Number(comando[campo]);
    }
  }
  console.log(JSON.stringify(await rodarControle(comando), null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(erro => {
    console.error("Abaqui · " + erro.message);
    process.exitCode = 1;
  });
}
