/**
 * PreToolUse hook. While someone's dev server answers on 5173, starting another server or a
 * browser suite asks the person first. They have said "they're already running", "use the same
 * server as i am" and "there's a server already running. do not run tests": a second server
 * shows the agent another world than theirs, and the Playwright suites take the real mouse
 * pointer (CLAUDE.md). Attach to theirs instead: preview_start { name: "running" }.
 */
import { createConnection } from 'node:net';

const PORT = 5173;
// A command that only names these (a grep over vite.config.ts, a commit message) must not ask, so
// each is matched where a command starts: the line's start, after ; & | ( ` {, or in `sh -c '…'`,
// past any VAR=value and wrappers such as env or `pnpm exec`.
const AT = String.raw`(?:^|[\n;&|(\x60{]|-c\s+['"])\s*(?:(?:\w+=\S*|env|exec|nohup|time|command)\s+)*`;
const END = String.raw`(?=\s|$|[;&|)'"\x60])`;
const SCRIPTS = 'dev|preview|start|test:render|test:auth|perf|trace|screenshots|studio';
const RUNNER = String.raw`(?:(?:pnpm\s+(?:exec|dlx)|npx)\s+)?`;
const STARTS = new RegExp(AT + '(?:' + [
  String.raw`pnpm\b[^\n;&|]*?\s(?:${SCRIPTS})${END}`,
  String.raw`${RUNNER}(?:\S*/)?vite${END}(?!\s+build\b)`,
  String.raw`${RUNNER}(?:\S*/)?playwright\s+test\b`,
  String.raw`(?:node\b[^\n;&|]*?\s)?(?:\./)?scripts/dev\.ts${END}`,
].join('|') + ')');

const input = JSON.parse(await new Promise<string>((resolve) => {
  let s = '';
  process.stdin.on('data', (d) => (s += d)).on('end', () => resolve(s));
})) as { tool_name: string; tool_input: { command?: string; name?: string } };

const starts =
  input.tool_name === 'Bash'
    ? STARTS.test(input.tool_input.command ?? '')
    : input.tool_name.endsWith('preview_start') && !!input.tool_input.name && input.tool_input.name !== 'running';
if (!starts) process.exit(0);

const listening = await new Promise<boolean>((resolve) => {
  const s = createConnection({ host: 'localhost', port: PORT });
  s.setTimeout(400, () => (s.destroy(), resolve(false)));
  s.on('connect', () => (s.end(), resolve(true))).on('error', () => resolve(false));
});
if (!listening) process.exit(0);

console.log(JSON.stringify({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'ask',
    permissionDecisionReason:
      `A dev server is already running on ${PORT}, probably the person's. Use it (preview_start { name: "running" }, or ?offline&cam=… URLs on it) ` +
      'instead of starting another; browser suites also take the real mouse pointer. Start this only if they asked for it.',
  },
}));
