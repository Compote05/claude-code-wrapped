// Builds a realistic but entirely fictional report, for screenshots and trying the page
// without touching any real data.

export function demoReport(version) {
  let seed = 42;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const year = new Date().getFullYear();
  const pad = (n) => String(n).padStart(2, '0');
  const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  const daily = [];
  const monthly = {};
  const models = [
    { id: 'opus-5-5', name: 'Opus 5.5', share: 0.71, cpm: 0.39 },
    { id: 'sonnet-5-5', name: 'Sonnet 5.5', share: 0.19, cpm: 0.17 },
    { id: 'fable-5-2', name: 'Fable 5.2', share: 0.07, cpm: 0.62 },
    { id: 'haiku-5-5', name: 'Haiku 5.5', share: 0.03, cpm: 0.03 },
  ];
  const wsumCost = models.reduce((a, m) => a + m.share * m.cpm, 0);
  const end = new Date(Math.min(Date.now(), new Date(year, 11, 31).getTime()));
  for (let d = new Date(year, 0, 6); d <= end; d.setDate(d.getDate() + 1)) {
    const month = d.getMonth();
    const ramp = 0.35 + (month / 11) * 0.9;
    const weekend = d.getDay() === 0 || d.getDay() === 6;
    if (rnd() > (weekend ? 0.45 : 0.8) * Math.min(1, ramp + 0.2)) continue;
    const tokens = Math.round((20 + rnd() * 160) * 1e6 * ramp);
    const cost = models.reduce((a, m) => a + (tokens * m.share * m.cpm) / 1e6, 0);
    const k = key(d);
    daily.push({ date: k, tokens, cost: Math.round(cost * 100) / 100, calls: Math.round(tokens / 260000), prompts: Math.round(4 + rnd() * 30), sessions: 1 + Math.floor(rnd() * 4), estimated: false });
    const ym = k.slice(0, 7);
    const mo = (monthly[ym] ||= { month: ym, cost: 0, tokens: 0, byModel: {} });
    mo.cost += cost; mo.tokens += tokens;
    for (const m of models) mo.byModel[m.id] = (mo.byModel[m.id] || 0) + (tokens * m.share * m.cpm) / 1e6;
  }
  const totalTokens = daily.reduce((a, d) => a + d.tokens, 0);
  const totalCost = daily.reduce((a, d) => a + d.cost, 0);
  const prompts = daily.reduce((a, d) => a + d.prompts, 0);
  const sessions = daily.reduce((a, d) => a + d.sessions, 0);
  const split = (t) => ({ cacheRead: Math.round(t * 0.955), cacheWrite: Math.round(t * 0.036), input: Math.round(t * 0.0004), output: Math.round(t * 0.0086) });
  const tt = split(totalTokens);

  const hoursShape = [3, 1, 0, 0, 0, 0, 0, 1, 4, 9, 14, 16, 11, 13, 17, 18, 16, 12, 8, 9, 12, 13, 10, 6];
  const calls = Math.round(totalTokens / 260000);
  const hsum = hoursShape.reduce((a, b) => a + b, 0);
  const hours = hoursShape.map((v) => Math.round((v / hsum) * calls));
  const dayW = [1, 1.1, 1, 0.95, 0.85, 0.45, 0.4];
  const wsum = dayW.reduce((a, b) => a + b, 0);
  const weekdayHour = dayW.map((w) => hours.map((h) => Math.round(h * (w / wsum) * (0.8 + rnd() * 0.4))));

  const proj = [
    ['nebula-api', 82], ['pixel-garden', 54], ['dotfiles', 21], ['invoice-bot', 17], ['astro-blog', 12],
    ['rust-raytracer', 9], ['ml-notebooks', 6], ['k8s-playground', 4],
  ];
  const activeMs = proj.reduce((a, p) => a + p[1], 0) * 3600000 * 1.05;
  const projects = proj.map(([name, h], i) => ({
    name, sessions: Math.round(h * 0.9) + 1, prompts: Math.round(h * 9), calls: Math.round(h * 300),
    tokens: Math.round((totalTokens * h) / 210), cost: Math.round(((totalCost * h) / 210) * 100) / 100, activeMs: h * 3600000 - i * 1e5,
  }));

  const report = {
    meta: {
      version, generatedAt: new Date().toISOString(), period: { label: String(year), title: String(year), year },
      name: 'Ada', anonymized: false, tz: 'Europe/Paris', filesScanned: 412, bytesScanned: 3.1e9, linesRead: 412000, malformedLines: 0,
      recoveredDays: [], backfillFactor: null, firstDay: daily[0].date, lastDay: daily[daily.length - 1].date, demo: true,
    },
    totals: {
      tokens: totalTokens, ...tt, thinking: Math.round(tt.output * 0.3), cost: Math.round(totalCost * 100) / 100, costNoCache: Math.round(totalCost * 9.4),
      calls, subagentCalls: Math.round(calls * 0.12), subagentCost: Math.round(totalCost * 0.08),
      sessions, estimatedSessions: 0, prompts, activeDays: daily.length, activeMs,
      linesAdded: 214380, linesRemoved: 61204, filesEdited: 2311, toolCalls: Math.round(calls * 1.3), subagents: 341,
      mcpCalls: 1820, skillCalls: 96, webSearches: 212, webFetches: 388, gitCommits: 402, compactions: 77,
      interruptions: 158, apiErrors: 9, claudeWorkMs: activeMs * 0.62, unknownPriceCalls: 0, estimatedPriceCalls: 0,
      months: new Set(daily.map((d) => d.date.slice(0, 7))).size,
    },
    models: models.map((m) => {
      const t = Math.round(totalTokens * m.share);
      const s = split(t);
      return { id: m.id, name: m.name, calls: Math.round(calls * m.share), input: s.input, output: s.output, cacheRead: s.cacheRead, cacheWrite: s.cacheWrite, thinking: Math.round(s.output * 0.3), tokens: t, cost: Math.round(((totalCost * m.share * m.cpm) / wsumCost) * 100) / 100, unknownPrice: false, estimatedPrice: false, estTokens: 0 };
    }),
    daily,
    monthly: Object.values(monthly).map((m) => ({ ...m, cost: Math.round(m.cost * 100) / 100 })),
    hours, weekdayHour,
    projects, projectCount: 19,
    tools: [['Bash', 14210], ['Read', 9822], ['Edit', 7310], ['Grep', 4120], ['Write', 2240], ['Glob', 1802], ['mcp__github__create_pull_request', 640], ['Agent', 341], ['WebFetch', 388], ['TodoWrite', 912]].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    bash: [['git', 4210], ['npm', 2210], ['ls', 1430], ['cargo', 1220], ['grep', 980], ['node', 812], ['python', 640], ['docker', 402], ['curl', 288], ['make', 190]].map(([name, count]) => ({ name, count })),
    mcp: [['Github', 1120], ['Linear', 410], ['Playwright', 220], ['Postgres', 70]].map(([name, count]) => ({ name, count })),
    skills: [['frontend-design', 41], ['pdf', 22], ['code-review', 19], ['xlsx', 14]].map(([name, count]) => ({ name, count })),
    agents: [['Explore', 190], ['general-purpose', 98], ['Plan', 53]].map(([name, count]) => ({ name, count })),
    slash: [['/clear', 211], ['/model', 64], ['/compact', 41], ['/review', 33], ['/init', 12]].map(([name, count]) => ({ name, count })),
    languages: [['TypeScript', 1820, 88210], ['Rust', 640, 41200], ['Python', 410, 30120], ['Astro', 120, 14200], ['CSS', 160, 12810], ['Markdown', 300, 9820], ['Go', 60, 6100]].map(([name, count, lines]) => ({ name, count, lines })),
    sessions: [
      ['Migrate auth to passkeys', 'nebula-api', 9.1, 214], ['Raytracer BVH acceleration', 'rust-raytracer', 6.2, 188], ['Garden sprite editor', 'pixel-garden', 5.8, 160],
      ['Invoice PDF parser', 'invoice-bot', 4.4, 121], ['Rate limiter rewrite', 'nebula-api', 4.1, 117], ['Blog redesign', 'astro-blog', 3.2, 88],
    ].map(([title, project, h, cost], i) => ({ title, project, date: daily[Math.floor((daily.length * (i + 2)) / 9)].date, activeMs: h * 3600000, cost, tokens: Math.round(cost * 2.6e6), prompts: Math.round(h * 9), calls: Math.round(h * 160) })),
    prompts: { count: prompts, words: prompts * 41, chars: prompts * 230, longestWords: 1840, please: 612, questions: 1490, fixes: 830, images: 142, shouts: 3, avgWords: 41 },
    records: {
      longestStreak: { days: 23, from: daily[Math.floor(daily.length * 0.7)].date, to: daily[Math.min(daily.length - 1, Math.floor(daily.length * 0.7) + 20)].date },
      busiestDay: (() => { const d = daily.reduce((b, x) => (x.tokens > b.tokens ? x : b)); return { date: d.date, tokens: d.tokens, cost: d.cost }; })(),
      priciestDay: (() => { const d = daily.reduce((b, x) => (x.cost > b.cost ? x : b)); return { date: d.date, cost: d.cost }; })(),
      longestSession: { title: 'Migrate auth to passkeys', date: daily[Math.floor(daily.length / 3)].date, activeMs: 9.1 * 3600000, project: 'nebula-api' },
    },
    persona: { id: 'shell-wizard', title: 'The Shell Wizard', desc: 'The terminal is your natural habitat. Claude just types faster.', traits: ['42% of tool calls were shell commands', '6 programming languages', '1.9 h average session'] },
  };
  return report;
}
