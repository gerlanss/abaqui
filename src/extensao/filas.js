// As operações da mesma chave respeitam a ordem de chegada. Chaves distintas
// prosseguem em paralelo e uma falha não bloqueia o próximo pedido.
export function criarFilaPorChave() {
  const filas = new Map();
  return function enfileirar(chave, executar) {
    const anterior = filas.get(chave) ?? Promise.resolve();
    const atual = anterior.then(executar);
    const fim = atual.catch(() => {}).finally(() => {
      if (filas.get(chave) === fim) filas.delete(chave);
    });
    filas.set(chave, fim);
    return atual;
  };
}
