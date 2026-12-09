---
name: abaqui
description: Opera abas reais no Edge, Chrome e Brave no Windows pela extensão Abaqui e sua CLI local. Use quando o usuário mencionar o Abaqui ou pedir para ler, navegar ou interagir com as abas abertas no computador dele.
---

# Abaqui

Execute `node src/agente/cli.js` na raiz do clone do Abaqui. Se houver um `instalacao.json` ao lado deste arquivo, use o caminho indicado em `raiz`. Em uma cópia manual, localize o clone que contém `src/agente/cli.js`.

## Conectar os navegadores

Para instalar ou atualizar o Abaqui e sua skill no Codex, rode `npm run instalar` no clone. Deixe `npm start` em execução para conectar o navegador à CLI. O painel do navegador mostra o estado da ponte e a aba em uso.

Uma única instância atende Edge, Chrome e Brave. Em cada navegador desejado, abra `edge://extensions`, `chrome://extensions` ou `brave://extensions`, habilite o modo do desenvolvedor e carregue a mesma pasta `src/extensao` sem compactação. Use **Recarregar** no cartão do Abaqui para aplicar atualizações. A conexão é automática enquanto o agente está ativo. Confira com `node src/agente/cli.js estado`.

## Escolher o destino

- Consulte `node src/agente/cli.js estado` para ver as conexões. Use `--navegador edge`, `--navegador chrome` ou `--navegador brave` conforme o navegador pedido. Com várias conexões, escolha um destino inequívoco antes da ação.
- Para achar uma aba, use `abas --busca TERMO --detalhes --navegador edge`. Confirme a aba pelo título e pelo endereço. Use `focar --aba ID` para trazê-la à frente quando a tarefa pedir acompanhamento visual.
- Use `abrir --url ENDEREÇO --tarefa "Nome curto da tarefa"` para abrir e agrupar as abas do mesmo trabalho na janela. Repita o nome nas próximas abas da tarefa. Sem `--tarefa`, o grupo é por site e usa o título da página quando disponível. Use `abrir --aba ID --url ENDEREÇO` para navegar em uma aba identificada e `focar --aba ID --tarefa "Nome"` para nomear um grupo existente.

## Ler e interagir

Use `ler --aba ID --conteudo` para ler o texto visível. A resposta inclui `leitura` e os controles numerados, entre eles abas e botões ARIA e campos editáveis. Se houver `continuar`, use `ler --aba ID --continuar UUID` para buscar a próxima parte. A continuação preserva `--conteudo`. Use a referência e o ID do controle da resposta mais recente da mesma aba.

```powershell
node src/agente/cli.js ler --aba ID --conteudo --navegador edge
node src/agente/cli.js clicar --aba ID --leitura UUID --controle N --navegador edge
```

`clicar` segue links da mesma origem e aciona botões. Use `preencher` com `--texto` para campos de texto, inclusive `contenteditable`, e `selecionar` com `--opcao` para uma opção da leitura. Leia de novo após uma mudança de página ou de controle. Se a leitura ficar inválida, revise o alvo antes de tentar novamente.

Para resumir matérias, abra as páginas pedidas, verifique o endereço final e leia o corpo antes de resumir. Linke as páginas que efetivamente leu.

## Rolar ou usar a imagem da aba

- `rolar --aba ID --pixels N` move a janela. Para um painel interno, consulte `paineis --aba ID` e passe o valor de `lista` e o `id` escolhido em `rolar --aba ID --paineis UUID --painel N --pixels N`.
- Use `capturar --aba ID` para ver a área visível da aba, inclusive em segundo plano. A CLI retorna o arquivo de imagem, suas dimensões e o identificador da captura. Para clicar em um ponto, use `clicar-ponto --aba ID --captura UUID --x X --y Y` com as coordenadas em pixels da própria imagem. Gere outra captura após uma interação ou mudança da área visível.

## Recuperar uma operação interrompida

Se a CLI informar um identificador de operação pendente, consulte `consultar --id UUID`. A consulta pode recuperar a confirmação após a reconexão sem repetir o comando. Se o resultado seguir pendente, aguarde e consulte novamente. Se for indeterminado, desconhecido ou houver erro, confira o estado da aba antes de reemitir uma ação.

## Devolver a aba ao concluir

Ao concluir ou interromper a tarefa, devolva o controle de cada aba usada, no mesmo navegador. Faça isso antes da resposta final, inclusive quando a tarefa for só de leitura. Use `devolver --aba ID --navegador edge`, ajustando o navegador ao pedido. A aba fica aberta e o Abaqui retira o ponteiro e o selo **ON**. Para encerrar uma aba auxiliar criada pelo Abaqui, use `liberar --aba ID` com o navegador escolhido.

## Restabelecer a conexão

Se o agente responder e um navegador estiver ausente de `estado`, confira a instalação da extensão nesse navegador e recarregue o cartão do Abaqui. O README do projeto descreve a instalação e a recarga. Para conferir argumentos, use `node src/agente/cli.js --ajuda`.
