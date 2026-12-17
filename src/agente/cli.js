// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Envia ao controlador um comando por meio do canal local do Windows.
import { createHash, randomUUID } from "node:crypto";
import { createConnection } from "node:net";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { ENDERECO_CONTROLE, IDENTIDADE_CONTROLE } from "./controle.js";
import { LIMITE_RESPOSTA } from "../extensao/limites.js";
import { exigeObservacaoAtualizada, identificadorValido, NAVEGADORES, validarComando } from "../extensao/protocolo-controle.js";

const pastaCapturas = fileURLToPath(new URL("../../.abaqui/capturas/", import.meta.url));

function chaveConversa(nome) {
  if (nome === undefined) nome = process.env.ABAQUI_CONVERSA ?? process.env.CODEX_THREAD_ID ?? process.env.CODEX_SESSION_ID;
  if (nome === undefined) return undefined;
  const valor = typeof nome === "string" && nome.trim();
  if (!valor || Array.from(valor).length > 128) {
    throw new Error("Informe um nome de conversa de 1 a 128 caracteres com --conversa.");
  }
  // A ponte e a extensão precisam reconhecer a conversa sem receber seu nome ou ID original.
  return createHash("sha256").update(valor).digest("hex").slice(0, 32);
}

function erroComPendencia(mensagem, pendencia, conversa) {
  if (!pendencia) return new Error(mensagem);
  const { id, operacao, navegador, aba } = pendencia;
  const alvo = [navegador, aba === undefined ? undefined : "aba " + aba].filter(Boolean).join(", ");
  const descricao = operacao + (alvo ? " (" + alvo + ")" : "");
  const orientacao = conversa ? " Use a mesma conversa. Se usou --conversa, repita a opção com o mesmo nome." : "";
  return Object.assign(new Error(mensagem + " Resultado de " + descricao + " ainda sem confirmação. Consulte com " +
    "node src/agente/cli.js consultar --id " + id + orientacao), { pendencia });
}

export async function rodarControle(dados, { endereco = ENDERECO_CONTROLE, identidade = IDENTIDADE_CONTROLE, sinal } = {}) {
  const comando = validarComando({ ...dados, conversa: chaveConversa(dados?.conversa) });
  const credencial = await readFile(identidade, "utf8").catch(erro => {
    if (erro.code === "ENOENT") throw new Error("Inicie o agente com npm start.");
    throw erro;
  });
  const { chave, multichat, estabilidade } = JSON.parse(credencial);
  if (exigeObservacaoAtualizada(comando) && !estabilidade) {
    throw new Error("A ponte atual não reconhece as opções de leitura. Reinicie a ponte atualizada com npm start.");
  }
  if (comando.conversa && comando.operacao !== "estado" && multichat !== true) {
    throw new Error("A ponte atual não distingue conversas. Reinicie a ponte atualizada com npm start.");
  }
  const id = ["estado", "consultar"].includes(comando.operacao) ? undefined : randomUUID();
  return new Promise((resolve, reject) => {
    const socket = createConnection({ path: endereco, signal: sinal });
    let enviado = false;
    let resposta = "";
    const interromper = mensagem => reject(erroComPendencia(mensagem, enviado && id ? {
      id, operacao: comando.operacao, navegador: comando.navegador, aba: comando.aba, estado: "indeterminada"
    } : undefined, comando.conversa));
    socket.setEncoding("utf8");
    socket.setTimeout(24000, () => socket.destroy(new Error("O Abaqui não respondeu a tempo.")));
    socket.once("error", erro => interromper(erro.code === "ENOENT" ? "Inicie o agente com npm start." :
      erro.name === "AbortError" ? "O pedido local foi interrompido." : erro.message));
    socket.once("connect", () => {
      enviado = true;
      socket.write(JSON.stringify({ chave, comando, id }) + "\n");
    });
    socket.on("data", parte => {
      resposta += parte;
      if (resposta.length > LIMITE_RESPOSTA) {
        socket.destroy(new Error("O controlador ultrapassou o tamanho máximo de resposta."));
        return;
      }
      const fim = resposta.indexOf("\n");
      if (fim < 0) return;
      try {
        const dados = JSON.parse(resposta.slice(0, fim));
        if (dados.erro) reject(erroComPendencia(dados.erro, dados.pendencia, comando.conversa));
        else resolve(comando.operacao === "estado" ? dados : dados.resultado);
      } catch (erro) {
        interromper(erro.message);
      }
      socket.end();
    });
    socket.once("close", () => interromper("O controlador encerrou a conexão."));
  });
}

async function salvarQuadro({ imagem, ...quadro }, arquivo, recuperando = false) {
  if (!identificadorValido(quadro.captura)) throw new Error("A captura não tem um identificador válido.");
  const destino = arquivo === undefined ? resolve(pastaCapturas, quadro.captura + ".jpg") : resolve(arquivo);
  const bytes = Buffer.from(imagem, "base64");
  await mkdir(dirname(destino), { recursive: true });
  try {
    await writeFile(destino, bytes, { flag: "wx" });
  } catch (erro) {
    if (!recuperando || arquivo !== undefined || erro.code !== "EEXIST") throw erro;
    // Uma segunda consulta pode encontrar exatamente o JPEG recuperado pela primeira.
    const anterior = await stat(destino);
    if (!anterior.isFile() || anterior.size !== bytes.length || !bytes.equals(await readFile(destino))) throw erro;
  }
  return { ...quadro, arquivo: destino };
}

async function capturarQuadros(comando, sinal) {
  const { quadros = 1, intervalo = 1000, arquivo } = comando;
  if (quadros < 1 || quadros > 120) throw new Error("Informe de 1 a 120 quadros.");
  if (intervalo < 500 || intervalo > 30000) throw new Error("Informe um intervalo de 500 a 30000 milissegundos.");
  if (arquivo !== undefined && (!arquivo.trim() || quadros !== 1)) {
    throw new Error("Use --arquivo com um caminho e apenas um quadro.");
  }

  let pedido = comando;
  for (let indice = 0; indice < quadros; indice++) {
    if (indice) await esperar(intervalo, undefined, { signal: sinal });
    const quadro = await salvarQuadro(await rodarControle(pedido, { sinal }), arquivo);
    console.log(JSON.stringify(quadro));
    pedido = { ...pedido, aba: quadro.aba, captura: quadro.captura };
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      ajuda: { type: "boolean", short: "h" },
      conversa: { type: "string" }, ativar: { type: "boolean" },
      "estavel-ms": { type: "string" },
      "listar-campos": { type: "boolean" }, campo: { type: "string", multiple: true },
      navegador: { type: "string" }, aba: { type: "string" }, busca: { type: "string" },
      url: { type: "string" }, tarefa: { type: "string" }, detalhes: { type: "boolean" }, conteudo: { type: "boolean" },
      formulario: { type: "boolean" }, ler: { type: "boolean" }, capturar: { type: "boolean" },
      continuar: { type: "string" }, paineis: { type: "string" }, painel: { type: "string" }, id: { type: "string" },
      pixels: { type: "string" }, leitura: { type: "string" }, controle: { type: "string" },
      opcao: { type: "string" }, texto: { type: "string" },
      captura: { type: "string" }, x: { type: "string" }, y: { type: "string" },
      arquivo: { type: "string" }, quadros: { type: "string" }, intervalo: { type: "string" }
    }
  });
  if (values.ajuda || positionals.length === 0) {
    console.log([
      "Controlador local do Abaqui · node src/agente/cli.js <comando>",
      "  estado",
      "  consultar --id UUID  Confere o resultado de uma operação interrompida.",
      "  abas [--busca TERMO] [--detalhes]",
      "  focar (--aba ID | --url URL | --busca TERMO) [--tarefa NOME]",
      "  abrir --url URL [--aba ID] [--tarefa NOME] [--ativar]",
      "  ler [--aba ID] [--conteudo] [--formulario] [--capturar]",
      "  ler --aba ID --listar-campos   Lista rótulos sem os valores.",
      "  ler --aba ID --campo RÓTULO [--campo RÓTULO]   Retorna só os campos pedidos. Também funciona com --ler.",
      "  ler --aba ID --continuar UUID",
      "  capturar [--aba ID] [--arquivo CAMINHO.jpg | --quadros N --intervalo MS]",
      "  clicar-ponto --aba ID --captura UUID --x X --y Y",
      "  rolar [--aba ID] [--pixels NUMERO]",
      "  paineis [--aba ID]   Lista os painéis com rolagem vertical.",
      "  rolar --aba ID --paineis UUID --painel N [--pixels NUMERO]",
      "  clicar --aba ID --leitura ID --controle N",
      "  preencher --aba ID --leitura ID --controle N --texto TEXTO",
      "  digitar --aba ID --texto TEXTO   Digita no campo em foco.",
      "  selecionar --aba ID --leitura ID --controle N --opcao N",
      "  devolver [--aba ID]   Devolve o controle e mantém a aba aberta.",
      "  liberar [--aba ID]    Fecha uma aba auxiliar aberta pelo Abaqui ou devolve uma aba existente.",
      "  fechar --aba ID [--leitura UUID]   Fecha só a aba indicada, sem ativá-la. Abas pessoais ou devolvidas exigem uma leitura recente.",
      "Acrescente --ler [--conteudo] [--formulario] ou --capturar às ações para conferir o resultado.",
      "Use --estavel-ms N (200 a 3000) para exigir mais tempo sem mudanças antes da leitura ou captura.",
      "Use --conversa NOME em todos os comandos do mesmo trabalho, inclusive consultar.",
      "Sem essa opção, a CLI usa ABAQUI_CONVERSA, CODEX_THREAD_ID ou CODEX_SESSION_ID, nessa ordem.",
      "Em uma conversa, abrir usa o segundo plano por padrão. Use --ativar para trazer a aba à frente.",
      "Informe --aba ID para selecionar uma aba existente ou distinguir várias abas da sua conversa.",
      "Escolha o destino com --navegador <" + NAVEGADORES.join("|") + ">."
    ].join("\n"));
    return;
  }
  if (positionals.length !== 1) throw new Error("Informe uma operação por comando.");
  const comando = { ...values, operacao: positionals[0] };
  for (const campo of ["aba", "pixels", "controle", "opcao", "painel", "x", "y", "quadros", "intervalo", "estavel-ms"]) {
    if (comando[campo] !== undefined) {
      if (!/^-?\d+$/.test(comando[campo])) throw new Error("Informe um número inteiro para " + campo + ".");
      comando[campo] = Number(comando[campo]);
    }
  }
  comando.estavelMs = comando["estavel-ms"];
  comando.listarCampos = comando["listar-campos"];
  comando.campos = comando.campo;
  const interrupcao = new AbortController();
  const interromper = () => interrupcao.abort();
  process.once("SIGINT", interromper);
  try {
    if (comando.operacao === "capturar") return await capturarQuadros(comando, interrupcao.signal);
    if (comando.capturar && (comando.quadros !== undefined || comando.intervalo !== undefined || comando.arquivo?.trim() === "")) {
      throw new Error("Use --capturar com um único quadro e, se desejar, --arquivo CAMINHO.jpg.");
    }
    const resposta = await rodarControle(comando, { sinal: interrupcao.signal });
    const resultado = comando.operacao === "consultar" ? resposta.resultado : resposta;
    if (resultado?.quadro?.imagem) {
      try {
        resultado.quadro = await salvarQuadro(resultado.quadro, comando.arquivo, comando.operacao === "consultar");
      } catch (erro) {
        delete resultado.quadro;
        resultado.erroCaptura = "Falha ao salvar a imagem. " + erro.message;
      }
    }
    console.log(JSON.stringify(resposta, null, 2));
  } finally {
    process.removeListener("SIGINT", interromper);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(erro => {
    console.error("Abaqui · " + erro.message);
    process.exitCode = 1;
  });
}
