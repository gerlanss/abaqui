// SEMA-GOVERNED: contratos/abaqui.sema
// Descrição: Define o endereço local e os limites de leitura e execução.
export const HOST_LOCAL = "127.0.0.1";
export const PORTA_PONTE = 17661;
export const URL_PONTE = "http://" + HOST_LOCAL + ":" + PORTA_PONTE;
export const LIMITE_CONTROLES = 36;
export const LIMITE_PAINEIS = 60;
export const LIMITE_TEXTO = 4500;
export const LIMITE_DIGITACAO = 500;
export const LIMITE_CAPTURA_BASE64 = 4 * 1024 * 1024;
// Além do JPEG, até 36 listas com 20 valores selecionados e seus rótulos escapados em JSON.
export const LIMITE_RESPOSTA = LIMITE_CAPTURA_BASE64 + 3 * 1024 * 1024;
