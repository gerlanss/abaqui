// As APIs do navegador podem não resolver a promessa quando a aba trava.
// Use somente em operações de observação, que não alteram o site.
export async function comPrazo(acao, tempo, erro) {
  if (tempo <= 0) throw erro;
  let timer;
  const prazo = new Promise((_, rejeitar) => {
    timer = setTimeout(() => rejeitar(erro), tempo);
  });
  try {
    return await Promise.race([acao(), prazo]);
  } finally {
    clearTimeout(timer);
  }
}
