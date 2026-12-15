// Fake `codex` binary for tests. Behaviour via FAKE_CODEX env var.
import fs from 'node:fs';

const args = process.argv.slice(2);
const mode = process.env.FAKE_CODEX || 'ok';

if (args[0] === 'login' && args[1] === 'status') {
  if (mode === 'loggedout') {
    console.error('WARNING: failed to clean up stale arg0 temp dirs: Permission denied (os error 13)');
    console.log('Not logged in');
    process.exit(1);
  }
  console.log('Logged in using ChatGPT');
  process.exit(0);
}

let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  if (mode === 'fail') {
    console.error('boom: not logged in');
    process.exit(2);
  }
  if (mode === 'sleep') {
    setTimeout(() => process.exit(0), 10000);
    return;
  }
  const out = args[args.indexOf('-o') + 1];
  const i = args.indexOf('--output-schema');
  const schema = i >= 0 ? JSON.parse(fs.readFileSync(args[i + 1], 'utf8')) : null;
  fs.writeFileSync(out, JSON.stringify({ echo: input.trim(), schema, args }));
  process.exit(0);
});
