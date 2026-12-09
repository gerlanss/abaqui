import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, realpath, rename, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const raiz = resolve(fileURLToPath(new URL("../", import.meta.url)));

function instalarDependencias() {
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error("Use npm run instalar para instalar também as dependências.");
  const resultado = spawnSync(process.execPath, [npm, "ci"], { cwd: raiz, stdio: "inherit" });
  if (resultado.error) throw resultado.error;
  if (resultado.status !== 0) throw new Error("O npm ci falhou. Confira a saída acima e execute o instalador novamente.");
}

async function atualizarArquivo(destino, conteudo) {
  const atual = await readFile(destino).catch(erro => {
    if (erro.code !== "ENOENT") throw erro;
    return null;
  });
  if (atual?.equals(conteudo)) return false;

  const temporario = destino + "." + randomUUID() + ".tmp";
  const arquivo = await open(temporario, "wx");
  try {
    try {
      await arquivo.writeFile(conteudo);
    } finally {
      await arquivo.close();
    }
    await rename(temporario, destino);
  } catch (erro) {
    await unlink(temporario).catch(() => {});
    throw erro;
  }
  return true;
}

async function main() {
  const { values } = parseArgs({ options: {
    destino: { type: "string" },
    "so-skill": { type: "boolean" },
    ajuda: { type: "boolean", short: "h" }
  }});
  if (values.ajuda) {
    console.log("npm.cmd run instalar -- [--destino PASTA_DAS_SKILLS] [--so-skill]");
    return;
  }
  if (values.destino !== undefined && !values.destino.trim()) throw new Error("Informe a pasta das skills em --destino.");

  const pastaPadrao = join(process.env.CODEX_HOME || join(homedir(), ".codex"), "skills");
  const pastaOrigem = join(raiz, "skills", "abaqui");
  const pastaSkill = resolve(values.destino ?? pastaPadrao, "abaqui");
  const skill = await readFile(join(pastaOrigem, "SKILL.md"));
  const instalacao = Buffer.from(JSON.stringify({ raiz }, null, 2) + "\n");
  if (!values["so-skill"]) instalarDependencias();

  await mkdir(pastaSkill, { recursive: true });
  const destinoReal = await realpath(pastaSkill);
  if (!relative(await realpath(pastaOrigem), destinoReal)) {
    throw new Error("Escolha um destino diferente da pasta da skill no repositório.");
  }
  const raizMudou = await atualizarArquivo(join(destinoReal, "instalacao.json"), instalacao);
  const skillMudou = await atualizarArquivo(join(destinoReal, "SKILL.md"), skill);
  const estado = raizMudou || skillMudou ? "instalada ou atualizada" : "já atualizada";
  console.log("Skill Abaqui " + estado + " em " + destinoReal);
}

main().catch(erro => {
  console.error("Abaqui · " + erro.message);
  process.exitCode = 1;
});
