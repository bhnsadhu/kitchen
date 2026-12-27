# How kitchen is built

Kitchen is a small program that runs on your computer. It does two things.

- **It watches.** It reads the chat logs Claude Code and Codex already keep, and shows every chat on one board: which ones are working, which one needs you, and which ones were left unfinished. This part never writes to those logs.
- **It hands out work.** It starts the coding agents you already use (Claude Code, Codex, Gemini CLI, Grok Build) through their official command-line tools, gives each one the shared project notes it should see, passes the work from one agent to the next, and records what each step used.

## Choices, and why

| Choice | Why |
| --- | --- |
| Plain JavaScript (ES modules) with JSDoc types, checked by the editor (`jsconfig.json`, `checkJs`) | No build step. The same files run in Node and, for `src/core`, in the browser. Node refuses to strip TypeScript types inside `node_modules`, so a TypeScript source would need a build to be installable from GitHub. |
| Node 22 or newer, zero runtime dependencies | Nothing to install, nothing to audit, nothing that can break on update. Tests use `node:test`. |
| Official CLIs only | Kitchen never calls model APIs itself, never sees a password or token, and only does what each vendor documents for scripted use. |
| Files, not a database | Shared memory and skills are Markdown in `.kitchen/`, so they're reviewable in a pull request and work with any editor. |
| Local first | Nothing leaves your machine except what the agents themselves send to their vendors. There is no kitchen server or account. |

## Layout

```
src/core/       browser-safe logic: no Node imports (a test enforces this)
  measure.js    values that are known or unknown, never guessed
  usage.js      per-step usage: tokens, list-price estimate, billed amount
  budget.js     your limits per agent over rolling windows, quota cooldowns
  router.js     picks an agent for each step and explains the choice
  context.js    builds the scoped context packet each agent gets
  relay.js      runs steps in order and passes handoffs along
  redact.js     finds and removes things that look like credentials
  catalog.js    what's known about each provider, with sources and dates
  board.js      decides if a chat is cooking, needs you, was left unfinished or is done
  heat.js       adds up when agents cooked, and puts it in one sentence
  menubar.js    decides what the menu bar icon and its menu say
  words.js      the names, colours and phrases the page and the menu share
src/adapters/   one file per agent CLI: how to call it and read its output
src/node/       files, processes, git, the app's server, the MCP server
  board.js      puts chats, projects and tasks together for the board
  sessions/     reads the chat logs: claude-code.js, codex.js, and work.js for the hours
  menubar.js    starts the Mac icon, feeds it and hears what was clicked
src/mac/        the Mac icon itself, a script macOS runs
src/cli.js      the `kitchen` command
ui/             the app, served as it is
  letters.js    big words written in small characters, by cursors that never stop
  looks/        the two views: the board, and when your agents cook
  board.css     how the board looks, here and on the website
  poster.js     the poster of the second view, as a picture and as a clip
site/           the website
test/           node:test suites; fake CLIs in test/fixtures/bin
```

## Where things live

| Place | What | Commit it? |
| --- | --- | --- |
| `<project>/.kitchen/memory/*.md` | Notes every agent gets (or only some, via `agents:`) | Yes |
| `<project>/.kitchen/skills/<name>/SKILL.md` | Shared skills | Yes |
| `<project>/.kitchen/pipelines/*.json` | Relay definitions, e.g. plan → build → review | Yes |
| `<project>/.kitchen/runs/` | Run records with full replies | No (ignored) |
| `~/.kitchen/connections.json` | Which agents you connected and your limits. No credentials. Mode 0600. | No |
| `~/.kitchen/ledger.jsonl` | Usage per step, for budgets | No |
| `~/.kitchen/active/` | Relays running right now (loop guard for MCP asks) | No |
| `~/.kitchen/cleared.json` | Chats you cleared from the board | No |

## The board

Every two seconds, while the page is open, Kitchen looks at the end of each log that changed and sorts the chats. When a task moves to its next agent, it looks right away.

| State | When |
| --- | --- |
| Needs you | The agent asked a question, wants a plan approved or waits for a permission, or its last message ends by asking you something. After a day without an answer it counts as unfinished. |
| Cooking | A turn is running. |
| Unfinished | It ran out of usage, you stopped it, it closed before it finished, or it's still waiting after a day. |
| Done | The last turn finished. Shown for 14 days. |

Chats from the last 30 days count. Chats in temporary folders, and the ones Kitchen starts itself, stay off the board. What each log can and can't tell is in [integrations.md](integrations.md#reading-chats).

## The menu bar

On a Mac, `kitchen` also puts its icon in the menu bar for as long as it runs. One bar lights for each agent cooking, up to three, and a number shows when that many need you. The menu lists them with what they ask or do. A click opens a VS Code chat right there. A chat from a terminal opens on Kitchen's page instead, because resuming it in a second window would leave two of it running.

It's drawn by a script macOS runs with its own `osascript`, so there is nothing to build, sign or install. Kitchen sends it one line of JSON when something changes, and gets back the id of what was clicked. The script exits when that pipe closes, so it can't outlive Kitchen.

With only the icon to keep up, Kitchen looks every 5 seconds instead of 2 and doesn't ask git anything. On an M3 MacBook Air with 41 chats, Kitchen then takes less than 1% of a CPU core and up to 190 MB, and the icon another 40 MB. Long logs are read from the end, a few at a time, which is what keeps it there. The icon only shows when Kitchen was started in a terminal on that Mac, so not over SSH, and `--no-menu-bar` turns it off.

## When your agents cook

`kitchen heat` and the Heat view add up when agents were working, per half hour of the day, for today, 7 days or 30 days. Claude Code deletes logs after 30 days unless you changed that, so there's no looking further back.

- A chat cooks from the moment you write until the agent ends its turn.
- Waiting for your answer doesn't count. Neither does a silence of more than 10 minutes: the computer slept, or the chat was left hanging.
- Helper agents keep their chat's clock running but don't add to it.
- Two chats at once count twice. A forked chat's copied start counts once.

Only the times are kept, never what was said. The busiest part of the day makes the sentence: "My agents cook at night", or in the morning (5 AM to noon), the afternoon (to 5 PM) or the evening (to 10 PM). When each of the four holds at least 15% of the work, they "never stop cooking". The picture and the clip are made in your browser and have no project names on them.

## A relay, step by step

1. **Route.** For each step the router keeps only agents that are enabled, installed, signed in, allowed to take the role, within your limits, and billed the way you allowed. It prefers free, then subscription, then pay-as-you-go (only if you turned that on for that connection), then the most headroom. Among equal agents it shares the run out, and a review goes to a different agent than the one that made the change, so with Claude Code and Codex on plans the default relay is Claude plans, Codex builds, Claude reviews. A second opinion never moves a step to a costlier tier. The reason is saved with the step.
2. **Scope the context.** The step gets the previous step's handoff, then the memory entries visible to that agent (filtered by tags), then the skill index, within a character budget. Anything that looks like a credential is redacted. The packet's manifest records what was included and what was held back, and why.
3. **Run.** The adapter starts the agent's CLI with no shell, the prompt on stdin, a timeout, cancellation, and an environment with paid-route variables removed (for example `ANTHROPIC_API_KEY` for Claude Code, `OPENAI_API_KEY` for Codex) unless the connection is pay-as-you-go with paid use allowed. Read-only steps run in the CLI's read-only mode; build and fix steps may edit files. On macOS and Linux each agent runs in its own process group, so a timeout or cancel also stops anything it started, and a background process that keeps the output open can't hold the step past the agent's exit.
4. **Measure.** Usage is whatever the CLI reports, for every attempt: one that hit a limit or was cancelled still counts toward your budgets and the run's totals. Values it doesn't report stay unknown, and totals say "at least" when any part is unknown. List-price estimates are labelled as estimates; subscription and free use are billed to your plan, not shown as money spent.
5. **Hand off.** Each agent ends with a `## Handoff` section. After an edit step kitchen appends the real `git status` and the diff since the step started, including commits the agent made itself, so the next agent sees what actually changed, not only what the last one said it changed.
6. **Out of usage.** If an agent reports a usage limit, it's paused until its reset time (or an hour) and an automatic step passes to the next eligible free or subscription agent, visibly. A fallback never moves to a pay-as-you-go account, even one you allowed for normal routing. A step pinned to one agent stops instead.
7. **Context limit.** When the packet would be too large, memory and skills are held back first. A handoff that alone is too big is trimmed from the end, with a note saying how much was cut.

## Two other ways in

- **`kitchen`** (or `kitchen ui`) starts the app's server on `127.0.0.1` only. It checks the `Host` header, needs the session token from the link printed in the terminal (exchanged for a `SameSite=Strict`, `HttpOnly` cookie), refuses cross-site changes and sends no CORS headers. It runs one task per project and up to four at once, and streams progress with server-sent events.
- **`kitchen mcp`** serves kitchen's tools to Claude Code, Codex and other MCP clients. See [mcp.md](mcp.md).

## Platforms

macOS and Linux with Node 22 or later are tested in CI. Windows is experimental and untested: there is no process-group cleanup, and an agent installed by npm as a `.cmd` launcher is run by starting Node on the script the launcher points to, since kitchen never runs agents through a shell.

## The website

kitchen.bhanusadhu.com is a static site. Its letters, its board, its poster and its hand-off are the app's own code: `scripts/build-site.mjs` copies them from `ui/` and `src/core` next to the page. The chats and the months it shows are made up (`site/made-up.js`), and the demo runs the real relay in the browser with mock agents. It has no backend and costs nothing to host on a free static tier. AI crawlers are blocked by name in `robots.txt` and at the host's firewall.
