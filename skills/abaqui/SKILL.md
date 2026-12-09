---
name: abaqui
description: Opera abas reais no Edge, Chrome e Brave no Windows pela extensão Abaqui e sua CLI local. Use quando o usuário mencionar o Abaqui ou pedir para navegar, ler páginas, interagir com controles ou gerenciar abas no navegador dele.
---

# Abaqui

Execute os comandos na raiz do projeto Abaqui. O caminho usado nesta instalação é `C:\GitHub\abaqui`. Em outro local, use a raiz do clone que contém `src/agente/cli.js`. Faça as ações no navegador pela CLI local.

## Conectar os navegadores

Na raiz do projeto, rode `npm ci` na primeira instalação e deixe `npm start` em execução. Envie as tarefas no Codex ou no assistente conectado. O painel do navegador mostra o estado da ponte e da aba em uso.

Uma única instância atende Edge, Chrome e Brave. Em cada navegador desejado, abra `edge://extensions`, `chrome://extensions` ou `brave://extensions`, habilite o modo do desenvolvedor e carregue a mesma pasta `src/extensao` sem compactação. Use **Recarregar** no cartão do Abaqui para aplicar atualizações. A conexão é automática enquanto o agente está ativo. Confira com `node src/agente/cli.js estado`.

## Escolher o destino

- Consulte `node src/agente/cli.js estado` para ver as conexões. Use `--navegador edge`, `--navegador chrome` ou `--navegador brave` conforme o navegador pedido. Com várias conexões, escolha um destino inequívoco antes da ação.
- Para achar uma aba, use `abas --busca TERMO --detalhes --navegador edge`. Confirme a aba pelo título e pelo endereço. Use `focar --aba ID` para trazê-la à frente quando a tarefa pedir acompanhamento visual.
- Use `abrir --url ENDEREÇO` para uma nova aba, que entra no grupo **Abaqui**. Acrescente `--aba ID` para navegar em uma aba já identificada.

## Ler e interagir

Use `ler --aba ID --conteudo` para ler o texto visível. A resposta inclui `leitura` e os controles numerados. No Edge, use a mesma aba e a leitura recente para acionar o controle.

```powershell
node src/agente/cli.js ler --aba ID --conteudo --navegador edge
node src/agente/cli.js clicar --aba ID --leitura UUID --controle N --navegador edge
```

`clicar` segue links da mesma origem e aciona botões. Use `preencher` com `--texto` para campos de texto, `selecionar` com `--opcao` para uma opção da leitura e `rolar` com `--pixels` para deslocar a página. Leia de novo após uma mudança de página ou de controle. Se a leitura ficar inválida, revise o alvo antes de tentar novamente.

Para resumir matérias, abra as páginas pedidas, verifique o endereço final e leia o corpo antes de resumir. Linke as páginas que efetivamente leu.

## Devolver a aba ao concluir

Ao concluir ou interromper a tarefa, devolva o controle de cada aba usada, no mesmo navegador. Faça isso antes da resposta final, inclusive quando a tarefa for só de leitura. Use `devolver --aba ID --navegador edge`, ajustando o navegador ao pedido. A aba fica aberta e o Abaqui retira o ponteiro e o selo **ON**. Para encerrar uma aba auxiliar criada pelo Abaqui, use `liberar --aba ID` com o navegador escolhido.

## Restabelecer a conexão

Se o agente responder e um navegador estiver ausente de `estado`, confira a instalação da extensão nesse navegador e recarregue o cartão do Abaqui. O README do projeto descreve a instalação e a recarga. Para conferir argumentos, use `node src/agente/cli.js --ajuda`.
