// Turns raw aggregates into the report the page renders.

import { dayKey } from './collect.js';

const IDLE_GAP_MS = 15 * 60 * 1000;

const top = (obj, n, key = 'count') =>
  Object.entries(obj).sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, v]) => ({ name, [key]: v }));

function activeMs(sortedTs) {
  let total = 0;
  for (let i = 1; i < sortedTs.length; i++) {
    const gap = sortedTs[i] - sortedTs[i - 1];
    if (gap > 0 && gap <= IDLE_GAP_MS) total += gap;
  }
  return total;
}

function streaks(days) {
  // days: sorted array of "YYYY-MM-DD"
  let best = { days: 0, from: null, to: null };
  let cur = { days: 0, from: null, to: null };
  let prev = null;
  for (const k of days) {
    const [y, m, d] = k.split('-').map(Number);
    const t = new Date(y, m - 1, d).getTime();
    if (prev !== null && Math.round((t - prev) / 86400000) === 1) { cur.days++; cur.to = k; }
    else cur = { days: 1, from: k, to: k };
    if (cur.days > best.days) best = { ...cur };
    prev = t;
  }
  return best;
}

const round = (n, d = 4) => Math.round(n * 10 ** d) / 10 ** d;

function persona(r) {
  const totalHour = r.hours.reduce((a, b) => a + b, 0) || 1;
  const night = [22, 23, 0, 1, 2, 3, 4].reduce((a, h) => a + r.hours[h], 0) / totalHour;
  const morning = [5, 6, 7, 8, 9].reduce((a, h) => a + r.hours[h], 0) / totalHour;
  const weekendCalls = r.weekdayHour[5].concat(r.weekdayHour[6]).reduce((a, b) => a + b, 0);
  const weekend = weekendCalls / totalHour;
  const toolTotal = r.tools.reduce((a, t) => a + t.count, 0) || 1;
  const toolShare = (names) => r.tools.filter((t) => names.includes(t.name)).reduce((a, t) => a + t.count, 0) / toolTotal;
  const shell = toolShare(['Bash', 'PowerShell']);
  const builder = toolShare(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
  const research = toolShare(['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch']);
  const mcp = r.tools.filter((t) => t.name.startsWith('mcp__')).reduce((a, t) => a + t.count, 0) / toolTotal;
  const agents = (r.tools.find((t) => t.name === 'Agent' || t.name === 'Task') || { count: 0 }).count;
  const sessions = r.totals.sessions || 1;
  const avgSessionH = r.totals.activeMs / sessions / 3600000;
  const NOT_CODE = new Set(['Markdown', 'JSON', 'YAML', 'TOML', 'XML', 'HTML', 'CSS', 'Shell', 'Batch', 'PowerShell', 'Makefile', 'Docker', 'SQL']);
  const langs = r.languages.filter((l) => !NOT_CODE.has(l.name) && l.count >= 5).length;

  const candidates = [
    { id: 'night-owl', score: night / 0.3, title: 'The Night Owl', desc: 'Your best ideas show up after dark. While the world sleeps, you and Claude ship.', trait: `${Math.round(night * 100)}% of your activity after 10 PM` },
    { id: 'early-bird', score: morning / 0.25, title: 'The Early Bird', desc: 'Coffee, a fresh context window, and a head start on everyone else.', trait: `${Math.round(morning * 100)}% of your activity before 10 AM` },
    { id: 'weekend-warrior', score: weekend / 0.35, title: 'The Weekend Warrior', desc: 'Weekdays are for meetings. Weekends are for building.', trait: `${Math.round(weekend * 100)}% of your activity on weekends` },
    { id: 'conductor', score: (agents / sessions) / 1.2, title: 'The Conductor', desc: 'Why do it yourself when you can orchestrate a whole team of agents?', trait: `${agents.toLocaleString('en-US')} subagents launched` },
    { id: 'shell-wizard', score: shell / 0.5, title: 'The Shell Wizard', desc: 'The terminal is your natural habitat. Claude just types faster.', trait: `${Math.round(shell * 100)}% of tool calls were shell commands` },
    { id: 'architect', score: builder / 0.3, title: 'The Architect', desc: 'You don’t explore, you build. File after file, feature after feature.', trait: `${Math.round(builder * 100)}% of tool calls were edits` },
    { id: 'detective', score: research / 0.45, title: 'The Detective', desc: 'Read first, change later. You understand the codebase before touching it.', trait: `${Math.round(research * 100)}% of tool calls were reading and searching` },
    { id: 'integrator', score: mcp / 0.3, title: 'The Integrator', desc: 'You plugged Claude into everything. MCP servers are your superpower.', trait: `${Math.round(mcp * 100)}% of tool calls went through MCP` },
    { id: 'marathoner', score: avgSessionH / 2.5, title: 'The Marathoner', desc: 'Short sessions are for other people. You go deep and you stay there.', trait: `${avgSessionH.toFixed(1)} h average session` },
    { id: 'polyglot', score: langs / 8, title: 'The Polyglot', desc: 'One language was never going to be enough.', trait: `${langs} programming languages` },
  ];
  candidates.sort((a, b) => b.score - a.score);
  const [main, ...rest] = candidates;
  if (!main || main.score < 0.5) {
    return { id: 'explorer', title: 'The Explorer', desc: 'A bit of everything, a lot of curiosity. You’re just getting started.', traits: candidates.slice(0, 3).map((c) => c.trait) };
  }
  return { id: main.id, title: main.title, desc: main.desc, traits: [main.trait, ...rest.slice(0, 2).map((c) => c.trait)] };
}

export function buildReport(S, { period, name, anonymize, recoveredDays, version }) {
  const T = S.t;

  // Sessions
  const sessions = Object.values(S.sessions).filter((s) => s.ts.length);
  for (const s of sessions) {
    s.ts.sort((a, b) => a - b);
    s.activeMs = activeMs(s.ts);
    s.title = S.customTitles[s.id] || S.titles[s.id] || null;
  }
  S.events.sort((a, b) => a - b);
  const totalActiveMs = activeMs(S.events);

  // Projects (active time = union of their sessions' timestamps)
  const projTs = {};
  for (const s of sessions) {
    const key = s.cwd || 'Unknown';
    const arr = (projTs[key] ||= []);
    for (const t of s.ts) arr.push(t);
  }
  let projects = Object.values(S.projects)
    .filter((p) => p.calls || p.prompts)
    .map((p) => {
      const ts = (projTs[p.cwd] || []).sort((a, b) => a - b);
      return { name: p.name, sessions: p.sessions.size, prompts: p.prompts, calls: p.calls, tokens: p.tokens, cost: round(p.cost), activeMs: activeMs(ts) };
    })
    .sort((a, b) => b.activeMs - a.activeMs || b.cost - a.cost);

  // Merge projects that share a folder name (same repo cloned twice, worktrees...)
  const merged = new Map();
  for (const p of projects) {
    const m = merged.get(p.name);
    if (!m) merged.set(p.name, { ...p });
    else for (const k of ['sessions', 'prompts', 'calls', 'tokens', 'cost', 'activeMs']) m[k] += p[k];
  }
  projects = [...merged.values()].sort((a, b) => b.activeMs - a.activeMs || b.cost - a.cost);
  const projectAlias = new Map();
  if (anonymize) projects.forEach((p, i) => { projectAlias.set(p.name, `Project ${String.fromCharCode(65 + (i % 26))}${i >= 26 ? Math.floor(i / 26) : ''}`); p.name = projectAlias.get(p.name); });

  // Daily series
  const dayKeys = Object.keys(S.daily).sort();
  const daily = dayKeys.map((k) => {
    const d = S.daily[k];
    return { date: k, tokens: Math.round(d.tokens), cost: round(d.cost), calls: d.calls, prompts: d.prompts, sessions: d.sessions.size || d.estSessions || 0, estimated: !!d.estimated };
  }).filter((d) => d.tokens > 0 || d.prompts > 0);
  const activeDays = daily.map((d) => d.date);
  const streak = streaks(activeDays);
  const busiest = daily.reduce((b, d) => (d.tokens > (b ? b.tokens : -1) ? d : b), null);
  const priciest = daily.reduce((b, d) => (d.cost > (b ? b.cost : -1) ? d : b), null);
  const estimatedSessions = daily.filter((d) => d.estimated).reduce((a, d) => a + d.sessions, 0);

  const monthly = Object.keys(S.monthly).sort().map((k) => ({
    month: k, cost: round(S.monthly[k].cost), tokens: Math.round(S.monthly[k].tokens),
    byModel: Object.fromEntries(Object.entries(S.monthly[k].byModel).map(([m, c]) => [m, round(c)])),
  }));

  const models = Object.values(S.models)
    .filter((m) => m.tokens > 0)
    .map((m) => ({
      id: m.id, name: m.name, calls: m.calls,
      input: Math.round(m.input), output: Math.round(m.output), cacheRead: Math.round(m.cacheRead),
      cacheWrite: Math.round(m.cw5 + m.cw1h), thinking: m.thinking, tokens: Math.round(m.tokens),
      cost: round(m.cost), unknownPrice: m.unknownPrice, estimatedPrice: m.estimatedPrice, estTokens: Math.round(m.estTokens),
    }))
    .sort((a, b) => b.tokens - a.tokens);

  const tools = top(S.tools, 40);
  const languages = Object.keys({ ...S.langs, ...S.langLines })
    .map((l) => ({ name: l, count: S.langs[l] || 0, lines: S.langLines[l] || 0 }))
    .sort((a, b) => b.lines - a.lines || b.count - a.count);

  const topSessions = sessions
    .filter((s) => s.calls > 0)
    .sort((a, b) => b.cost - a.cost)
    .slice(0, 10)
    .map((s) => {
      const projName = s.cwd ? s.cwd.split(/[\\/]+/).filter(Boolean).pop() : 'Unknown';
      return {
        title: anonymize ? null : s.title,
        project: anonymize ? (projectAlias.get(projName) || 'Project') : projName,
        date: dayKey(new Date(s.start)), activeMs: s.activeMs, cost: round(s.cost), tokens: Math.round(s.tokens), prompts: s.prompts, calls: s.calls,
      };
    });
  const longest = sessions.reduce((b, s) => (s.activeMs > (b ? b.activeMs : -1) ? s : b), null);

  const totals = {
    tokens: Math.round(T.input + T.output + T.cacheRead + T.cw5 + T.cw1h),
    input: Math.round(T.input), output: Math.round(T.output), cacheRead: Math.round(T.cacheRead),
    cacheWrite: Math.round(T.cw5 + T.cw1h), thinking: T.thinking, cost: round(T.cost, 2), calls: T.calls,
    costNoCache: round(T.costNoCache, 2),
    subagentCalls: T.subagentCalls, subagentCost: round(T.subagentCost, 2),
    sessions: sessions.filter((s) => s.calls > 0 || s.prompts > 0).length + estimatedSessions,
    estimatedSessions,
    prompts: S.p.count, activeDays: activeDays.length, activeMs: totalActiveMs,
    linesAdded: T.linesAdded, linesRemoved: T.linesRemoved, filesEdited: S.editedFiles.size,
    toolCalls: T.toolCalls, subagents: Object.values(S.agents).reduce((a, b) => a + b, 0),
    mcpCalls: Object.values(S.mcp).reduce((a, b) => a + b, 0),
    skillCalls: Object.values(S.skills).reduce((a, b) => a + b, 0),
    webSearches: T.webSearches, webFetches: T.webFetches, gitCommits: T.gitCommits,
    compactions: T.compactions, interruptions: T.interruptions, apiErrors: T.apiErrors,
    claudeWorkMs: T.claudeWorkMs, unknownPriceCalls: T.unknownPriceCalls, estimatedPriceCalls: T.estimatedPriceCalls,
    months: new Set(activeDays.map((d) => d.slice(0, 7))).size,
  };

  const report = {
    meta: {
      version, generatedAt: new Date().toISOString(), period, name: name || null, anonymized: !!anonymize,
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
      filesScanned: S.filesCount, bytesScanned: S.totalBytes, linesRead: S.lines, malformedLines: S.malformed,
      recoveredDays: recoveredDays || [], backfillFactor: S.backfillFactor ? round(S.backfillFactor, 3) : null,
      firstDay: activeDays[0] || null, lastDay: activeDays[activeDays.length - 1] || null,
    },
    totals,
    models, daily, monthly,
    hours: S.hours, weekdayHour: S.weekdayHour,
    projects: projects.slice(0, 20),
    projectCount: projects.length,
    tools,
    bash: top(S.bash, 20),
    mcp: top(S.mcp, 15),
    skills: top(S.skills, 15),
    agents: top(S.agents, 15),
    slash: top(S.slash, 15),
    languages: languages.slice(0, 15),
    sessions: topSessions,
    prompts: { ...S.p, avgWords: S.p.count ? Math.round(S.p.words / S.p.count) : 0 },
    records: {
      longestStreak: streak,
      busiestDay: busiest ? { date: busiest.date, tokens: busiest.tokens, cost: busiest.cost } : null,
      priciestDay: priciest ? { date: priciest.date, cost: priciest.cost } : null,
      longestSession: longest ? {
        title: anonymize ? null : longest.title, date: dayKey(new Date(longest.start)), activeMs: longest.activeMs,
        project: anonymize ? null : (longest.cwd ? longest.cwd.split(/[\\/]+/).filter(Boolean).pop() : null),
      } : null,
    },
  };
  report.persona = persona(report);
  return report;
}
