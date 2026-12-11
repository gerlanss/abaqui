<p align="center">
  <img src="src/extensao/icones/abaqui-128.png" alt="Abaqui logo" width="128">
</p>

# Abaqui

**[☕ Support on Ko-fi](https://ko-fi.com/otimitare)**

![Version](https://img.shields.io/badge/version-0.6.0-blue)
![Node.js](https://img.shields.io/badge/node-%3E%3D22-green)
![Platform](https://img.shields.io/badge/platform-Windows-blue)

Abaqui is a local bridge between your assistant and Microsoft Edge, Chrome or Brave on Windows. The assistant sends a command through the CLI, and the extension runs it in the selected browser. The side panel shows the connection and lets you return control of the tab.

![Abaqui selecting November in the local demo, with the extension panel showing the tab under control](assets/readme/abaqui-demo.png)

## Quick start

Requires Node.js 22 or later and a browser with extension side panel support. One bridge serves all three browsers.

```powershell
git clone https://github.com/gerlanss/abaqui.git
Set-Location abaqui
npm run instalar
npm start
```

1. Open `edge://extensions`, `chrome://extensions` or `brave://extensions`.
2. Enable **Developer mode**, choose **Load unpacked** and select `src/extensao` from this repository.
3. Open the side panel from the Abaqui toolbar icon and check **Conexão local**. Try the fictional orders report at `http://127.0.0.1:17661/demo`.

Run `npm run instalar` again after updating the checkout. Restart the bridge and use **Reload** on the extension card. **Ctrl+C** stops the bridge.

## Use with an assistant

`npm run instalar` installs the Node dependencies and installs or updates the Abaqui skill under `$CODEX_HOME/skills`, or `~/.codex/skills` by default. It records the current checkout path so the skill can find the CLI. In Codex, call `$abaqui` in a new chat. [Skill file](skills/abaqui/SKILL.md)

To install only the skill from PowerShell, run `npm.cmd run instalar -- --so-skill`. For another assistant, point `--destino` to its skills directory. The installer adds the `abaqui` folder there.

```powershell
npm.cmd run instalar -- --so-skill --destino "C:\path\to\skills"
```

`estado` lists connected browsers. If more than one is connected, choose one with `--navegador edge`, `--navegador chrome` or `--navegador brave`. Run `node src/agente/cli.js --ajuda` for the available commands.

```powershell
node src/agente/cli.js estado
node src/agente/cli.js abas --busca pedidos --detalhes --navegador edge
node src/agente/cli.js ler --aba ID --conteudo --navegador edge
node src/agente/cli.js devolver --aba ID --navegador edge
```

`ler` returns controls from the main document, including ARIA tabs, ARIA buttons and editable fields. Add `--conteudo` to get visible text. Use the reading ID with `clicar`, `preencher` or `selecionar`.

Each response includes up to 36 controls and, when requested, up to 4,500 characters of text. `cortes.controles` and `cortes.texto` tell you which parts of the reading need to continue. The next response keeps the content setting and returns a fresh reading ID for its controls. Join the `texto` fragments directly.

```powershell
node src/agente/cli.js ler --aba ID --continuar UUID --navegador edge
```

## Name tab groups by task

Use `abrir --tarefa` with a short name that describes the work. Tabs opened with the same task in the same browser window share a group, even when the work spans multiple sites. Without a task name, Abaqui groups new tabs by site and uses the page title when available.

```powershell
node src/agente/cli.js abrir --url http://127.0.0.1:17661/demo --tarefa "Revisão de entregas" --navegador edge
node src/agente/cli.js focar --aba ID --tarefa "Revisão de entregas" --navegador edge
```

Use `focar --tarefa` on a tab in an existing group to give the group a task name. If the task already has another Abaqui group in the same window, a selected tab managed by Abaqui moves to that group.

## Scroll a window or an inner panel

`rolar --aba ID --pixels N` scrolls the window. For an inner panel, use `paineis` to find it by label, position or scrollable height. Pass the UUID from `lista` and the panel's `id` to `rolar`. The response reports the new position and the actual offset, including zero at the scroll boundary.

```powershell
node src/agente/cli.js paineis --aba ID --navegador edge
node src/agente/cli.js rolar --aba ID --paineis UUID --painel 2 --pixels 500 --navegador edge
```

## Check an interrupted operation

If the connection breaks or the response times out while a command is in flight, the CLI reports the operation and request ID. Look up that ID before deciding whether to run another command.

```powershell
node src/agente/cli.js consultar --id UUID
```

The operation can be `pendente` (pending), `concluida` (completed), `erro` (failed), `indeterminada` (unconfirmed) or `desconhecida` (unknown). A late confirmation can update the result after reconnection. For an unconfirmed or failed operation, check the tab for any effect before retrying. The bridge keeps recent results in memory for up to two minutes, within its storage limit. Restarting the bridge clears that history.

## Capture a tab or click a point

Use `capturar` to see a chart, canvas or other visual control, including in a background tab. The CLI saves a JPEG in `.abaqui/capturas` and reports its path, dimensions and capture ID. Use `--arquivo FILE.jpg` to choose a different path for a single capture.

```powershell
node src/agente/cli.js capturar --aba ID --navegador edge
node src/agente/cli.js capturar --aba ID --quadros 5 --intervalo 1000 --navegador edge
node src/agente/cli.js clicar-ponto --aba ID --captura UUID --x 640 --y 380 --navegador edge
```

For a point click, use the latest capture ID and coordinates in JPEG pixels, measured from the top-left corner. Capture again after a click or a viewport change. The browser may show a debugger notice during visual control.

## Return control of the tab

The **ON** badge, the in-page indicator and the pointer show which tab Abaqui controls. **Devolver controle** in the panel ends visual control and keeps the tab open. In the CLI, `devolver` does the same. `liberar` can close a tab Abaqui opened and still manages.

## Privacy

The CLI connects through a local Windows pipe. The extension connects to the bridge at `127.0.0.1` using a temporary credential. The bridge returns page readings and images to the requesting local client. The assistant you connect has its own data handling settings. Captures saved by the CLI stay on disk at the path it reports.

## Verify

`npm test` verifies the local scope, authentication and typed commands. The Sema contract is in `contratos/abaqui.sema`. The end-to-end test uses the local demo in isolated browser profiles.

```powershell
npm install --prefix .abaqui/ferramentas --cache .abaqui/cache-npm --no-audit --no-fund playwright
node testes/controlador-navegador.js
node testes/controlador-navegador.js --todos
```

`--todos` uses the installed copies of Edge, Chrome and Brave with the same test bridge.

## License

MIT. See [LICENSE](LICENSE).
