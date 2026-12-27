# Kitchen

**Where your agents cook: every Claude Code and Codex chat on your computer on one live page, and the one that needs you turns white.**

**[Try it → kitchen.bhanusadhu.com](https://kitchen.bhanusadhu.com)** with made-up chats, or open it on your own. Free, no account, and all it needs is Node 22:

```sh
npx github:bhnsadhu/kitchen
```

![Kitchen in dark mode. Three agents write their projects' names in big letters made of small code: billing, mobile-app and storefront. Billing stops, its row turns solid white and asks where refunds should go. It gets opened and answered, and writes again. Then "Add a dark mode" is typed as a task for landing-page: Claude Code plans it and Codex builds it. Last, the Heat view shows a poster that says "My agents cook at night."](docs/screenshots/demo.gif)

<sub>The real app, recorded with made-up chats and stand-in agents.</sub>

## The problem

Coding with agents means running several at once: two Claude Code chats in different VS Code windows, a Codex chat in a terminal. Each one works alone for minutes, then stops to ask something, and the question sits in a window you aren't looking at. Another ran out of usage yesterday and nobody went back to it.

Claude Code and Codex each list only their own chats. No single place says who is working, who is stuck and what got left behind.

**Kitchen does its job when one look tells you who is waiting, and one click puts you in that chat.**

## How it works

1. **Start it.** One command opens a page only your computer can reach. It finds the last 30 days of chats by itself.
2. **Look up.** An agent is a cursor. While it works, it writes its project's name over and over, in letters made of what it is doing right now.
3. **Answer the white one.** When an agent asks a question, wants a plan approved or needs a permission, its row turns solid white and moves to the top. The button on it opens that chat in VS Code or a terminal.
4. **Hand out work.** Type a task and pick a project. One agent plans, the next builds, and with two agents connected the review goes to the one that didn't write the code.
5. **See your habits.** The Heat view turns 30 days into one sentence and a poster you can post.

On a Mac it's in the menu bar too: a bar for each agent cooking, and a number when that many need you. The same facts come as text from `kitchen status` and `kitchen heat`, and agents can ask each other for a second opinion through [MCP](docs/mcp.md).

<img src="site/poster.png" width="400" alt="A Heat poster made from example data. It says My agents cook at night in letters made of code, above a grid of 30 days by 48 half hours, orange for Claude Code and green for Codex. Below: 221 hours cooked in 30 days, 12:30 AM as the busiest half hour, 5 cooking at the same time.">

## Product decisions

| Decision | Trade-off |
| --- | --- |
| **Read the logs agents already keep**, instead of asking you to start agents through Kitchen | Chats you opened an hour ago show up with no setup. But the log formats are undocumented, so an update can change one. Lines Kitchen doesn't know are skipped, never guessed. |
| **Names are huge words, not cards** | You can tell from across the room who is working. Only five agents fit on a 1440 × 900 screen before it scrolls. |
| **White means "your turn" and nothing else** | It can't be missed, so everything milder has to wait in a quiet list. A question nobody answered for a day moves there too, which keeps the top short but can hide one you still care about. |
| **It runs on your computer only** | No account, no hosting bill, and Kitchen sends no chat anywhere. It also means no phone view and no team view. |
| **Paid use is blocked until you allow it** | Kitchen takes API keys out of an agent's environment and never falls back to a pay-as-you-go account. When your plans run out, a task stops instead of finishing on your card. |
| **Posters carry no project names** | There's nothing to check before you post one. It also says less about what you made. |

## Architecture

```mermaid
flowchart TD
  subgraph disk["On your disk"]
    direction LR
    cc["Claude Code<br/>chat logs"] ~~~ cx["Codex<br/>chat logs"] ~~~ ps["Which chats<br/>are running"]
  end
  subgraph kitchen["Kitchen"]
    direction LR
    read["Readers<br/>end of changed logs"] --> rules["Board rules<br/>one of four states"] --> serve["Local server<br/>127.0.0.1 and a token"]
  end
  subgraph look["Where you look"]
    direction LR
    board["Board"] ~~~ heat["Heat"] ~~~ bar["Mac menu bar"] ~~~ term["Terminal"]
  end
  subgraph task["Given a task"]
    direction LR
    plan["Plan<br/>Claude Code"] -- "handoff" --> build["Build<br/>Codex"] -- "handoff and diff" --> review["Review<br/>Claude Code"]
  end
  disk -- "read only" --> kitchen
  kitchen -- "when something changed" --> look
  look -- "type a task" --> task
```

All of it is one Node process on your machine. It starts agents only through their own command-line tools, and stores notes and run records as plain files, with no database. The big names are drawn on a canvas over the real text and only redraw the characters that changed ([`ui/letters.js`](ui/letters.js)).

[`src/core`](src/core) never imports anything from Node, and a test enforces it. That's why the website can run the app's real board, poster and hand-off code in your browser. More in [docs/architecture.md](docs/architecture.md).

## Hard problems

**A chat log never says "I'm waiting for you."** For Claude Code, Kitchen looks for a question or plan nobody answered, and checks that the process behind the chat is still alive. If an agent ends its turn by asking in plain words, a rule reads only the last two paragraphs and knows that "if anything looks off, tell me" is an offer, not a question. Codex is harder: its source lists permission requests as events it never saves, so no log can show them. Kitchen shows that chat as cooking and says so, rather than guess from silence. [`src/core/board.js`](src/core/board.js), [`src/node/sessions`](src/node/sessions)

**One long turn could fill half a gigabyte of memory.** An agent can work for an hour on one prompt, so the start of its turn may sit megabytes before the end of the log. The first version parsed up to 24 MB per chat to find it, with every log open at once. Now it walks backwards from the end in small pieces, skips tool output, stops when nothing is missing and opens four logs at a time. The first look at 41 chats went from a peak of 579 MB to **209 MB**. Later looks only read logs that changed, about **17 ms** each. [`src/node/sessions/files.js`](src/node/sessions/files.js)

**The reviewer was told nothing had changed.** The relay passed every test with mock agents. In its first run with real ones the reviewer got an empty diff, because Codex had already committed its work. Kitchen now notes the commit before each editing step and hands over everything since, committed or not. The same run showed one agent doing all three steps, so agents on equal terms now share the work. [`src/node/git.js`](src/node/git.js), [`src/core/router.js`](src/core/router.js)

**A menu bar icon with nothing to install.** A normal Mac app needs a build, a download and a paid Apple developer account to open without a warning. Kitchen's icon is a script that macOS runs with its own `osascript`. It gets one line of JSON when something changes, sends back what was clicked, and ends when the pipe closes, so it can't outlive Kitchen. It never sees the page's address or token. [`src/mac/menubar.js`](src/mac/menubar.js)

## Results

- **233 tests, 0 dependencies.** They run on every push, on Node 22, 24 and 26 on Linux and 24 on macOS. Fake command-line tools print what the real ones print, so a full run takes about 5 seconds and never calls a model.
- **What they hold it to.** Every kind of chat lands in one state. A paid account is never used unless you allowed it. Text that looks like a key is taken out before it reaches the page. Requests without the page's token, or from another site, are refused. Cancelling stops an agent and everything it started.
- **Accessibility: axe finds 0 problems** on the board, an open chat, the Heat view and the website, at 1440 and 390 px. The names stay real text for screen readers, and with reduced motion they stand still.
- **Real agents.** A plan, build and review relay ran live with Claude Code 2.1.185 and Codex CLI 0.178. Reading chats was checked against real logs of Claude Code 2.1.358 and Codex 0.178 to 0.180.

What it costs to leave on, on an M3 MacBook Air with 41 chats (764 MB of logs):

| | Share of one CPU core |
| --- | --- |
| Kitchen with the page open | **1.4%** |
| Kitchen with only its menu bar icon | **0.7%** |
| Kitchen with neither | **0.0%** |
| The browser tab with four agents at work (main thread) | **2.7%** |

**Not measured yet:** whether people answer their agents sooner with Kitchen open. Safari, Firefox and real phones are untested.

## How it was built

1. **The relay came first.** Measured usage, limits, routing and handoffs, written as plain logic and tested with mock agents before there was a screen.
2. **Real tools, faked for tests.** Adapters for four agent command-line tools, each built from the vendor's docs or source, each with a fake that prints the same output.
3. **The first live run.** Claude Code and Codex finished a task together and showed four problems no mock had, the empty diff among them.
4. **From handing out work to seeing it.** The board turned out to be the part worth opening every day, so it became the product and the relay became one box on it.
5. **The look was rebuilt twice.** The first boards were a literal kitchen: burners, then flames drawn on the graphics card. They looked nice and said little. Now an agent is a cursor that writes, and the rest of the page is quiet.
6. **Into the menu bar.** So nobody has to keep the page open to know it's their turn.

## Tech stack

| Layer | Technology |
| --- | --- |
| Page | Plain HTML, CSS and JavaScript modules, Canvas 2D, server-sent events. No framework, no build step |
| Server and command line | Node 22 or newer, standard library only |
| Mac menu bar | JavaScript for Automation, run by macOS itself |
| Agents | Claude Code, Codex CLI, Gemini CLI and Grok Build, through their official command-line tools |
| Inside the agents | MCP server with six tools, plugins for Claude Code and Codex |
| Data | The agents' own logs (read only), Markdown and JSON files |
| Testing | `node:test`, fake command-line tools, GitHub Actions |
| Website | Static files on Vercel's free plan, sharing the app's code |

## Run it locally

```sh
git clone https://github.com/bhnsadhu/kitchen && cd kitchen
node src/cli.js             # open the board on your own chats
node src/cli.js demo        # three pretend agents pass a task along, no accounts
npm test                    # 233 tests, nothing to install first
npm run site                # build the website into dist/
```

There are no packages to install and no environment variables to set. macOS and Linux work, Windows is untested. A push to `main` runs the tests and deploys the website.

## Project structure

```
src/core/        the logic, with no Node imports: states, hours, routing, limits, handoffs
src/adapters/    one file per agent: how to start it and read what it prints
src/node/        files, processes, git, the local server and the MCP server
  sessions/      reads the chat logs
src/mac/         the menu bar icon
ui/              the page, served as it is
  letters.js     big words written in small characters
  looks/         the two views: Board and Heat
site/            the website
test/            tests, with fake agents in fixtures/bin
docs/            how it's built, what each agent supports, MCP
```

## What's next

Known limits:

- A Codex chat that waits for a permission looks like it's cooking, because Codex doesn't log it.
- Gemini CLI and Grok Build can take tasks but don't show on the board, and that part is built from their docs, not tried with the real tools.
- Only agents on this computer count, not ones running in the cloud.

Next:

- Measure the wait. The logs hold when a question was asked and when it was answered, so the time in between can be compared before and after someone starts using Kitchen.
- Read Gemini CLI and Grok Build chats, so the board covers every agent it can start.
- Try it on Windows, in Safari and in Firefox.

---

[How it's built](docs/architecture.md) · [Agent support](docs/integrations.md) · [MCP](docs/mcp.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)

<sub>Kitchen is an independent project. It isn't made by or connected to Anthropic or OpenAI.</sub>
