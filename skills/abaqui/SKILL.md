---
name: abaqui
description: Opera abas reais por conversa no Edge, Chrome e Brave no Windows pela extensão Abaqui e sua CLI local. Use quando o usuário mencionar o Abaqui ou pedir para ler, navegar, preencher formulários, interagir, fechar ou devolver abas.
---

# Abaqui

Execute `node src/agente/cli.js` na raiz do clone do Abaqui. Se houver um `instalacao.json` ao lado deste arquivo, use o caminho indicado em `raiz`. Em uma cópia manual, localize o clone que contém `src/agente/cli.js`.

## Conectar os navegadores

Para instalar ou atualizar o Abaqui e sua skill no Codex, rode `npm run instalar` no clone. Deixe `npm start` em execução para conectar o navegador à CLI. O painel mostra a conexão, as conversas, as tarefas e as abas reservadas.

Uma única instância atende Edge, Chrome e Brave. Em cada navegador desejado, abra `edge://extensions`, `chrome://extensions` ou `brave://extensions`, habilite o modo do desenvolvedor e carregue a mesma pasta `src/extensao` sem compactação. Use **Recarregar** no cartão do Abaqui para aplicar atualizações. A conexão é automática enquanto o agente está ativo. Confira com `node src/agente/cli.js estado`.

## Trabalhar com várias conversas no mesmo navegador

- No Codex, a CLI identifica o chat por `CODEX_THREAD_ID` ou, na ausência dele, `CODEX_SESSION_ID`. Confira o rótulo curto de `conversa` em `estado` e no painel. Mantenha essa identidade durante a tarefa.
- Se o assistente não fornece uma identidade por conversa, gere uma vez um identificador exclusivo, por exemplo com `[guid]::NewGuid().ToString()` no PowerShell. Repita `--conversa ID` em **todos** os comandos do chat, inclusive `estado`, `consultar` e os de encerramento. Outra opção é definir `ABAQUI_CONVERSA` só no ambiente desse chat. A opção explícita tem prioridade sobre a variável, que tem prioridade sobre os IDs do Codex. Sem identificação, os comandos compartilham a sessão local.
- Registre o navegador e o ID de cada aba da conversa. Use `--aba ID` para direcionar as ações. É possível trabalhar em paralelo em abas diferentes. Na mesma aba, aguarde o resultado de cada ação e use a leitura ou captura mais recente daquela aba.
- Se aparecer `ocupada: true`, outra conversa reservou a aba. Abra uma aba própria para o trabalho ou aguarde a devolução. Preserve as reservas das outras conversas. O painel permite ao usuário devolver cada aba separadamente.
- As conversas compartilham logins e dados do perfil. Considere o efeito nas outras tarefas antes de sair de uma conta ou trocar de perfil. Com identidade de conversa, `abrir` preserva a aba ativa por padrão. Só use `abrir --ativar` ou `focar` quando precisar trazer a aba à frente.

## Escolher o destino

- Consulte `node src/agente/cli.js estado` para ver as conexões. Use `--navegador edge`, `--navegador chrome` ou `--navegador brave` conforme o navegador pedido. Com várias conexões, escolha um destino inequívoco antes da ação.
- Para achar uma aba, use `abas --busca TERMO --detalhes --navegador edge`. Confirme a aba pelo título e pelo endereço. Use `focar --aba ID` para trazê-la à frente quando a tarefa pedir acompanhamento visual.
- Use `abrir --url ENDEREÇO --tarefa "Nome curto da tarefa"` para agrupar as abas do mesmo trabalho na janela. Repita o nome nas próximas abas da tarefa. Cada conversa tem seus próprios grupos, mesmo quando os nomes coincidem. Sem `--tarefa`, o grupo é por site e usa o título da página quando disponível. Use `abrir --aba ID --url ENDEREÇO` para navegar em uma aba identificada e `focar --aba ID --tarefa "Nome"` para nomear um grupo existente.

## Ler e interagir

Comece pela leitura que responda à pergunta. Para consultar preço, prazo ou total, leia os campos diretamente. Reserve a captura para gráficos, controles visuais ou informações que a leitura não alcançar.

Use `ler --aba ID --conteudo` para ler o texto visível. A resposta inclui `leitura` e os controles numerados, entre eles abas e botões ARIA e campos editáveis. Se houver `continuar`, use `ler --aba ID --continuar UUID` para buscar a próxima parte. A continuação preserva `--conteudo` e `--formulario`. Use a referência e o ID do controle da resposta mais recente da mesma aba.

```powershell
node src/agente/cli.js ler --aba ID --conteudo --navegador edge
node src/agente/cli.js clicar --aba ID --leitura UUID --controle N --navegador edge
```

`clicar` segue links da mesma origem e aciona botões. Use `preencher` com `--texto` para campos de texto, inclusive `contenteditable`, e `selecionar` com `--opcao` para uma opção da leitura. Leia de novo após uma mudança de página ou de controle. Se a leitura ficar inválida, revise o alvo antes de tentar novamente.

Para resumir matérias, abra as páginas pedidas, verifique o endereço final e leia o corpo antes de resumir. Linke as páginas que efetivamente leu.

## Conferir se a página está pronta

- Confira `pagina.carregada`, `pagina.estavel` e a presença do conteúdo esperado. Uma tela de login ou verificação também pode estar estável. Se o site exigir intervenção humana, preserve a aba e avise o usuário.
- Se `estavel` for falso, confira `pagina.aviso` e faça outra leitura. Para uma página lenta, use `--estavel-ms 1200` para pedir um intervalo maior sem mudanças, entre 200 e 3000 ms. `pagina.esperaMs` registra o tempo de observação. O site ainda pode mudar depois.

## Preencher e conferir formulários

- Descubra os rótulos com `ler --aba ID --listar-campos`, sem trazer valores. Use `ler --aba ID --campo "Sua oferta" --campo "Total" --campo "Prazo"` com os nomes reais da tela. A comparação usa o rótulo inteiro e ignora acentos, maiúsculas e espaços extras. Confira o ID quando o rótulo se repetir.
- A filtragem ocorre na extensão antes da paginação. Use `--continuar UUID` sem repetir o filtro e confira `camposAusentes` na última parte. Se um rótulo faltar, confira a lista novamente. Um campo ausente não vale zero. Faça consultas de texto ou imagem separadamente.
- Ao editar, peça os campos relacionados na mesma ação. Exemplo para rótulos já confirmados no site.

```powershell
node src/agente/cli.js preencher --aba ID --leitura UUID --controle N --texto "123,45" --ler --campo "Sua oferta" --campo "Total" --estavel-ms 1200 --navegador chrome
```

- Confira `pagina.formularioEstavel`, os valores retornados e o prazo. Uma oferta e um total podem diferir por taxas. Se ainda houver divergência, releia apenas os campos e entenda o cálculo antes de enviar. A estabilidade não garante que o valor esteja correto.
- Use `ler --aba ID --formulario` apenas quando precisar dos valores, opções selecionadas, marcações ou estados dos campos. A resposta pode incluir dados privados.
- Use `preencher` para substituir o valor inteiro. Em campos nativos, a edição termina ao sair do campo, permitindo que a página recalcule totais. Entradas `number` aceitam `1234,56`. Para campos com máscara, inclusive `tel`, respeite o formato exibido pelo site.
- Para digitar após um clique visual, acrescente `--ler --formulario` ao clique e confira `emFoco` quando disponível. Use `digitar --aba ID --texto TEXTO` para inserir no cursor ou substituir a seleção. Em `number`, o valor inteiro é substituído.
- Acrescente `--ler`, `--capturar` ou ambos a uma ação para conferir o resultado na mesma chamada. A captura fica em `quadro`. Se aparecer `erroLeitura` ou `erroCaptura`, verifique se a ação já foi executada antes de repeti-la.

## Rolar ou usar a imagem da aba

- Em falhas transitórias o Abaqui pode repetir só a captura uma vez. Confira `tentativas` na imagem ou `quadro.tentativas` na ação combinada. Se `executada` for verdadeiro e aparecer `erroCaptura` ou `erroLeitura`, confira a aba sem repetir a ação. Isso é especialmente importante após um envio.
- `rolar --aba ID --pixels N` move a janela. Para um painel interno, consulte `paineis --aba ID` e passe o valor de `lista` e o `id` escolhido em `rolar --aba ID --paineis UUID --painel N --pixels N`.
- Use `capturar --aba ID` para ver a área visível da aba, inclusive em segundo plano. A CLI retorna o arquivo de imagem, suas dimensões e o identificador da captura. Para clicar em um ponto, use `clicar-ponto --aba ID --captura UUID --x X --y Y` com as coordenadas em pixels da própria imagem. Gere outra captura após uma interação ou mudança da área visível.

## Recuperar uma operação interrompida

Se a CLI informar um identificador de operação pendente, use `consultar --id UUID` na mesma conversa. A consulta pode recuperar a confirmação após a reconexão sem repetir o comando. Se o resultado seguir pendente, aguarde e consulte novamente. Se for indeterminado, desconhecido ou houver erro, confira a identidade da conversa e o estado da aba antes de reemitir uma ação.

## Fechar ou devolver a aba ao concluir

Antes da resposta final, inclusive em tarefas interrompidas ou só de leitura, confira o navegador e o ID de cada aba usada. Escolha uma das ações abaixo diretamente pela CLI. O fechamento funciona em segundo plano. Não use controle do computador, atalhos como Ctrl+W ou cliques na barra do navegador para fechar abas.

- Para manter uma aba aberta, use `devolver --aba ID`. Isso encerra o controle, remove o ponteiro e o selo **ON** e devolve a aba ao usuário.
- Para encerrar uma aba temporária que você criou nesta tarefa, use `liberar --aba ID` diretamente. Se o Abaqui ainda a gerencia, ela será fechada. Caso contrário, ela será preservada. Confira `fechada` no resultado.
- Para solicitar o fechamento de uma aba gerenciada específica, use `fechar --aba ID`. Verifique `abertaPeloAbaqui` em `abas`, inclusive após uma recarga. Evite `devolver` antes de fechar, pois isso libera o vínculo.
- Para uma aba pessoal, devolvida ou sem vínculo verificável, só feche se o usuário tiver pedido explicitamente para fechar aquela aba. Confirme o alvo com `abas --detalhes`, use `ler --aba ID` e passe a leitura mais recente em `fechar --aba ID --leitura UUID`. A referência vence em dois minutos e perde a validade se o documento ou o endereço mudar. Se o alvo for incerto, preserve a aba.

Em todos os comandos, informe o navegador escolhido, por exemplo `node src/agente/cli.js fechar --aba ID --navegador chrome`. Se houver um aviso de alterações não salvas ou se a extensão recusar o fechamento, informe o resultado e preserve a decisão do usuário.

## Restabelecer a conexão

Se a ponte ou a extensão não reconhecer as opções da v0.10.0, preserve a identidade do chat e os filtros pedidos. Coordene a interrupção com o usuário se houver outras tarefas em andamento. Reinicie a ponte atualizada com `npm start` e recarregue a extensão em cada navegador. Após a recarga, as abas auxiliares confirmadas podem aparecer como **Pausada**. Confirme os IDs e faça uma nova leitura ou captura para retomar. Consulte o README para a instalação e `node src/agente/cli.js --ajuda` para os argumentos.
