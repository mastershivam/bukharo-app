// One-time setup for turn alerts: generates VAPID keys and stores them as Worker secrets without printing them.
// Usage: node scripts/setup-push.js you@example.com   (running it again replaces the keys and breaks existing alerts)
import { execFileSync, spawnSync } from 'node:child_process';

const email = process.argv[2];
if (!email?.includes('@')) {
  console.error('Usage: node scripts/setup-push.js you@example.com');
  process.exit(1);
}
const keys = Object.fromEntries(
  execFileSync(process.execPath, [new URL('./vapid.js', import.meta.url).pathname], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
);
const { status } = spawnSync('npx', ['wrangler', 'secret', 'bulk'], {
  input: JSON.stringify({ ...keys, VAPID_SUBJECT: `mailto:${email}` }),
  stdio: ['pipe', 'inherit', 'inherit'],
});
process.exit(status ?? 1);
