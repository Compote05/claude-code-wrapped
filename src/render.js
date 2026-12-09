import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Embeds the report in the template as inert JSON (escaped so no data can break out of the tag). */
export function renderHtml(report) {
  const template = fs.readFileSync(path.join(__dirname, 'template.html'), 'utf8');
  const json = JSON.stringify(report)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .split(String.fromCharCode(0x2028)).join('\\u2028')
    .split(String.fromCharCode(0x2029)).join('\\u2029');
  const title = `Claude Code Wrapped ${report.meta.period.title}`.replace(/[<>&"]/g, '');
  return template
    .replace('__TITLE__', () => title)
    .replace('"__REPORT_DATA__"', () => json);
}
