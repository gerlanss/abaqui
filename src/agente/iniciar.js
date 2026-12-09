// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Inicia e encerra a ponte local do Abaqui.
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { URL_PONTE } from "../extensao/limites.js";
import { criarServidor, escutarLocal, origemExtensao } from "./ponte.js";
import { criarControle } from "./controle.js";

async function main() {
  const { values } = parseArgs({
    options: {
      ajuda: { type: "boolean", short: "h" },
      controlador: { type: "boolean" }
    }
  });
  if (values.ajuda) {
    console.log("Abaqui\n  npm start                      Inicia a ponte local.\n  node src/agente/cli.js estado   Lista os navegadores conectados.");
    return;
  }

  const manifesto = JSON.parse(await readFile(new URL("../extensao/manifest.json", import.meta.url), "utf8"));
  const controle = criarControle();
  const servidor = criarServidor({ origem: origemExtensao(manifesto), controlador: controle });
  const encerrar = () => {
    servidor.closeAllConnections();
    servidor.close();
    return controle.encerrar();
  };
  const fechar = () => encerrar().catch(erro => {
    console.error("Abaqui · " + erro.message);
    process.exitCode = 1;
  });
  process.once("SIGINT", fechar);
  process.once("SIGTERM", fechar);

  try {
    await escutarLocal(servidor);
    await controle.escutar();
    console.log("Abaqui · ponte local pronta em " + URL_PONTE);
    console.log("Use node src/agente/cli.js estado para conferir os navegadores conectados.");
    console.log("Ctrl+C encerra a ponte.");
  } catch (erro) {
    await encerrar();
    throw erro;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(erro => {
    console.error("Abaqui · " + erro.message);
    process.exitCode = 1;
  });
}
