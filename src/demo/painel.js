// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Atualiza o total fictício conforme o mês escolhido.
const mes = document.querySelector("#mes");
const total = document.querySelector("#total");
const valores = ["1.480,00", "2.360,00", "1.920,00"];

mes.addEventListener("change", () => {
  total.textContent = mes.options[mes.selectedIndex].text + " · Total de R$ " + valores[mes.selectedIndex];
});
