#!/usr/bin/env node
// Claude Code Wrapped: your year with Claude Code, as a story you can share.
// Reads ~/.claude read-only and writes a single self-contained HTML file.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { collect, backfillFromStatsCache } from '../src/collect.js';
import { buildReport } from '../src/stats.js';
import { renderHtml } from '../src/render.js';
import { demoReport } from '../src/demo.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));

const HELP = `
  Claude Code Wrapped v${pkg.version}
  Your year with Claude Code, as a story you can share.

  Usage
    npx cc-wrapped [options]

  Period (default: the current year)
    --year <YYYY>        A given year, e.g. --year 2025
    --all                Everything still on this machine
    --from <YYYY-MM-DD>  Start date (inclusive)
    --to <YYYY-MM-DD>    End date (inclusive)

  Output
    --out <file>         Output file (default: ./claude-code-wrapped-<period>.html)
    --name <name>        Your name on the cards, e.g. --name "Ada"
    --anonymize          Hide project names and session titles
    --json               Also write the raw stats as JSON next to the HTML
    --no-open            Don't open the browser when done
    --demo               Generate a sample report with fake data (reads nothing)

  Data
    --dir <path>         Claude Code data folder (default: $CLAUDE_CONFIG_DIR, ~/.claude or ~/.config/claude)
    --no-backfill        Ignore stats-cache.json (only use full transcripts)

  Safety: this tool only ever READS your Claude Code folder. It writes one file:
  the HTML report (and the JSON with --json), never inside the Claude folder.
`;

function parseArgs(argv) {
  const o = { open: true, backfill: true };
  const need = (i, flag) => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) fail(`${flag} needs a value`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '-h': case '--help': o.help = true; break;
      case '-v': case '--version': o.version = true; break;
      case '--all': o.all = true; break;
      case '--year': o.year = need(i, a); i++; break;
      case '--from': o.from = need(i, a); i++; break;
      case '--to': o.to = need(i, a); i++; break;
      case '--out': case '-o': o.out = need(i, a); i++; break;
      case '--name': o.name = need(i, a); i++; break;
      case '--dir': o.dir = need(i, a); i++; break;
      case '--anonymize': case '--anon': o.anonymize = true; break;
      case '--json': o.json = true; break;
      case '--no-open': o.open = false; break;
      case '--no-backfill': o.backfill = false; break;
      case '--demo': o.demo = true; break;
      default: fail(`Unknown option: ${a}\nRun with --help to see the options.`);
    }
  }
  return o;
}

function fail(msg) {
  process.stderr.write(`\n  \x1b[31m✗\x1b[0m ${msg}\n\n`);
  process.exit(1);
}

function parseDate(s, flag) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  if (!m) fail(`${flag} must look like 2026-01-31`);
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  if (Number.isNaN(d.getTime())) fail(`${flag}: invalid date`);
  return d;
}

function resolvePeriod(o) {
  const now = new Date();
  if (o.all) return { label: 'all-time', title: 'All time', from: null, to: null };
  if (o.from || o.to) {
    const from = o.from ? parseDate(o.from, '--from') : null;
    const to = o.to ? parseDate(o.to, '--to') : null;
    if (to) to.setHours(23, 59, 59, 999);
    if (from && to && from > to) fail('--from is after --to');
    const label = `${o.from || 'start'}_${o.to || 'now'}`;
    return { label, title: `${o.from || '…'} → ${o.to || 'today'}`, from, to };
  }
  const year = o.year ? Number(o.year) : now.getFullYear();
  if (!Number.isInteger(year) || year < 2020 || year > 2100) fail('--year must be a year like 2026');
  return { label: String(year), title: String(year), year, from: new Date(year, 0, 1), to: new Date(year, 11, 31, 23, 59, 59, 999) };
}

function isInside(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// Claude Code keeps its data in ~/.claude, or in $XDG_CONFIG_HOME/claude (~/.config/claude) on some setups.
function claudeDirCandidates() {
  const home = os.homedir();
  return [path.join(home, '.claude'), path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'claude')];
}
function hasData(dir) {
  return fs.existsSync(path.join(dir, 'projects')) || fs.existsSync(path.join(dir, 'stats-cache.json'));
}
function defaultClaudeDir() {
  const found = claudeDirCandidates().filter(hasData);
  if (found.length < 2) return found[0] || claudeDirCandidates()[0];
  // both exist: take the one used most recently
  const mtime = (d) => { try { return fs.statSync(path.join(d, 'projects')).mtimeMs; } catch { return 0; } };
  return found.sort((a, b) => mtime(b) - mtime(a))[0];
}

function writeOut(file, content) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, 'utf8');
  } catch (err) {
    fail(`Could not write ${file} (${err.code || err.message}).\n    Pick a folder you can write to with --out, e.g. --out ~/Desktop/wrapped.html`);
  }
}

function openFile(file) {
  const cmd = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  try {
    const child = spawn(cmd, [file], { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
  } catch { /* the path is printed anyway */ }
}

const fmtBytes = (b) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${(b / 1e6).toFixed(0)} MB`);

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) { process.stdout.write(HELP); return; }
  if (o.version) { process.stdout.write(`${pkg.version}\n`); return; }

  if (o.demo) {
    const report = demoReport(pkg.version);
    const outFile = path.resolve(o.out || 'claude-code-wrapped-demo.html');
    writeOut(outFile, renderHtml(report));
    process.stdout.write(`\n  \x1b[32m✓\x1b[0m Demo saved to ${outFile}\n\n`);
    if (o.open) openFile(outFile);
    return;
  }

  const claudeDir = o.dir || process.env.CLAUDE_CONFIG_DIR ? path.resolve(o.dir || process.env.CLAUDE_CONFIG_DIR) : defaultClaudeDir();
  if (!hasData(claudeDir)) {
    fail(`No Claude Code data found in ${claudeDir}\n    Use --dir <path> if your data lives somewhere else.`);
  }

  const period = resolvePeriod(o);
  const inRange = (d) => (!period.from || d >= period.from) && (!period.to || d <= period.to);
  const outFile = path.resolve(o.out || `claude-code-wrapped-${period.label}.html`);
  if ([claudeDir, ...claudeDirCandidates()].some((d) => isInside(outFile, d))) fail('Refusing to write inside the Claude Code folder. Pick another --out path.');

  const tty = process.stdout.isTTY;
  process.stdout.write(`\n  \x1b[1m✳ Claude Code Wrapped\x1b[0m  ${period.title}\n  Reading ${claudeDir} (read-only)\n\n`);

  let last = 0;
  const S = await collect({
    claudeDir, inRange,
    onProgress: ({ done, total, bytes, totalBytes }) => {
      if (!tty) return;
      const now = Date.now();
      if (now - last < 80 && done !== total) return;
      last = now;
      const pct = totalBytes ? bytes / totalBytes : done / total;
      const w = 28, filled = Math.round(pct * w);
      process.stdout.write(`\r  [${'█'.repeat(filled)}${'░'.repeat(w - filled)}] ${String(Math.round(pct * 100)).padStart(3)}%  ${done}/${total} files · ${fmtBytes(bytes)}   `);
    },
  });
  if (tty) process.stdout.write('\n');

  const recovered = o.backfill ? backfillFromStatsCache(S, claudeDir, inRange) : [];
  const report = buildReport(S, { period, name: o.name, anonymize: o.anonymize, recoveredDays: recovered, version: pkg.version });

  if (!report.totals.calls && !recovered.length) {
    fail(`No Claude Code activity found for ${period.title}.\n    Try --all, or another --year.`);
  }

  const html = renderHtml(report);
  writeOut(outFile, html);
  if (o.json) {
    const jsonFile = outFile.replace(/\.html?$/i, '') + '.json';
    if (!isInside(jsonFile, claudeDir)) writeOut(jsonFile, JSON.stringify(report, null, 2));
  }

  const t = report.totals;
  const usd = t.cost.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: t.cost < 100 ? 2 : 0 });
  const compact = (n) => Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
  process.stdout.write(
    `\n  ${compact(t.tokens)} tokens · ${usd} API value · ${t.sessions} sessions · ${t.activeDays} active days\n` +
    (recovered.length ? `  \x1b[2m${recovered.length} day(s) recovered from stats-cache.json (estimated)\x1b[0m\n` : '') +
    `\n  \x1b[32m✓\x1b[0m Saved to ${outFile}\n\n`
  );
  if (o.open) openFile(outFile);
}

main().catch((err) => fail(err && err.stack ? err.stack : String(err)));
