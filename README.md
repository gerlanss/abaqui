<p align="center">
  <img src="src/extensao/icones/abaqui-128.png" alt="Abaqui logo" width="128">
</p>

# Abaqui

**[☕ Support on Ko-fi](https://ko-fi.com/otimitare)**

![Version](https://img.shields.io/badge/version-0.2.5-blue)
![Node.js](https://img.shields.io/badge/node-%3E%3D22-green)
![Ollama](https://img.shields.io/badge/Ollama-local-orange)
![Platform](https://img.shields.io/badge/platform-Windows-blue)

Local AI browser agent with Ollama: browser automation for Microsoft Edge, Chrome and Brave on Windows, as a Chrome extension with a side panel — local LLM, privacy first, no cloud.

> **Private by design:** Abaqui was built to be fully local — the model, the bridge and the panel all run on your machine, and nothing goes to the cloud. See [Privacy](#privacy).

<!-- Screenshot of the side panel goes here once captured on Windows: docs/screenshot.png — real screenshot only, no mockups. -->

## What it is

Abaqui controls web pages in Edge, Chrome and Brave with local commands. The side panel also offers an agent powered by a local model: it reads the page, runs the interactions you ask for, and lets you pause or stop the task.

Everything runs on your own machine. The model is local (Ollama), the bridge is local (`127.0.0.1`), and no page content is sent to a cloud service.

## Who is this for?

- People who want a browser agent that works with a local LLM and keeps their browsing private.
- Windows users of Edge, Chrome or Brave who want to automate repetitive page tasks — reading, clicking, filling in forms, selecting options, scrolling — without giving a cloud service access to their tabs.
- Developers and coding-agent users who want to drive a real browser from a local CLI (`node src/agente/cli.js`) or from the `$abaqui` skill in Codex.

## What it does

- **Side-panel agent (local LLM):** reads the current tab, answers questions about its content, and performs the interactions you explicitly request. Common actions you ask for directly run right away; the panel asks for confirmation when an action goes beyond the clear request or involves a submission or a relevant side effect.
- **Browser controller (CLI):** a local CLI drives real tabs — `abrir`, `ler`, `clicar`, `preencher`, `selecionar`, `rolar`, `focar`, `abas`, `estado` and `liberar`. The client talks over a Windows pipe, and the extension authenticates the extension and the client with a temporary local identity (ignored by Git).
- **Three browsers, one bridge:** a single `npm start` serves Edge, Chrome and Brave at the same time. Load the same extension folder in each browser you want to use.
- **Visible control:** the green Abaqui icon gets an **ON** badge on the tab under control, an indicator also appears inside the page, and the pointer stays visible while in control — it moves to the target before clicking, filling in or selecting. Tabs opened by the controller join the **Abaqui** tab group.
- **Small local model:** runs with `qwen2.5:1.5b` via Ollama, on a dedicated local Ollama instance started by `npm start`.

## How it is different

Other local browser agents with Ollama exist (for example WebBrain, Tabhaus and WebOperator). Abaqui was created as a fully local alternative to browser agents that send data to the cloud, and is built around a few specific choices:

- **Private by design:** nothing leaves your machine — no page content, prompts or results go to any cloud service. The inference session disables Ollama's cloud and redirects external HTTP traffic to a local address with no service.

- **Windows-native:** the controller speaks to the browsers through local Windows pipes and a local CLI, with no cloud component at any step.
- **One bridge, three browsers:** a single local bridge serves Edge, Chrome and Brave simultaneously, instead of one agent per browser.
- **Small model, local by default:** it runs on the small `qwen2.5:1.5b` model on a dedicated local Ollama instance.
- **You can see what it does:** the pointer visibly moves to its target before every click, fill or selection, and the tab carries an **ON** badge while under control.
- **Confirmation where it matters:** actions outside the clear request, and submissions or actions with a relevant effect, ask for confirmation before running.

## Quick start

Requires Node.js 22 or later, Ollama on the PATH, and a browser that supports extension side panels. Runs on Windows.

```powershell
git clone https://github.com/gerlanss/abaqui.git
Set-Location abaqui
npm ci
npm run preparar
npm start
```

`npm run preparar` downloads the public weights of `qwen2.5:1.5b` into `.abaqui/modelos`. Run this step once per model. `npm start` starts the bridge and a dedicated Ollama instance running in local mode.

1. Open `edge://extensions`, `chrome://extensions` or `brave://extensions`, enable **Developer mode**, click **Load unpacked** and choose the `src/extensao` folder at the root of the clone. To update the loaded extension, use **Reload** on the Abaqui card.
2. Open `http://127.0.0.1:17661/demo`. Click the Abaqui icon in the browser toolbar to link this tab.
3. The panel connects automatically to the local agent. Ask it, for example: **"Select November and tell me the total shown afterwards."**
4. Click **Start task** and follow the result on the fictional report. Questions about the content use the tab reading. Common actions you explicitly request run directly. The panel asks for confirmation when the action goes beyond the clear request or involves a submission or a relevant effect. **Ctrl+C** in the terminal stops the bridge and the model.

## Browser controller (CLI)

Load extension 0.2.5 from the same folder in each browser. A single `npm start` serves Edge, Chrome and Brave at the same time. When updating from an earlier version, restart the local agent and reload the extension in the browsers where it is already installed.

`estado` lists the connected browsers. Use `--navegador edge`, `--navegador chrome` or `--navegador brave` to choose where each command runs. With only one connection, this option is optional. Clicking the toolbar icon links a tab to the local-model panel.

```powershell
node src/agente/cli.js estado
node src/agente/cli.js abas --busca Abaqui --navegador brave
node src/agente/cli.js focar --url http://127.0.0.1:17661/demo --navegador edge
```

`abrir` navigates to an HTTP or HTTPS address. `ler` returns the tab identifier, a temporary reference and the visible controls. Use those identifiers in `clicar`, `preencher` or `selecionar`. `rolar` takes a value in pixels. `node src/agente/cli.js --ajuda` shows the arguments.

The client speaks over a Windows pipe. The agent authenticates the extension and the client with a temporary local identity, ignored by Git. Browser messages stay at `127.0.0.1`. `focar` returns only the tab state. `ler --conteudo` delivers the visible text to the process that called the command. Several local clients can send commands. The extension runs one at a time per browser, and a fresh read of the same tab updates the reference used for interactions.

The green Abaqui icon gets the **ON** badge on the tab under control. An indicator also appears inside the page. The pointer stays visible during control and moves to the target before clicking, filling in or selecting. New tabs opened by the controller join the **Abaqui** group.

When you are done with a tab, call `liberar`. The command closes a tab that Abaqui opened and that is still under its group control. On an existing tab, it removes the indicator and the pointer and returns control.

```powershell
node src/agente/cli.js liberar --aba ID --navegador edge
```

With the agent off, the extension waits for the local service before opening the WebSocket. `npm start` restarts the agent and the extension tries to reconnect automatically.

To start only the controller, use `node src/agente/iniciar.js --controlador`.

## Skill

Copy the `skills/abaqui` folder into your assistant's skills directory. In Codex, call `$abaqui` in a new chat. The skill guides the use of the local CLI and the choice of browser for each command. [Skill file](skills/abaqui/SKILL.md)

## Privacy

Privacy is the point of Abaqui: it is local and private by design.

- **Nothing leaves your machine.** Page content, prompts and results never go to a cloud service. The panel and the agent communicate only at `127.0.0.1`, and the inference session disables Ollama's cloud, directing external HTTP traffic to a local address with no service.
- **Session data stays in memory.** The session credential, requests and results live only in memory in the application — nothing is stored on disk or sent anywhere.
- **Temporary tab access.** Clicking the toolbar icon grants temporary access to the tab via `activeTab`. When the origin changes, the new page must be linked. The extension uses only the main document and limits the controls the model can choose.
- The extension policy blocks connections to other addresses. The bridge checks the extension origin and creates a temporary credential per session. The panel uses the toolbar click to link a tab. For the controller, the site access granted by the browser when loading the extension applies.
- The model receives limited text and control labels.
- Clicking or typing on an authorized site can make the site itself transmit data, as its own operation works. The confirmation shows the action, the fill value and the destination when available.

## Verify

`npm test` validates the automatic connection, the network scope, the panel flow and the authenticated delivery of commands. The Sema contract is in `contratos/abaqui.sema`.

The browser test uses an isolated profile, external HTTP traffic blocked by the local test proxy, and the same model as the application. To reproduce it, prepare the model, stop `npm start` and run the commands below.

```powershell
npm install --prefix .abaqui/ferramentas --cache .abaqui/cache-npm --no-audit --no-fund playwright
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path (Get-Location).Path '.abaqui/navegadores'
node .abaqui/ferramentas/node_modules/playwright/cli.js install chromium
node testes/navegador.js
node testes/navegador.js --edge
node testes/controlador-navegador.js
node testes/controlador-navegador.js --todos
```

The controller test with `--todos` uses the three installed browsers, in isolated profiles connected to the same test instance. In the `navegador.js` test, `--agente-ativo` uses the local agent already running.
