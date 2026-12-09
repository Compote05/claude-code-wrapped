<p align="center"><img src="assets/banner.png" alt="Claude Code Wrapped: your year with Claude Code, wrapped" width="100%"></p>

# Claude Code Wrapped

**Your year with Claude Code, wrapped.** One command turns your local Claude Code history into a Spotify Wrapped-style story: hours spent, tokens, what it would have cost on the API, your top models, projects, tools, languages, and a personality. It ends with a card you can post to your story.

![Story slides](assets/story.png)

```bash
npx --allow-git=root github:Compote05/claude-code-wrapped
```

That's it. It scans your history (read-only), writes a single HTML file and opens it in your browser.

> `--allow-git=root` is needed since npm 12, which blocks installs from GitHub by default. It only allows this package itself to come from Git (it has no dependencies). Older npm versions just print a warning about it.

> No install, no dependencies, no network calls, no account. Everything is computed on your machine and the page works offline.

---

## What you get

**A story** you tap through (arrow keys, swipe or click), with:

- ⏱ **Time with Claude**: real active time, not wall-clock sessions left open overnight
- 🔢 **Tokens**: total, split into cache reads, cache writes, input and output
- 💸 **API value**: what the same usage would cost at Claude API list prices, and how much prompt caching saved
- 🧠 **Top model** and the model mix
- 🕐 **Peak hour** and favorite weekday
- 📅 **Activity calendar** and your longest streak
- 📁 **Top projects** by time spent
- 🛠 **Claude's favorite tools** and your top shell commands
- ✍️ **Lines written and deleted**, files touched, commits, languages
- 💬 **Your prompts**: how many, how long, how often you said *please*
- 🤖 **Subagents, MCP servers, skills**
- 🎭 **Your Claude Code personality**: Night Owl, Shell Wizard, Conductor, Architect…

**A full dashboard** with every number: calendar heatmap, month-by-month API value by model, weekday × hour heatmap, model and project tables, biggest sessions, records, and a *was my plan worth it?* calculator (Pro / Max / custom price).

**Lofi beats** while you tap through: they start with your first tap (browsers never allow sound before one). Hit the speaker icon to mute, and the page remembers it next time. The music is generated live in your browser with the Web Audio API: no audio file, no stream, no network. Prefer the real thing? The dashboard links to [Claude FM](https://clau.de/radio), Anthropic's lofi radio (the same link as `/radio` in Claude Code).

**A shareable card**, 9:16 for stories or 1:1 for posts, exported as a PNG. You choose whether it shows your name, the API value and your top project.

<p>
  <img src="assets/card-story.png" width="300" alt="Story card">
  &nbsp;
  <img src="assets/card-square.png" width="300" alt="Square card">
</p>

![Dashboard](assets/dashboard.png)

*(Screenshots use the built-in demo data: `--demo`.)*

---

## Usage

```bash
npx --allow-git=root github:Compote05/claude-code-wrapped              # this year
npx --allow-git=root github:Compote05/claude-code-wrapped --all        # everything on this machine
npx --allow-git=root github:Compote05/claude-code-wrapped --year 2025  # a given year
```

Or clone it (works with any npm version, nothing gets installed):

```bash
git clone https://github.com/Compote05/claude-code-wrapped
cd claude-code-wrapped
node bin/cc-wrapped.js
```

Requires **Node.js 18+**. Works on macOS, Linux and Windows.

### Options

| Option | What it does |
| --- | --- |
| `--year <YYYY>` | Wrap a given year (default: the current year) |
| `--all` | Everything still on this machine |
| `--from <YYYY-MM-DD>` / `--to <YYYY-MM-DD>` | Custom date range (inclusive) |
| `--name "<name>"` | Your name on the intro and the share card |
| `--anonymize` | Replace project names with *Project A, B…* and hide session titles |
| `--out <file>` | Output path (default: `./claude-code-wrapped-<period>.html`) |
| `--json` | Also save the raw stats as JSON |
| `--no-open` | Don't open the browser |
| `--dir <path>` | Claude Code data folder (default: `$CLAUDE_CONFIG_DIR`, `~/.claude` or `~/.config/claude`) |
| `--no-backfill` | Ignore `stats-cache.json`, only use full transcripts (see below) |
| `--demo` | Generate a sample report with fake data. Reads nothing. |

---

## Safe by design

This tool was built so it **cannot damage your Claude Code data**:

- It only **reads**. Every file in `~/.claude` is opened with a plain read stream; nothing is written, moved, renamed, locked or deleted.
- It **refuses to write** its output inside the Claude Code folder, even if you ask it to with `--out`.
- It never reads your credentials file. It only reads the session transcripts (`projects/**/*.jsonl`), `history.jsonl` and `stats-cache.json`.
- It has **zero dependencies**: nothing is installed, so there is no supply-chain risk to audit beyond these few files.
- The generated page has a strict Content-Security-Policy that **blocks every network request**. Your data never leaves your machine, even when you open the page. (The only outbound thing is the optional *Claude FM* link, which opens in a new tab when you click it.)

The generated HTML contains your stats, including project names and session titles. Use `--anonymize` before sharing the HTML file itself. The PNG card only shows what you toggle on.

---

## How the numbers are computed

**Deduplication.** Claude Code logs each response several times while it streams, once per content block, and each copy repeats the same usage. Usage is counted **once per response id**, and tool calls once per tool-use id. Without this, totals come out roughly twice as high.

**API value.** Each response is priced with the official per-model [list prices](https://platform.claude.com/docs/en/about-claude/pricing): base input, 5-minute and 1-hour cache writes, cache reads, output, plus fast mode, US-only inference and web search where they apply. It is *what the same usage would cost on the API*, not what you paid: on a Pro or Max subscription you pay a flat price. Prices live in [`src/pricing.js`](src/pricing.js). PRs are welcome when they change.

**Why are cache reads 95%+ of my tokens?** Every turn, Claude Code sends the whole conversation back to the model. Prompt caching makes that re-sent context cost a fraction of normal input. The dashboard shows what your usage would have cost without it.

**Time with Claude.** The gaps between consecutive events are added up, and any pause longer than 15 minutes is ignored. Parallel sessions are not double counted.

**Missing days.** By default Claude Code deletes transcripts older than 30 days (`cleanupPeriodDays`), but it keeps daily token totals in `stats-cache.json`. For days that have no transcript left, cc-wrapped recovers those totals and marks them as *estimated*. The cache counts every streamed copy of a response, so its totals are scaled down with a correction factor measured on the days where both sources exist. Turn this off with `--no-backfill`.

> 💡 To keep your full history for next year's Wrapped, raise `cleanupPeriodDays` in your Claude Code `settings.json`, for example to `400`.

**Projects** are the folders you launched Claude Code from. **Lines written** come from the diffs of Claude's file edits. **Personality** is picked from your time-of-day pattern, tool mix, subagent and MCP use, session length and number of languages.

---

## Project structure

```
bin/cc-wrapped.js   CLI: options, safety checks, output
src/collect.js      streaming, read-only parser for Claude Code's local files
src/stats.js        aggregation: sessions, streaks, records, personality
src/pricing.js      API price table (the only place prices are defined)
src/template.html   the page: story, dashboard, share card (vanilla JS, no libraries)
src/render.js       embeds the stats in the page safely
src/demo.js         fake data for --demo
```

## Contributing

Issues and PRs are welcome: new slides, new stats, new personalities, price updates. Run `node bin/cc-wrapped.js --demo` to work on the page without real data.

## License

MIT. Not affiliated with, endorsed by or sponsored by Anthropic. "Claude" and "Claude Code" are trademarks of Anthropic. The colors and spark icon are a fan homage to the Claude brand; if you fork this, keep the disclaimer.
