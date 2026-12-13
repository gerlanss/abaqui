<p align="center">
  <img src="src/extensao/icones/abaqui-128.png" alt="Abaqui logo" width="128">
</p>

# Abaqui

**[☕ Support on Ko-fi](https://ko-fi.com/otimitare)**

![Version](https://img.shields.io/badge/version-0.8.0-blue)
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

Each response includes up to 36 controls and, when requested, up to 4,500 characters of text. `cortes.controles` and `cortes.texto` tell you which parts of the reading need to continue. The next response keeps the `--conteudo` and `--formulario` settings and returns a fresh reading ID for its controls. Join the `texto` fragments directly.

```powershell
node src/agente/cli.js ler --aba ID --continuar UUID --navegador edge
```

## Fill and check forms

Use `ler --formulario` when you need the current values, checked states, selected options and disabled or read-only fields. After a visual click, `clicar-ponto --ler --formulario` marks the focused control with `emFoco` if it appears in the reading.

Values are limited to 500 characters each. Check `valorCortado` and `selecaoCortada` for truncated values and selections. Abaqui skips password inputs and fields marked for passwords, one-time codes or payment cards through `autocomplete`. Other fields can still contain private information.

```powershell
node src/agente/cli.js ler --aba ID --formulario --navegador edge
node src/agente/cli.js preencher --aba ID --leitura UUID --controle 3 --texto "1.234,56" --ler --formulario --navegador edge
node src/agente/cli.js digitar --aba ID --texto "10" --ler --formulario --navegador edge
```

`preencher` replaces a field's contents and leaves native inputs and text areas so the site can apply formatting and recalculate totals. After a visual click, `digitar` inserts plain text at the cursor or replaces the selection and keeps the field focused. It works in the main document, including open shadow roots.

Both commands replace the entire value of a native number input, accept `1234.56`, `1234,56` or `1.234,56`, and check the browser's minimum, maximum and step before changing it. For masked text or telephone fields, use the format shown on the site and check the calculated values with `--ler --formulario`.

## Get the result in one call

Add `--ler`, `--capturar` or both to `abrir`, `focar`, `rolar`, `clicar`, `clicar-ponto`, `preencher`, `digitar` or `selecionar`. You can also use `ler --capturar` to pair a reading with a JPEG.

```powershell
node src/agente/cli.js abrir --url http://127.0.0.1:17661/demo --ler --conteudo --capturar --navegador edge
```

The response includes a fresh reading ID for `--ler` and capture details under `quadro` for `--capturar`. If the page redirects to another origin or the requested observation fails, check `erroLeitura` or `erroCaptura`. The response keeps the action confirmation so you can check the tab before retrying.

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

For a point click, use the latest capture ID and coordinates in JPEG pixels, measured from the top-left corner. A capture lasts up to 60 seconds (`validaAte`). Abaqui tolerates scroll drift below one CSS pixel. Capture again after a click, navigation, scrolling or a viewport change. The browser may show a debugger notice during visual control.

## Close a tab or return control

The **ON** badge, in-page indicator and pointer show which tab Abaqui controls. Use the browser and tab ID from `abas`. The extension closes the specified tab directly, including in the background, without keyboard shortcuts or desktop control.

| Command | Result |
| --- | --- |
| `devolver --aba ID` | Keeps the tab open and gives it back to the user. The panel's **Devolver controle** button does the same. |
| `liberar --aba ID` | Closes a tab Abaqui opened and still manages. Returns any other tab to the user. |
| `fechar --aba ID` | Closes a managed tab by ID. Reports an error if Abaqui cannot verify ownership. |
| `fechar --aba ID --leitura UUID` | Closes a personal or previously returned tab when the user explicitly requests it. First run `ler --aba ID` and verify the target. |

```powershell
node src/agente/cli.js abas --busca relatorio --detalhes --navegador edge
node src/agente/cli.js fechar --aba ID --navegador edge
```

Check `fechada` in the response. To close a temporary tab, use `liberar` or `fechar` directly. Calling `devolver` first releases ownership. A reading used for closing must be the latest one for the same tab, document and URL, and less than two minutes old.

After an extension reload, Abaqui can recognize a managed tab by matching its tab, window, group and document IDs. It stores only those identifiers locally for this check and clears the record when the tab closes or is returned. Private browsing tabs are excluded from recovery. A matching title, group name or URL alone is insufficient.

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
