// Runs the Codex CLI (signed in with a ChatGPT plan) non-interactively.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { RESULT_SCHEMA } from './prompt.js';

const DEFAULT_BIN = process.env.CODEX_BIN || 'codex';

function run(bin, args, { input, timeoutMs, env, cwd }) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(bin, args, { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) {
      reject(e);
      return;
    }
    let stdout = '';
    let stderr = '';
    let done = false;
    const finish = (fn, v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      fn(v);
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(reject, new Error(`Codex timeout after ${Math.round(timeoutMs / 1000)} s`));
    }, timeoutMs);
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (e) => finish(reject, e));
    child.on('close', (code) => finish(resolve, { code, stdout, stderr }));
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}

export async function runCodex(prompt, { bin = DEFAULT_BIN, binArgs = [], timeoutMs = 60000, env = {} } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'coach-'));
  try {
    const schemaPath = path.join(dir, 'schema.json');
    const outPath = path.join(dir, 'last.txt');
    await fs.writeFile(schemaPath, JSON.stringify(RESULT_SCHEMA));
    const args = [
      ...binArgs,
      'exec',
      '--skip-git-repo-check',
      '--ephemeral',
      '--sandbox', 'read-only',
      '--color', 'never',
      '--output-schema', schemaPath,
      '-o', outPath,
      '-C', dir,
      '-',
    ];
    const { code, stderr } = await run(bin, args, { input: prompt, timeoutMs, env, cwd: dir }).catch((e) => {
      throw e.code === 'ENOENT' ? new Error('Codex CLI not installed') : e;
    });
    if (code !== 0) throw new Error(`Codex failed (exit ${code}): ${stderr.trim().slice(-500) || 'no output'}`);
    const out = await fs.readFile(outPath, 'utf8').catch(() => '');
    if (!out.trim()) throw new Error('Codex returned no answer');
    return out;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function codexStatus({ bin = DEFAULT_BIN, binArgs = [], env = {}, timeoutMs = 15000 } = {}) {
  try {
    const { code, stdout, stderr } = await run(bin, [...binArgs, 'login', 'status'], { timeoutMs, env });
    const lines = (stdout + stderr).split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('WARNING'));
    const detail = lines[lines.length - 1] || '';
    return { ready: code === 0, detail: code === 0 ? detail || 'Signed in' : detail || 'Not signed in' };
  } catch (e) {
    return { ready: false, detail: e.code === 'ENOENT' ? 'Codex CLI not installed' : e.message };
  }
}
