// Reads Claude Code's local data, read-only, and aggregates it.
// Nothing in this file ever writes, moves or locks a file: every file is opened
// with a plain read stream and closed when done.

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { costOf, modelKey, modelName } from './pricing.js';

const WANTED_TYPES = new Set(['assistant', 'user', 'system', 'ai-title', 'custom-title']);

const EXT_LANG = {
  ts: 'TypeScript', tsx: 'TypeScript', mts: 'TypeScript', cts: 'TypeScript',
  js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
  py: 'Python', ipynb: 'Python', rs: 'Rust', go: 'Go', java: 'Java', kt: 'Kotlin', kts: 'Kotlin',
  swift: 'Swift', rb: 'Ruby', php: 'PHP', cs: 'C#', cpp: 'C++', cc: 'C++', cxx: 'C++', hpp: 'C++',
  c: 'C', h: 'C', m: 'Objective-C', scala: 'Scala', dart: 'Dart', lua: 'Lua', luau: 'Luau',
  r: 'R', jl: 'Julia', ex: 'Elixir', exs: 'Elixir', erl: 'Erlang', hs: 'Haskell', clj: 'Clojure',
  zig: 'Zig', nim: 'Nim', sol: 'Solidity', vue: 'Vue', svelte: 'Svelte', astro: 'Astro',
  html: 'HTML', htm: 'HTML', css: 'CSS', scss: 'CSS', sass: 'CSS', less: 'CSS',
  json: 'JSON', jsonc: 'JSON', yaml: 'YAML', yml: 'YAML', toml: 'TOML', xml: 'XML',
  md: 'Markdown', mdx: 'Markdown', sql: 'SQL', sh: 'Shell', bash: 'Shell', zsh: 'Shell',
  ps1: 'PowerShell', psm1: 'PowerShell', bat: 'Batch', cmd: 'Batch', gd: 'GDScript',
  glsl: 'GLSL', hlsl: 'HLSL', wgsl: 'WGSL', shader: 'Shader', tf: 'Terraform', prisma: 'Prisma',
  graphql: 'GraphQL', gql: 'GraphQL', proto: 'Protobuf', dockerfile: 'Docker',
};

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);

// ---------- small helpers ----------

const inc = (obj, key, n = 1) => { obj[key] = (obj[key] || 0) + n; };
const pad = (n) => String(n).padStart(2, '0');
export const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function langOf(filePath) {
  if (!filePath || typeof filePath !== 'string') return null;
  const base = filePath.split(/[\\/]/).pop().toLowerCase();
  if (base === 'dockerfile') return 'Docker';
  if (base === 'makefile') return 'Makefile';
  const ext = base.includes('.') ? base.split('.').pop() : '';
  return EXT_LANG[ext] || null;
}

function projectName(cwd) {
  if (!cwd || typeof cwd !== 'string') return 'Unknown';
  const parts = cwd.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] || cwd;
}

const SHELL_KEYWORDS = new Set([
  'for', 'if', 'then', 'else', 'elif', 'fi', 'do', 'done', 'while', 'until', 'case', 'esac', 'function',
  'in', 'select', 'return', 'exit', 'set', 'unset', 'export', 'local', 'true', 'false', 'break', 'continue',
  'source', 'eval', 'trap', 'wait', 'shift', 'declare', 'readonly', 'EOF', 'try', 'catch', 'foreach',
]);

// "cd foo && npm run build | tee x" -> ["npm", "tee"]
function bashPrograms(command) {
  if (!command || typeof command !== 'string') return [];
  const cleaned = command
    .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?(\n\s*\2\s*(?=\n|$)|$)/g, ' ') // heredoc bodies
    .replace(/"(?:[^"\\]|\\.)*"/g, '""') // quoted strings (inline scripts)
    .replace(/'[^']*'/g, "''")
    .replace(/\$\([^)]*\)/g, '');
  const out = [];
  for (let seg of cleaned.split(/&&|\|\||;|\||\n/)) {
    seg = seg.trim().replace(/^[({]+\s*/, '');
    if (!seg) continue;
    const tokens = seg.split(/\s+/);
    let i = 0;
    while (i < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i])) i++; // FOO=bar cmd
    while (i < tokens.length && /^(sudo|time|exec|env|nohup|command|then|do|else)$/.test(tokens[i])) i++;
    let prog = tokens[i];
    if (!prog || prog === 'cd' || prog.startsWith('#') || prog.startsWith('-') || prog.startsWith('$')) continue;
    prog = prog.replace(/^["'&.]+|["']+$/g, '').split(/[\\/]/).pop().replace(/\.exe$/i, '');
    if (!prog || !/^[A-Za-z][\w.+-]*$/.test(prog) || prog.length > 30 || SHELL_KEYWORDS.has(prog)) continue;
    out.push(prog);
  }
  return out;
}

function mcpServer(toolName) {
  const parts = toolName.split('__');
  if (parts.length < 3) return null;
  const raw = parts[1].replace(/^claude_ai_/, '').replace(/^plugin_[^_]+_/, '');
  // "My_Server" and "my-server" are the same server: normalize to "My Server".
  return raw.split(/[-_\s]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
}

function textOf(content) {
  if (typeof content === 'string') return { text: content, images: 0, toolResult: false };
  if (!Array.isArray(content)) return { text: '', images: 0, toolResult: false };
  let text = '', images = 0, toolResult = false;
  for (const b of content) {
    if (!b || typeof b !== 'object') continue;
    if (b.type === 'text' && typeof b.text === 'string') text += (text ? '\n' : '') + b.text;
    else if (b.type === 'image') images++;
    else if (b.type === 'tool_result') toolResult = true;
  }
  return { text, images, toolResult };
}

const countWords = (s) => (s.match(/[\p{L}\p{N}']+/gu) || []).length;

/** Lists every .jsonl file under dir without following symlinks. */
function findJsonl(dir) {
  const out = [];
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(p);
    }
  }
  return out;
}

async function eachLine(file, onLine) {
  const stream = fs.createReadStream(file, { encoding: 'utf8', flags: 'r' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of rl) onLine(line);
  } finally {
    rl.close();
    stream.destroy();
  }
}

// ---------- main collection ----------

/**
 * @param {object} opts
 * @param {string} opts.claudeDir
 * @param {(d: Date) => boolean} opts.inRange
 * @param {(info: {done: number, total: number, bytes: number, totalBytes: number}) => void} [opts.onProgress]
 */
export async function collect({ claudeDir, inRange, onProgress }) {
  const projectsDir = path.join(claudeDir, 'projects');
  const files = fs.existsSync(projectsDir) ? findJsonl(projectsDir) : [];
  const sizes = files.map((f) => { try { return fs.statSync(f).size; } catch { return 0; } });
  const totalBytes = sizes.reduce((a, b) => a + b, 0);

  const S = {
    filesCount: files.length, totalBytes, lines: 0, malformed: 0,
    seenMsg: new Set(), seenTool: new Set(), seenUser: new Set(),
    models: {}, daily: {}, monthly: {}, hours: Array(24).fill(0),
    weekdayHour: Array.from({ length: 7 }, () => Array(24).fill(0)),
    projects: {}, sessions: {}, titles: {}, customTitles: {},
    tools: {}, bash: {}, mcp: {}, skills: {}, agents: {}, langs: {}, langLines: {}, slash: {},
    editedFiles: new Set(), events: [],
    t: {
      input: 0, output: 0, cacheRead: 0, cw5: 0, cw1h: 0, thinking: 0, cost: 0, calls: 0,
      subagentCalls: 0, subagentCost: 0, webSearches: 0, webFetches: 0, toolCalls: 0,
      linesAdded: 0, linesRemoved: 0, gitCommits: 0, compactions: 0, apiErrors: 0,
      interruptions: 0, claudeWorkMs: 0, costNoCache: 0, unknownPriceCalls: 0, estimatedPriceCalls: 0,
    },
    p: { count: 0, words: 0, chars: 0, longestWords: 0, please: 0, questions: 0, fixes: 0, images: 0, shouts: 0 },
  };

  const session = (sid, cwd) => {
    const key = sid || 'unknown';
    let s = S.sessions[key];
    if (!s) {
      s = S.sessions[key] = { id: key, cwd: null, start: Infinity, end: -Infinity, ts: [], calls: 0, prompts: 0, cost: 0, tokens: 0 };
    }
    if (cwd && !s.cwd) s.cwd = cwd;
    return s;
  };
  const project = (cwd) => {
    const key = cwd || 'Unknown';
    return (S.projects[key] ||= { cwd: key, name: projectName(cwd), sessions: new Set(), calls: 0, prompts: 0, tokens: 0, cost: 0 });
  };
  const day = (d) => (S.daily[dayKey(d)] ||= { tokens: 0, cost: 0, calls: 0, prompts: 0, sessions: new Set() });
  const touch = (d, sid, cwd) => {
    const ms = d.getTime();
    const s = session(sid, cwd);
    if (ms < s.start) s.start = ms;
    if (ms > s.end) s.end = ms;
    s.ts.push(ms);
    S.events.push(ms);
    day(d).sessions.add(s.id);
    if (s.cwd) project(s.cwd).sessions.add(s.id);
    return s;
  };

  const handleAssistant = (r, d) => {
    const m = r.message;
    if (!m || typeof m !== 'object' || m.model === '<synthetic>') return;
    const s = touch(d, r.sessionId, r.cwd);

    // Tool calls: each streamed record holds a different content block, dedupe by block id.
    if (Array.isArray(m.content)) {
      for (const b of m.content) {
        if (!b || b.type !== 'tool_use' || !b.name) continue;
        const bid = b.id || `${r.uuid}:${b.name}`;
        if (S.seenTool.has(bid)) continue;
        S.seenTool.add(bid);
        const name = b.name;
        const input = b.input || {};
        S.t.toolCalls++;
        inc(S.tools, name);
        if (name === 'Bash' || name === 'PowerShell') {
          const cmd = input.command;
          for (const prog of bashPrograms(cmd)) inc(S.bash, prog);
          if (typeof cmd === 'string' && /\bgit\s+commit\b/.test(cmd)) S.t.gitCommits++;
        }
        if (name.startsWith('mcp__')) { const srv = mcpServer(name); if (srv) inc(S.mcp, srv); }
        if (name === 'Skill' && input.skill) inc(S.skills, String(input.skill).slice(0, 60));
        if (name === 'Agent' || name === 'Task') inc(S.agents, String(input.subagent_type || 'general-purpose').slice(0, 60));
        if (name === 'WebSearch') S.t.webSearches++;
        if (name === 'WebFetch') S.t.webFetches++;
        if (EDIT_TOOLS.has(name)) {
          const fp = input.file_path || input.notebook_path;
          const lang = langOf(fp);
          if (lang) inc(S.langs, lang);
        }
      }
    }

    // Token usage: identical on every streamed copy of a response, count it once.
    const key = m.id ? `${m.id}|${r.requestId || ''}` : r.uuid;
    if (!key || S.seenMsg.has(key)) return;
    S.seenMsg.add(key);
    const u = m.usage || {};
    const cc = u.cache_creation || {};
    const cwTotal = +u.cache_creation_input_tokens || 0;
    let cw1h = +cc.ephemeral_1h_input_tokens || 0;
    let cw5 = +cc.ephemeral_5m_input_tokens || 0;
    if (cw1h + cw5 !== cwTotal) cw5 = Math.max(0, cwTotal - cw1h); // older logs: no split, treat as 5m
    const tok = {
      input: +u.input_tokens || 0,
      output: +u.output_tokens || 0,
      cacheRead: +u.cache_read_input_tokens || 0,
      cw5, cw1h,
      webSearch: +(u.server_tool_use && u.server_tool_use.web_search_requests) || 0,
      fast: u.speed === 'fast',
      usGeo: u.inference_geo === 'us',
    };
    const thinking = +(u.output_tokens_details && u.output_tokens_details.thinking_tokens) || 0;
    const total = tok.input + tok.output + tok.cacheRead + cw5 + cw1h;
    const { cost, estimated, unknown } = costOf(m.model, tok);

    const mk = modelKey(m.model) || 'unknown';
    const mo = (S.models[mk] ||= { id: mk, name: modelName(m.model), calls: 0, input: 0, output: 0, cacheRead: 0, cw5: 0, cw1h: 0, thinking: 0, cost: 0, tokens: 0, unknownPrice: false, estimatedPrice: false, estTokens: 0 });
    mo.calls++; mo.input += tok.input; mo.output += tok.output; mo.cacheRead += tok.cacheRead;
    mo.cw5 += cw5; mo.cw1h += cw1h; mo.thinking += thinking; mo.cost += cost; mo.tokens += total;
    if (unknown) mo.unknownPrice = true;
    if (estimated) mo.estimatedPrice = true;

    // What the same call would cost with no prompt caching (every prompt token at base input price).
    const noCache = costOf(m.model, { ...tok, input: tok.input + tok.cacheRead + cw5 + cw1h, cacheRead: 0, cw5: 0, cw1h: 0 }).cost;

    const T = S.t;
    T.costNoCache += noCache;
    T.input += tok.input; T.output += tok.output; T.cacheRead += tok.cacheRead; T.cw5 += cw5; T.cw1h += cw1h;
    T.thinking += thinking; T.cost += cost; T.calls++; T.webSearches += tok.webSearch;
    if (unknown) T.unknownPriceCalls++;
    else if (estimated) T.estimatedPriceCalls++;
    if (r.isSidechain || r.agentId) { T.subagentCalls++; T.subagentCost += cost; }

    const dd = day(d); dd.tokens += total; dd.cost += cost; dd.calls++;
    const ym = dayKey(d).slice(0, 7);
    const mon = (S.monthly[ym] ||= { cost: 0, tokens: 0, byModel: {} });
    mon.cost += cost; mon.tokens += total; inc(mon.byModel, mk, cost);
    S.hours[d.getHours()]++;
    S.weekdayHour[(d.getDay() + 6) % 7][d.getHours()]++;
    s.calls++; s.cost += cost; s.tokens += total;
    const pr = project(s.cwd || r.cwd); pr.calls++; pr.cost += cost; pr.tokens += total;
  };

  const handleUser = (r, d) => {
    touch(d, r.sessionId, r.cwd);

    // Results of file edits: count lines added / removed.
    const tr = r.toolUseResult;
    if (tr && typeof tr === 'object' && !Array.isArray(tr)) {
      if (r.uuid && S.seenUser.has(r.uuid)) return;
      if (r.uuid) S.seenUser.add(r.uuid);
      const fp = tr.filePath;
      let added = 0, removed = 0;
      if (Array.isArray(tr.structuredPatch) && tr.structuredPatch.length) {
        for (const h of tr.structuredPatch) {
          if (!h || !Array.isArray(h.lines)) continue;
          for (const l of h.lines) {
            if (typeof l !== 'string') continue;
            if (l[0] === '+') added++;
            else if (l[0] === '-') removed++;
          }
        }
      } else if (tr.type === 'create' && typeof tr.content === 'string') {
        added = tr.content.split('\n').length;
      }
      if (added || removed) {
        S.t.linesAdded += added; S.t.linesRemoved += removed;
        if (fp) { S.editedFiles.add(fp); const lang = langOf(fp); if (lang) inc(S.langLines, lang, added); }
      }
      return;
    }

    if (r.isMeta || r.isSidechain || r.isCompactSummary || r.isVisibleInTranscriptOnly) return;
    if (tr !== undefined) return;
    const originKind = r.origin && r.origin.kind;
    if (originKind && originKind !== 'human') return;
    const { text, images, toolResult } = textOf(r.message && r.message.content);
    if (toolResult) return;
    const trimmed = text.trim();
    if (!trimmed && !images) return;
    if (r.uuid) { if (S.seenUser.has(r.uuid)) return; S.seenUser.add(r.uuid); }

    const cmd = trimmed.match(/^<command-name>\s*\/?([^<\s]+)\s*<\/command-name>/) ||
      trimmed.match(/<command-name>\s*\/?([^<\s]+)\s*<\/command-name>/);
    if (cmd) { inc(S.slash, '/' + cmd[1].slice(0, 40)); return; }
    if (trimmed.startsWith('[Request interrupted')) { S.t.interruptions++; return; }
    if (trimmed.startsWith('<')) return; // command output, notifications, reminders

    const P = S.p;
    const words = countWords(trimmed);
    P.count++; P.words += words; P.chars += trimmed.length; P.images += images;
    if (words > P.longestWords) P.longestWords = words;
    if (/\b(please|pls|plz|thanks|thank you|thx|merci|stp|svp|s'il te pla[iî]t|s'il vous pla[iî]t|danke|gracias|por favor)\b/i.test(trimmed)) P.please++;
    if (trimmed.includes('?')) P.questions++;
    if (/\b(fix|bug|broken|error|erreur|crash|doesn'?t work|not working|marche pas|fonctionne pas)\b/i.test(trimmed)) P.fixes++;
    if (/[A-Z]{5,}/.test(trimmed) && trimmed === trimmed.toUpperCase() && words >= 2) P.shouts++;
    const s = session(r.sessionId, r.cwd); s.prompts++;
    day(d).prompts++;
    project(s.cwd || r.cwd).prompts++;
  };

  const handleSystem = (r) => {
    if (r.subtype === 'compact_boundary') S.t.compactions++;
    else if (r.subtype === 'api_error') S.t.apiErrors++;
    else if (r.subtype === 'turn_duration' && Number.isFinite(r.durationMs)) S.t.claudeWorkMs += r.durationMs;
  };

  let done = 0, bytesDone = 0;
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    try {
      await eachLine(file, (line) => {
        S.lines++;
        if (!line || line.charCodeAt(0) !== 123 /* { */) return;
        // Fast skip of large record types we never need (request blobs, snapshots...).
        if (line.startsWith('{"type":"')) {
          const end = line.indexOf('"', 9);
          if (end > 0 && !WANTED_TYPES.has(line.slice(9, end))) return;
        }
        let r;
        try { r = JSON.parse(line); } catch { S.malformed++; return; }
        if (!r || typeof r !== 'object') return;
        const type = r.type;
        if (type === 'ai-title') { if (r.sessionId && r.aiTitle) S.titles[r.sessionId] = String(r.aiTitle); return; }
        if (type === 'custom-title') { if (r.sessionId && r.customTitle) S.customTitles[r.sessionId] = String(r.customTitle); return; }
        if (!r.timestamp) return;
        const d = new Date(r.timestamp);
        if (Number.isNaN(d.getTime()) || !inRange(d)) return;
        if (type === 'assistant') handleAssistant(r, d);
        else if (type === 'user') handleUser(r, d);
        else if (type === 'system') handleSystem(r);
      });
    } catch {
      // Unreadable file (locked, deleted mid-scan...): skip it, never fail the whole run.
    }
    done++; bytesDone += sizes[i];
    if (onProgress) onProgress({ done, total: files.length, bytes: bytesDone, totalBytes });
  }

  // Slash commands also live in history.jsonl (prompt history), which often goes back further.
  const historyFile = path.join(claudeDir, 'history.jsonl');
  const slashFromHistory = {};
  if (fs.existsSync(historyFile)) {
    try {
      await eachLine(historyFile, (line) => {
        let r; try { r = JSON.parse(line); } catch { return; }
        if (!r || typeof r.display !== 'string' || !r.timestamp) return;
        const d = new Date(r.timestamp);
        if (Number.isNaN(d.getTime()) || !inRange(d)) return;
        const m = r.display.trim().match(/^\/([a-z0-9][\w:-]{0,40})(\s|$)/i);
        if (m) inc(slashFromHistory, '/' + m[1]);
      });
    } catch { /* ignore */ }
  }
  if (Object.keys(slashFromHistory).length >= Object.keys(S.slash).length) S.slash = slashFromHistory;

  return S;
}

/**
 * Claude Code deletes old transcripts (cleanupPeriodDays, 30 by default) but keeps daily
 * totals in stats-cache.json. Those totals count every streamed copy of a response, so we
 * scale them with a correction factor measured on days where both sources exist.
 */
export function backfillFromStatsCache(S, claudeDir, inRange) {
  const file = path.join(claudeDir, 'stats-cache.json');
  let cache;
  try { cache = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; }
  if (!cache || !Array.isArray(cache.dailyModelTokens)) return [];

  // One correction factor, measured on days present in both sources.
  const overlap = {};
  for (const entry of cache.dailyModelTokens) {
    const dd = S.daily[entry.date];
    if (!dd || !dd.calls) continue;
    const cacheTotal = Object.values(entry.tokensByModel || {}).reduce((a, b) => a + (+b || 0), 0);
    if (!cacheTotal) continue;
    const o = (overlap.__all ||= { cache: 0, real: 0 });
    o.cache += cacheTotal; o.real += dd.tokens;
  }
  const factor = overlap.__all && overlap.__all.cache > 0 ? Math.min(1, overlap.__all.real / overlap.__all.cache) : 1;

  const usage = cache.modelUsage || {};
  const activity = {};
  for (const a of cache.dailyActivity || []) activity[a.date] = a;

  const recovered = [];
  for (const entry of cache.dailyModelTokens) {
    if (!entry || !entry.date || !entry.tokensByModel) continue;
    const [y, mo, da] = entry.date.split('-').map(Number);
    const d = new Date(y, mo - 1, da, 12);
    if (!inRange(d)) continue;
    if (S.daily[entry.date] && S.daily[entry.date].calls) continue; // real data wins

    let dayTokens = 0, dayCost = 0;
    for (const [model, rawTokens] of Object.entries(entry.tokensByModel)) {
      const tokens = (+rawTokens || 0) * factor;
      if (!tokens) continue;
      // Split the day's tokens with this model's all-time mix of token types.
      const mu = usage[model] || {};
      const parts = {
        input: +mu.inputTokens || 0, output: +mu.outputTokens || 0,
        cacheRead: +mu.cacheReadInputTokens || 0, cw: +mu.cacheCreationInputTokens || 0,
      };
      const sum = parts.input + parts.output + parts.cacheRead + parts.cw;
      const share = sum > 0
        ? { input: parts.input / sum, output: parts.output / sum, cacheRead: parts.cacheRead / sum, cw: parts.cw / sum }
        : { input: 0.01, output: 0.01, cacheRead: 0.93, cw: 0.05 };
      const tok = {
        input: tokens * share.input, output: tokens * share.output,
        cacheRead: tokens * share.cacheRead, cw5: 0, cw1h: tokens * share.cw,
      };
      const { cost } = costOf(model, tok);
      S.t.costNoCache += costOf(model, { input: tokens - tok.output, output: tok.output, cacheRead: 0, cw5: 0, cw1h: 0 }).cost;
      const mk = modelKey(model) || 'unknown';
      const m = (S.models[mk] ||= { id: mk, name: modelName(model), calls: 0, input: 0, output: 0, cacheRead: 0, cw5: 0, cw1h: 0, thinking: 0, cost: 0, tokens: 0, unknownPrice: false, estimatedPrice: false, estTokens: 0 });
      m.input += tok.input; m.output += tok.output; m.cacheRead += tok.cacheRead; m.cw1h += tok.cw1h;
      m.cost += cost; m.tokens += tokens; m.estTokens += tokens;
      S.t.input += tok.input; S.t.output += tok.output; S.t.cacheRead += tok.cacheRead; S.t.cw1h += tok.cw1h;
      S.t.cost += cost;
      const ym = entry.date.slice(0, 7);
      const mon = (S.monthly[ym] ||= { cost: 0, tokens: 0, byModel: {} });
      mon.cost += cost; mon.tokens += tokens; inc(mon.byModel, mk, cost);
      dayTokens += tokens; dayCost += cost;
    }
    if (!dayTokens) continue;
    const dd = (S.daily[entry.date] ||= { tokens: 0, cost: 0, calls: 0, prompts: 0, sessions: new Set() });
    dd.tokens += dayTokens; dd.cost += dayCost; dd.estimated = true;
    const act = activity[entry.date];
    dd.estSessions = act ? +act.sessionCount || 0 : 0;
    recovered.push(entry.date);
  }
  S.backfillFactor = factor;
  return recovered.sort();
}
