// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Exibe a conexão local e permite devolver a aba em controle.
const sinal = document.getElementById("estado-conexao");
const titulo = document.getElementById("titulo-aba");
const origem = document.getElementById("origem-aba");
const soltar = document.getElementById("soltar");
const estado = document.getElementById("estado");
let atualizando = false;

function exibir({ conectado, aba }) {
  sinal.textContent = conectado ? "Conexão local" : "Agente indisponível";
  sinal.dataset.ligado = conectado;
  titulo.textContent = aba?.titulo ?? "Nenhuma aba em controle";
  origem.textContent = aba?.origem ?? "";
  origem.hidden = !aba?.origem;
  soltar.hidden = !aba;
  estado.hidden = Boolean(conectado && aba);
  estado.textContent = conectado
    ? "Peça a tarefa no Codex ou no assistente conectado."
    : "Inicie o Abaqui no terminal com npm start.";
}

async function atualizar(tipo = "estadoPainel") {
  if (atualizando) return;
  atualizando = true;
  soltar.disabled = true;
  try {
    const resposta = await chrome.runtime.sendMessage({ tipo });
    if (!resposta || resposta.erro) throw new Error(resposta?.erro ?? "Não foi possível consultar o Abaqui.");
    exibir(resposta);
  } catch (erro) {
    estado.hidden = false;
    estado.textContent = erro.message;
  } finally {
    soltar.disabled = false;
    atualizando = false;
  }
}

soltar.addEventListener("click", () => atualizar("devolverControle"));
await atualizar();
setInterval(atualizar, 1200);
