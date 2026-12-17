#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
export const gradleArguments = [
  ':iznik-app-updater:testDebugUnitTest',
  '--console=plain', '--stacktrace', '--info', '--max-workers=2',
  '--init-script', '../.github/gradle/ci.init.gradle',
];

export function isTransientDownloadFailure(output) {
  // Never turn application/compiler/test failures into retry-until-green tests.
  if (/There were failing tests|There are test failures|Compilation error|^e: file:/im.test(output)) return false;
  return /\bHTTP[^\n]{0,80}\b(408|429|500|502|503|504)\b|status code[: ]+(408|429|500|502|503|504)\b/i.test(output)
    || /Connection reset|Connection timed out|Read timed out|Remote host terminated the handshake|Temporary failure in name resolution|UnknownHostException/i.test(output)
    || /Error on ZipFile unknown archive|Archive is not a ZIP archive|Unexpected end of ZLIB input stream|zip END header not found/i.test(output);
}

function runGradle(attempt) {
  return new Promise((resolveResult) => {
    let output = '';
    let transient = false;
    let codeFailure = false;
    const child = spawn(process.platform === 'win32' ? 'gradlew.bat' : './gradlew', [
      ...gradleArguments, ...(attempt > 1 ? ['--refresh-dependencies'] : []),
    ], { cwd: join(projectRoot, 'android'), env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    const capture = (stream) => (chunk) => {
      stream.write(chunk);
      output = (output + chunk.toString()).slice(-512 * 1024);
      transient ||= isTransientDownloadFailure(output);
      codeFailure ||= /There were failing tests|There are test failures|Compilation error|^e: file:/im.test(output);
    };
    child.stdout.on('data', capture(process.stdout));
    child.stderr.on('data', capture(process.stderr));
    child.on('error', (error) => {
      console.error(error.message);
      resolveResult({ code: 1, retryable: false });
    });
    child.on('close', (code, signal) => resolveResult({
      code: code ?? 1,
      retryable: !signal && transient && !codeFailure,
    }));
  });
}

export async function runAndroidUpdaterTests({ run = runGradle, wait = delay, log = console.log } = {}) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    log(`[android-ci] Native test attempt ${attempt}/3`);
    const result = await run(attempt);
    if (result.code === 0) return 0;
    if (!result.retryable || attempt === 3) return result.code;
    log(`[android-ci] Dependency/toolchain download failed; retrying in ${attempt * 10}s with refreshed dependencies.`);
    await wait(attempt * 10_000);
  }
  return 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runAndroidUpdaterTests();
}
