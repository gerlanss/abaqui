import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

const executar = promisify(execFile);

async function prepararInstalacao() {
  const temporarios = resolve(".abaqui");
  await mkdir(temporarios, { recursive: true });
  const pasta = await mkdtemp(join(temporarios, "instalador-teste-"));
  const raiz = join(pasta, "clone local");
  const origem = join(raiz, "skills", "abaqui", "SKILL.md");
  const instalador = join(raiz, "scripts", "instalar.js");
  await mkdir(join(raiz, "scripts"), { recursive: true });
  await mkdir(join(raiz, "skills", "abaqui"), { recursive: true });
  await copyFile(new URL("../scripts/instalar.js", import.meta.url), instalador);
  await writeFile(join(raiz, "package.json"), '{"type":"module"}');
  await writeFile(origem, "---\nname: abaqui\ndescription: Skill de teste.\n---\n");
  const codex = join(pasta, "codex de teste");
  return { pasta, raiz, origem, instalador, codex };
}

test("o instalador atualiza a skill no destino escolhido e preserva outros arquivos", async () => {
  const { pasta, raiz, origem, instalador, codex } = await prepararInstalacao();
  const destino = join(pasta, "skills personalizadas");
  const skill = join(destino, "abaqui", "SKILL.md");
  const instalacao = join(destino, "abaqui", "instalacao.json");
  const rodar = () => executar(process.execPath, [instalador, "--so-skill", "--destino", destino], {
    env: { ...process.env, CODEX_HOME: codex }
  });

  await rodar();
  assert.deepEqual(await readFile(skill), await readFile(origem));
  assert.deepEqual(JSON.parse(await readFile(instalacao, "utf8")), { raiz });

  const anotacoes = join(destino, "abaqui", "anotacoes.md");
  await writeFile(anotacoes, "Anotações pessoais");
  await writeFile(origem, "Abaqui atualizado · conteúdo em português\n");
  await rodar();
  assert.deepEqual(await readFile(skill), await readFile(origem));
  assert.equal(await readFile(anotacoes, "utf8"), "Anotações pessoais");

  const mtimeSkill = (await stat(skill)).mtimeMs;
  const mtimeInstalacao = (await stat(instalacao)).mtimeMs;
  await rodar();
  assert.equal((await stat(skill)).mtimeMs, mtimeSkill);
  assert.equal((await stat(instalacao)).mtimeMs, mtimeInstalacao);
  await assert.rejects(stat(codex), { code: "ENOENT" });
});

test("a instalação completa roda npm ci antes de atualizar a skill no CODEX_HOME", async () => {
  const { pasta, raiz, origem, instalador, codex } = await prepararInstalacao();
  const npm = join(pasta, "npm de teste.mjs");
  const skill = join(codex, "skills", "abaqui", "SKILL.md");
  const instalacao = join(codex, "skills", "abaqui", "instalacao.json");
  const rodar = () => executar(process.execPath, [instalador], {
    env: { ...process.env, npm_execpath: npm, CODEX_HOME: codex }
  });

  await mkdir(join(codex, "skills", "abaqui"), { recursive: true });
  await writeFile(skill, "Versão anterior da skill\n");
  await writeFile(npm, "process.exitCode = 1;\n");
  await assert.rejects(rodar(), { code: 1 });
  assert.equal(await readFile(skill, "utf8"), "Versão anterior da skill\n");
  await assert.rejects(stat(instalacao), { code: "ENOENT" });

  await writeFile(npm, `import { writeFile } from "node:fs/promises";
await writeFile("ci-executado.json", JSON.stringify(process.argv.slice(2)));\n`);
  await rodar();
  assert.deepEqual(JSON.parse(await readFile(join(raiz, "ci-executado.json"), "utf8")), ["ci"]);
  assert.deepEqual(await readFile(skill), await readFile(origem));
  assert.deepEqual(JSON.parse(await readFile(instalacao, "utf8")), { raiz });
});

test("o instalador recusa a pasta da skill do próprio repositório como destino", async () => {
  const { pasta, raiz, instalador } = await prepararInstalacao();
  const atalho = join(pasta, "atalho das skills");
  await symlink(join(raiz, "skills"), atalho, "junction");
  await assert.rejects(executar(process.execPath, [instalador, "--so-skill", "--destino", atalho]), { code: 1 });
  await assert.rejects(stat(join(raiz, "skills", "abaqui", "instalacao.json")), { code: "ENOENT" });
});
