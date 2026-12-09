# Abaqui

O Abaqui controla páginas web no Edge, no Chrome e no Brave por comandos locais. O painel lateral também oferece um agente com modelo local que lê a página, executa interações solicitadas e permite pausar ou encerrar a tarefa.

## Rodar no Windows

O projeto requer Node.js 22 ou posterior, Ollama no PATH e um navegador com suporte à barra lateral de extensões.

```powershell
git clone https://github.com/gerlanss/abaqui.git
Set-Location abaqui
npm ci
npm run preparar
npm start
```

`npm run preparar` baixa os pesos públicos de `qwen2.5:1.5b` para `.abaqui/modelos`. Rode essa etapa uma vez por modelo. `npm start` inicia a ponte e uma instância dedicada do Ollama que roda em modo local.

1. Abra `edge://extensions`, `chrome://extensions` ou `brave://extensions`, habilite **Modo do desenvolvedor**, clique em **Carregar sem compactação** e escolha a pasta `src/extensao` na raiz do clone. Para atualizar a extensão carregada, use **Recarregar** no cartão do Abaqui.
2. Abra `http://127.0.0.1:17661/demo`. Clique no ícone do Abaqui na barra do navegador para vincular essa aba.
3. O painel se conecta automaticamente com o agente local. Peça **Seleciona novembro e me diz o total que aparece depois**.
4. Clique em **Iniciar tarefa** e acompanhe o resultado do relatório fictício. Perguntas sobre o conteúdo usam a leitura da aba. Ações comuns pedidas explicitamente seguem direto. O painel pede confirmação quando a ação fica fora do pedido claro ou envolve um envio ou efeito relevante. **Ctrl+C** no terminal encerra a ponte e o modelo.

## Controlador de navegador

Carregue a extensão 0.2.5 da mesma pasta em cada navegador. Um único `npm start` atende Edge, Chrome e Brave ao mesmo tempo. Ao atualizar de uma versão anterior, reinicie o agente local e recarregue a extensão nos navegadores em que ela já estiver instalada.

`estado` lista os navegadores conectados. Use `--navegador edge`, `--navegador chrome` ou `--navegador brave` para escolher onde executar cada comando. Com apenas uma conexão, essa opção é opcional. O clique no ícone é usado para vincular uma aba ao painel do modelo local.

```powershell
node src/agente/cli.js estado
node src/agente/cli.js abas --busca Abaqui --navegador brave
node src/agente/cli.js focar --url http://127.0.0.1:17661/demo --navegador edge
```

`abrir` navega para um endereço HTTP ou HTTPS. `ler` devolve o identificador da aba, uma referência temporária e os controles visíveis. Use esses identificadores em `clicar`, `preencher` ou `selecionar`. `rolar` recebe um valor em pixels. `node src/agente/cli.js --ajuda` mostra os argumentos.

O cliente fala por um pipe do Windows. O agente autentica a extensão e o cliente com uma identidade local temporária, ignorada pelo Git. As mensagens do navegador ficam no endereço `127.0.0.1`. `focar` retorna apenas o estado da aba. `ler --conteudo` entrega o texto visível ao processo que chamou o comando. Vários clientes locais podem enviar comandos. A extensão executa um por vez em cada navegador e uma nova leitura da mesma aba atualiza a referência usada nas interações.

O ícone verde do Abaqui recebe o selo **ON** na aba em controle. Um indicador também aparece dentro da página. O ponteiro fica visível durante o controle e se move até o alvo antes de clicar, preencher ou selecionar. As novas abas abertas pelo controlador entram no grupo **Abaqui**.

Ao terminar de usar uma aba, chame `liberar`. O comando fecha uma aba que o Abaqui abriu e que ainda está sob seu controle de grupo. Em uma aba existente, ele retira o indicador e o ponteiro e devolve o controle.

```powershell
node src/agente/cli.js liberar --aba ID --navegador edge
```

Com o agente desligado, a extensão aguarda o serviço local antes de abrir o WebSocket. `npm start` restabelece o agente e a extensão tenta se reconectar automaticamente.

Para iniciar só o controlador, use `node src/agente/iniciar.js --controlador`.

## Skill

Copie a pasta `skills/abaqui` para o diretório de skills do teu assistente. No Codex, chama `$abaqui` em um chat novo. A skill orienta o uso da CLI local e a escolha do navegador em cada comando. [Arquivo da skill](skills/abaqui/SKILL.md)

## Acesso e privacidade

- O clique na barra concede acesso temporário à aba por `activeTab`. Ao trocar de origem, é preciso vincular a nova página. A extensão usa apenas o documento principal e limita os controles que o modelo pode escolher.
- O painel e o agente se comunicam em `127.0.0.1`. A política da extensão bloqueia conexões com outros endereços. A ponte confere a origem da extensão e cria uma credencial temporária por sessão. O painel usa o clique na barra para vincular uma aba. Para o controlador, aplica-se o acesso a sites concedido pelo navegador ao carregar a extensão.
- A sessão de inferência desativa a nuvem do Ollama e direciona o tráfego HTTP externo a um endereço local sem serviço. O modelo recebe texto limitado e rótulos dos controles. A credencial da sessão, os pedidos e os resultados ficam em memória na aplicação.
- Clicar ou digitar em um site autorizado pode fazer o próprio site transmitir dados, conforme seu funcionamento. A confirmação mostra a ação, o valor de preenchimento e o destino quando disponível.

## Verificar

`npm test` valida a conexão automática, o escopo de rede, o fluxo do painel e a entrega autenticada de comandos. O contrato Sema está em `contratos/abaqui.sema`.

O teste de navegador usa um perfil isolado, tráfego HTTP externo bloqueado pelo proxy local de teste e o mesmo modelo do aplicativo. Para reproduzir, prepare o modelo, encerre `npm start` e use os comandos abaixo.

```powershell
npm install --prefix .abaqui/ferramentas --cache .abaqui/cache-npm --no-audit --no-fund playwright
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path (Get-Location).Path '.abaqui/navegadores'
node .abaqui/ferramentas/node_modules/playwright/cli.js install chromium
node testes/navegador.js
node testes/navegador.js --edge
node testes/controlador-navegador.js
node testes/controlador-navegador.js --todos
```

O teste do controlador com `--todos` usa os três navegadores instalados, em perfis isolados conectados à mesma instância de teste. No teste `navegador.js`, `--agente-ativo` usa o agente local já em execução.

## Apoio

Se o Abaqui te ajuda, apoie o projeto no Ko-fi: https://ko-fi.com/otimitare
