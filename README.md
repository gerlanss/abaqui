<p align="center">
  <img src="src/extensao/icones/abaqui-128.png" alt="Abaqui logo" width="128">
</p>

# Abaqui

**[☕ Support on Ko-fi](https://ko-fi.com/otimitare)**

![Version](https://img.shields.io/badge/version-0.10.1-blue)
![Node.js](https://img.shields.io/badge/node-%3E%3D22-green)
![Platform](https://img.shields.io/badge/platform-Windows-blue)

Abaqui is a local bridge between your assistant and Microsoft Edge, Chrome or Brave on Windows. Multiple chats can work in separate tabs of the same signed-in browser. The side panel groups tabs by conversation and lets you take back any one of them.

<p align="center">
  <img width="62%" src="assets/readme/abaqui-demo.png" alt="Abaqui selecting November in the local orders demo">
  <img width="35%" src="assets/readme/abaqui-conversas.png" alt="Abaqui showing separate chats for November and December orders, with a return button for each tab">
</p>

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

To update, finish any active tasks, stop the previous bridge with **Ctrl+C** and update the checkout. Run `npm run instalar`, then `npm start` and use **Reload** on each extension card. The CLI rejects field filters and custom stability settings if the bridge or extension is too old to honor them.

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

## Work in several chats at once

Codex chats get separate identities automatically when the CLI receives `CODEX_THREAD_ID` or `CODEX_SESSION_ID`. Run `estado` to match your chat to its short label in the panel. Each chat can reserve multiple tabs, even when two chats use the same task name.

In other clients, choose a unique, stable ID per chat. Pass it on **every** call, including `consultar` and cleanup. The CLI checks `--conversa`, `ABAQUI_CONVERSA`, `CODEX_THREAD_ID` and `CODEX_SESSION_ID` in that order. Without any of them, commands share the original local session and opening a tab activates it.

For example, open the demo in two PowerShell sessions. Keep both tabs open while you inspect the side panel, then replace `ID` in each return command with the `aba` value from that terminal.

```powershell
# Terminal 1
$env:ABAQUI_CONVERSA = [guid]::NewGuid().ToString()
node src/agente/cli.js abrir --navegador chrome --url http://127.0.0.1:17661/demo --tarefa "Orders" --ler
node src/agente/cli.js devolver --navegador chrome --aba ID
```

```powershell
# Terminal 2
node src/agente/cli.js abrir --navegador chrome --conversa review-72 --url http://127.0.0.1:17661/demo --tarefa "Orders" --ler
node src/agente/cli.js devolver --navegador chrome --conversa review-72 --aba ID
```

Use the returned `aba` ID for each tab. In an identified chat, `abrir` works in the background by default. Use `abrir --ativar` to select the tab or `focar --aba ID` to bring its window forward. With no unambiguous reservation, specify a target instead of relying on the active tab.

- **Different tabs** can read, fill forms, capture images and click independently. Each tab has its own pointer and latest capture. Commands for the same tab run in order.
- **One chat per tab.** Another chat sees `ocupada: true` in `abas`, without a title or URL, and cannot take over, navigate or close the tab. Use another tab or wait for its owner to return it. **Devolver controle** releases just the selected tab.
- **One shared profile.** Cookies, sign-ins and changes to a site's account are shared. Signing out in one tab can affect the others. Each window still has one active tab. Conversation IDs coordinate trusted local clients and provide no separate security boundary.

## Read a page

`ler` returns controls from the main document, including ARIA tabs, ARIA buttons and editable fields. Add `--conteudo` to get visible text. Use the reading ID with `clicar`, `preencher` or `selecionar`.

Each response includes up to 36 controls and, when requested, up to 4,500 characters of text. `cortes.controles` and `cortes.texto` tell you which parts of the reading need to continue. The next response keeps the `--conteudo` and `--formulario` settings and returns a fresh reading ID for its controls. Join the `texto` fragments directly.

```powershell
node src/agente/cli.js ler --aba ID --continuar UUID --navegador edge
```

## Check that the page is ready

Before a reading or screenshot, Abaqui checks the main document, pending navigation, changes to the page and visible `aria-busy` indicators. It waits up to five seconds for loading, then observes the page for a short, bounded interval. Check `pagina` in the response.

| Field | Meaning |
| --- | --- |
| `carregada` | The browser reported a complete document with no pending navigation. |
| `estavel` | The observed page stopped changing for the requested interval. If false, check `aviso` and read again before relying on the result. |
| `formularioEstavel` | The sampled form values settled. Included when requesting field values. |
| `esperaMs` | Time spent checking the page in milliseconds, before the reading or screenshot. |

For slow updates, add `--estavel-ms 1200` to a reading, capture or action that requests either. This sets a minimum quiet interval of 200 to 3,000 ms. The page can still change later. Check that the expected content is present, since a sign-in page or a verification screen can also be stable.

## Read just the fields you need

Use `--listar-campos` to discover field labels without their values. Repeat `--campo` to read selected fields directly, including read-only totals. No screenshot is needed.

```powershell
node src/agente/cli.js ler --aba ID --listar-campos --navegador chrome
node src/agente/cli.js ler --aba ID --campo "Sua oferta" --campo "Total" --campo "Prazo" --navegador chrome
node src/agente/cli.js preencher --aba ID --leitura UUID --controle N --texto "123,45" --ler --campo "Sua oferta" --campo "Total" --estavel-ms 1200 --navegador chrome
```

Use the labels returned by the page. Matching ignores case, accents and extra spaces, and uses the entire label. Asking for “Total” excludes “Total líquido”. The extension filters the main document before applying the 36-control limit. Multiple fields can share a label, so verify the control ID before editing. Use `--continuar UUID` alone to preserve the filter, and check `camposAusentes` on the last page. A missing field is different from an empty one.

Field queries exclude page text and images. Request `--conteudo` or a screenshot separately if needed. When a site recalculates totals, Abaqui compares the selected values across samples, even if the site changes an input's value without emitting an event. A stable result does not validate the amount or the site's fees. Check the offer, final total and deadline against the intended terms before submitting.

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

Use `abrir --tarefa` with a short name that describes the work. Tabs opened by the same conversation for the same task in the same window share a group, even across sites. Without a task name, Abaqui groups new tabs by site within each conversation and uses the page title when available.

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

If the connection breaks or the response times out while a command is in flight, the CLI reports the operation and request ID. Look up that ID from the same conversation before retrying. A different conversation receives `desconhecida`.

```powershell
node src/agente/cli.js consultar --id UUID
```

The operation can be `pendente` (pending), `concluida` (completed), `erro` (failed), `indeterminada` (unconfirmed) or `desconhecida` (unknown). A late confirmation can update the result after reconnection. For an unconfirmed or failed operation, check the tab for any effect before retrying. The bridge keeps recent results in memory for up to two minutes, within its storage limit. Restarting the bridge clears that history.

## Capture a tab or click a point

Use `capturar` to see a chart, canvas or other visual control, including in a background tab. The CLI saves a JPEG in `.abaqui/capturas` and reports its path, dimensions and capture ID. Use `--arquivo FILE.jpg` to choose a different path for a single capture.

```powershell
node src/agente/cli.js capturar --aba ID --navegador edge
node src/agente/cli.js capturar --aba ID --quadros 5 --intervalo 1000 --navegador edge
node src/agente/cli.js clicar-ponto --aba ID --captura UUID --x 640 --y 380 --ler --formulario --capturar --navegador edge
```

The last command clicks once, reads the form and captures the result. The click consumes the original ID. Use the new `quadro.captura` and the coordinates from `quadro.arquivo` for the next point click. If you only need field values, omit `--capturar`.

For a hidden tab, Abaqui uses `Page.startScreencast` to keep the tab rendering while it requests a JPEG. It stops the stream after the request, without activating the tab or collecting video frames. Only the requested JPEG goes to the local client. Point clicks on hidden tabs send the press and release directly at the verified coordinates. If a control requires hovering first, use a visible tab.

Each image reports `duracaoMs` for the capture itself, separate from `pagina.esperaMs` for page readiness. If `tentativas` is 2, `motivoNovaTentativa` explains why Abaqui retried (`timeout`, `imagemVazia`, `erroNavegador`, `rolagem` or `redimensionamento`). Abaqui checks the document, URL and zoom and retries only the image. If you get `executada: true` and `erroCaptura`, inspect the result with `ler` or request a fresh image separately. Do not repeat the action.

For a point click, use the latest capture ID and coordinates in JPEG pixels, measured from the top-left corner. A capture lasts up to 60 seconds (`validaAte`). Abaqui tolerates scroll drift below one CSS pixel. Capture again after navigation, scrolling or a viewport change. The browser may show a debugger notice during visual control.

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

After an extension reload, Abaqui can recover a managed tab's reservation by matching its tab, window, group and document IDs. The local record includes those identifiers plus a hash of the conversation ID when available. The CLI keeps the original conversation ID out of the bridge and extension. Closing or returning the tab clears the record. Private browsing tabs are excluded from recovery. A matching title, group name or URL alone is insufficient.

Recovered reservations appear as **Pausada** in the panel. Check the tab ID and take a new reading or capture before continuing. You can also return a paused tab from the panel.

## Privacy

The CLI connects through a local Windows pipe. The extension connects to the bridge at `127.0.0.1` using a temporary credential. The bridge returns page readings and images to the requesting local client. The assistant you connect has its own data handling settings. Captures saved by the CLI stay on disk at the path it reports.

## Verify

`npm test` verifies the local scope, authentication and typed commands. The Sema contract is in `contratos/abaqui.sema`. The end-to-end test uses the local demo in isolated browser profiles.

```powershell
npm install --prefix .abaqui/ferramentas --cache .abaqui/cache-npm --no-audit --no-fund playwright
node testes/controlador-navegador.js
node testes/controlador-navegador.js --todos
node testes/aba-oculta.js --todos
```

`--todos` uses the installed copies of Edge, Chrome and Brave with the same test bridge. In each browser the suite simulates four conversations sharing eight tabs, checks concurrent reads, clicks and typing, then tests competing claims and stale panel actions. It also covers recovery after reload, delayed form calculations, field selection, unstable pages and screenshot timeouts after a single click.

`aba-oculta.js` runs Chrome by default, or all three browsers with `--todos`, in isolated profiles without Playwright focus emulation. It checks the pixels of five consecutive screenshots and a sixth taken after a point click. Each must succeed on the first attempt while the tab stays hidden. The test also checks that the browser emits no extra video frames.

## License

MIT. See [LICENSE](LICENSE).
