/**
 * Repo rules that types cannot express. Each rule names the file or function to use instead.
 *
 *   node scripts/check.ts            check the working tree
 *   node scripts/check.ts <files…>   check only these files (used to prove a rule on a past revision)
 *
 * An exception goes on the offending line, or the line above it, as
 *   // check-allow <rule>: <reason> (until YYYY-MM-DD, approved by <person>)
 * and fails once its date has passed, when any part is missing or when the approver is a placeholder
 * such as "pending".
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

interface Rule {
  id: string;
  /** Files the rule applies to. */
  files: RegExp;
  pattern: RegExp;
  message: string;
}

const RULES: Rule[] = [
  {
    id: 'name-case',
    files: /^(apps|packages)\/.*\.ts$/,
    // `name.toLowerCase()`, `p.info.name.toLowerCase()`, `idOrName.toLowerCase()`, `agentName(x).toLowerCase()`; not `username`.
    pattern: /(?:\bname|Name)\)?\.toLowerCase\(\)/,
    message:
      'Display names are compared one way everywhere: sameName(a, b) or displayKey(name) from @oilrig/shared ' +
      '(packages/shared/src/protocol/account.ts). toLowerCase() misses spacing, compatibility forms and invisible characters.',
  },
  {
    id: 'native-dialog',
    files: /^apps\/client\/src\/.*\.ts$/,
    // `confirm(…)`, `window.alert(…)`; not `this.confirm.ask(…)` or `confirmDialog()`.
    pattern: /(?:^|[^\w.$])(?:window\.)?(?:alert|confirm|prompt)\(/,
    message:
      "The browser's own alert, confirm and prompt look like nothing else in the game and stop its frame loop. " +
      'Ask with confirmDialog() (apps/client/src/ui/components/dialog.ts); the game has one in UI.confirm.',
  },
];

/** What stands where an approver's name should: an exception nobody approved is not one. */
const NOBODY = /^(pending|tbd|todo|none|nobody|n\/a|\?+|<.*>)$/i;
const ALLOW = /\/\/ check-allow ([\w-]+): (.+) \(until (\d{4}-\d{2}-\d{2}), approved by ([^)]+)\)/;

const args = process.argv.slice(2);
const files = args.length ? args : execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { encoding: 'utf8' }).split('\n').filter(Boolean);
const today = new Date().toISOString().slice(0, 10);
const failures: string[] = [];

for (const file of files) {
  const rules = RULES.filter((r) => r.files.test(file));
  if (!rules.length) continue;
  let lines: string[];
  try {
    lines = readFileSync(file, 'utf8').split('\n');
  } catch {
    continue; // deleted but still listed
  }
  lines.forEach((line, i) => {
    for (const rule of rules) {
      if (!rule.pattern.test(line)) continue;
      const allow = [line, lines[i - 1] ?? ''].map((l) => ALLOW.exec(l)).find((m) => m?.[1] === rule.id);
      const unnamed = allow && NOBODY.test(allow[4].trim());
      if (allow && !unnamed && allow[3] >= today) continue;
      const why = unnamed ? `its exception is approved by "${allow[4].trim()}", which names nobody` : allow ? `its exception expired on ${allow[3]}` : rule.message;
      failures.push(`${file}:${i + 1}  [${rule.id}] ${why}\n    ${line.trim()}`);
    }
  });
}

if (failures.length) {
  console.error(failures.join('\n\n'));
  console.error(`\n${failures.length} problem(s). See the rule table in CLAUDE.md.`);
  process.exit(1);
}
console.log(`check: ${RULES.length} rule(s), ${files.length} files, no problems`);
