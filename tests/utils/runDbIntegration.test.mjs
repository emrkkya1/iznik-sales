import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const fixtures = [];

afterEach(() => {
  for (const fixture of fixtures.splice(0)) rmSync(fixture, { recursive: true, force: true });
});

function runFixture(apiUrl = 'http://127.0.0.1:54321') {
  const root = mkdtempSync(path.join(tmpdir(), 'iznik-db-runner-'));
  fixtures.push(root);
  for (const directory of ['scripts', 'supabase', '.git', 'bin']) {
    mkdirSync(path.join(root, directory));
  }
  copyFileSync('scripts/run-db-integration.mjs', path.join(root, 'scripts/run-db-integration.mjs'));
  writeFileSync(path.join(root, 'supabase/config.toml'), 'project_id = "runner-test"\n');
  const callsPath = path.join(root, 'calls.jsonl');
  const executable = path.join(root, 'bin/npx');
  writeFileSync(executable, `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.RUNNER_CALLS, JSON.stringify(args) + '\\n');
if (args[0] === 'vitest') process.exit(0);
if (args[0] !== '--yes' || args[1] !== 'supabase@2.117.0') process.exit(42);
if (args[2] === 'status') {
  console.log(JSON.stringify({
    API_URL: process.env.RUNNER_API_URL,
    DB_URL: 'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
    ANON_KEY: 'fake-anon', SERVICE_ROLE_KEY: 'fake-service'
  }));
}
`);
  chmodSync(executable, 0o755);
  const result = spawnSync(process.execPath, ['scripts/run-db-integration.mjs'], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${path.join(root, 'bin')}${path.delimiter}${process.env.PATH}`,
      RUNNER_CALLS: callsPath,
      RUNNER_API_URL: apiUrl,
    },
  });
  const calls = readFileSync(callsPath, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  return { result, calls };
}

describe('database integration runner CLI pin', () => {
  it('pins start, local reset and status before running integration tests', () => {
    const { result, calls } = runFixture();
    expect(result.status, result.stderr).toBe(0);
    expect(calls).toEqual([
      ['--yes', 'supabase@2.117.0', 'start'],
      ['--yes', 'supabase@2.117.0', 'db', 'reset', '--local', '--yes'],
      ['--yes', 'supabase@2.117.0', 'status', '-o', 'json'],
      ['vitest', 'run', '--config', 'vitest.integration.config.mjs'],
    ]);
    expect(result.stdout).not.toContain('fake-service');
    expect(result.stdout).not.toContain('fake-anon');
  });

  it('still refuses to run integration tests against a remote API', () => {
    const { result, calls } = runFixture('https://example.supabase.co');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Refusing to run');
    expect(calls.some((args) => args[0] === 'vitest')).toBe(false);
  });

  it('matches the CI and production deployment CLI versions', () => {
    for (const workflow of ['ci.yml', 'deploy-production.yml']) {
      const source = readFileSync(path.join('.github/workflows', workflow), 'utf8');
      expect(source).toMatch(/version:\s*2\.117\.0\b/);
    }
  });
});
