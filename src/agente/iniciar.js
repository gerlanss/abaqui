// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Inicia e encerra o agente e a instância local do modelo.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { setTimeout as esperar } from "node:timers/promises";
import { MODELO_PADRAO, URL_MODELO, URL_PONTE } from "../extensao/limites.js";
import { planejar } from "./modelo.js";
import { criarServidor, escutarLocal, origemExtensao } from "./ponte.js";
import { criarControle } from "./controle.js";

const modelos = fileURLToPath(new URL("../../.abaqui/modelos", import.meta.url));

async function consultarModelo(rota) {
  const resposta = await fetch(URL_MODELO + rota, {
    signal: AbortSignal.timeout(1000),
    redirect: "error"
  });
  if (!resposta.ok) throw new Error("Ollama local indisponível.");
  return resposta.json();
}

export async function subirModelo({ preparar = false } = {}) {
  try {
    await consultarModelo("/api/version");
    throw new Error("A porta do modelo já está ocupada. Encerre a outra instância do Abaqui.");
  } catch (erro) {
    if (!(erro instanceof TypeError)) throw erro;
  }

  await mkdir(modelos, { recursive: true });
  const env = {
    ...process.env,
    OLLAMA_HOST: new URL(URL_MODELO).host,
    OLLAMA_MODELS: modelos,
    ...(!preparar && {
      HTTP_PROXY: "http://127.0.0.1:1",
      HTTPS_PROXY: "http://127.0.0.1:1",
      NO_PROXY: "127.0.0.1,localhost"
    }),
    OLLAMA_NO_CLOUD: "1",
    OLLAMA_NOPRUNE: "1",
    OLLAMA_DEBUG: "0"
  };

  const processo = spawn("ollama", ["serve"], { env, stdio: "ignore", windowsHide: true });
  let erroProcesso;
  processo.on("error", erro => { erroProcesso = erro; });
  try {
    for (let tentativa = 0; tentativa < 70; tentativa++) {
      if (erroProcesso) throw new Error("O Abaqui precisa do Ollama no PATH.");
      if (processo.exitCode !== null) throw new Error("O Ollama local encerrou antes de ficar pronto.");
      try {
        await consultarModelo("/api/version");
        return { env, encerrar: () => processo.kill() };
      } catch {
        await esperar(250);
      }
    }
    throw new Error("O Ollama não iniciou a tempo.");
  } catch (erro) {
    processo.kill();
    throw erro;
  }
}

export async function modeloInstalado(modelo) {
  const { models: disponiveis = [] } = await consultarModelo("/api/tags");
  return disponiveis.some(item => item.name === modelo);
}

async function main() {
  const { values } = parseArgs({
    options: {
      ajuda: { type: "boolean", short: "h" },
      preparar: { type: "boolean" },
      controlador: { type: "boolean" },
      modelo: { type: "string", default: MODELO_PADRAO }
    }
  });
  if (values.ajuda) {
    console.log("Abaqui\n  npm run preparar   Baixa os pesos do modelo para este projeto.\n  npm start          Inicia o agente local.\n  npm start -- --controlador  Inicia apenas o controle do navegador.\n  --modelo NOME      Seleciona um modelo instalado no projeto.");
    return;
  }

  const modelo = values.modelo;
  if (!/^[a-z0-9][a-z0-9_.-]*:[a-z0-9][a-z0-9_.-]*$/i.test(modelo) || /(?:^|[-:])cloud(?:$|[-:])/i.test(modelo)) {
    throw new Error("Informe o nome e a versão de um modelo local, como " + MODELO_PADRAO + ".");
  }

  if (values.controlador && values.preparar) throw new Error("Escolha preparar o modelo ou iniciar o controlador.");
  const motor = values.controlador ? null : await subirModelo({ preparar: values.preparar });
  let controle;
  let servidor;
  const encerrar = () => {
    servidor?.closeAllConnections();
    servidor?.close();
    controle?.encerrar().catch(() => {});
    motor?.encerrar();
  };
  process.once("SIGINT", encerrar);
  process.once("SIGTERM", encerrar);

  try {
    if (values.preparar) {
      if (!(await modeloInstalado(modelo))) {
        const download = spawn("ollama", ["pull", modelo], { env: motor.env, stdio: "inherit", windowsHide: true });
        const [saida] = await once(download, "exit");
        if (saida !== 0 || !(await modeloInstalado(modelo))) throw new Error("O download do modelo ficou incompleto.");
      }
      console.log("Modelo disponível no projeto: " + modelo);
      encerrar();
      return;
    }

    if (motor && !(await modeloInstalado(modelo))) {
      throw new Error("Modelo ausente neste projeto. Rode npm run preparar uma vez antes de iniciar.");
    }

    const manifesto = JSON.parse(await readFile(new URL("../extensao/manifest.json", import.meta.url), "utf8"));
    controle = criarControle();
    const planejador = motor ? (contexto, sinal) => planejar(modelo, contexto, sinal) : async () => {
      throw new Error("Esta instância está em modo controlador.");
    };
    servidor = criarServidor({ origem: origemExtensao(manifesto), planejador, controlador: controle });
    await escutarLocal(servidor);
    await controle.escutar();
    console.log(motor ? "Abaqui local · " + modelo : "Abaqui · controlador local");
    console.log("Canal de comandos pronto. Use npm run abaqui -- estado para conferir a extensão.");
    console.log("A extensão se conecta automaticamente neste computador.");
    console.log("Painel de exemplo: " + URL_PONTE + "/demo");
    console.log("Ctrl+C encerra o agente e a instância local de inferência.");
  } catch (erro) {
    encerrar();
    throw erro;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(erro => {
    console.error("Abaqui: " + erro.message);
    process.exitCode = 1;
  });
}
