// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Define os endereços locais e os limites de leitura e execução.
export const HOST_LOCAL = "127.0.0.1";
export const PORTA_PONTE = 17661;
export const PORTA_MODELO = 17662;
export const URL_PONTE = "http://" + HOST_LOCAL + ":" + PORTA_PONTE;
export const URL_MODELO = "http://" + HOST_LOCAL + ":" + PORTA_MODELO;
export const MODELO_PADRAO = "qwen2.5:1.5b";
export const LIMITE_PEDIDO = 1600;
export const LIMITE_PASSOS = 8;
export const LIMITE_CONTROLES = 36;
export const LIMITE_TEXTO = 4500;
export const LIMITE_DIGITACAO = 500;
export const ACOES = Object.freeze(["clicar", "preencher", "selecionar", "abrir", "responder"]);
