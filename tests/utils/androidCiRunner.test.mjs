import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

import { gradleArguments, isTransientDownloadFailure, runAndroidUpdaterTests } from '../../scripts/run-android-updater-tests.mjs';

describe('Android CI download failure classification', () => {
  it.each([
    'Failed to get resource: GET. [HTTP HTTP/1.1 429 Too Many Requests: https://repo.maven.apache.org/example.pom]',
    'Could not GET artifact: server returned status code 503',
    'java.net.SocketTimeoutException: Read timed out',
    'java.net.UnknownHostException: plugins.gradle.org',
    'Warning: Error on ZipFile unknown archive. Archive is not a ZIP archive',
  ])('recognizes transient infrastructure failures: %s', (output) => {
    expect(isTransientDownloadFailure(output)).toBe(true);
  });

  it.each([
    'There were failing tests. See the report.',
    'Compilation error. Unresolved reference Coroutine.',
    'e: file:///project/Module.kt:46: Unresolved reference',
    'Task not found in project.',
    'Plugin version does not exist.',
    'HTTP HTTP/1.1 401 Unauthorized',
    'HTTP HTTP/1.1 404 Not Found',
    'HTTP HTTP/1.1 429 Too Many Requests\nThere were failing tests.',
    'Read timed out\nCompilation error.',
  ])('does not retry code/configuration/test failures: %s', (output) => {
    expect(isTransientDownloadFailure(output)).toBe(false);
  });
});

describe('Android CI bounded retries', () => {
  function options(results) {
    const run = vi.fn();
    for (const result of results) run.mockResolvedValueOnce(result);
    return { run, wait: vi.fn().mockResolvedValue(undefined), log: vi.fn() };
  }

  it('runs real tests once on success', async () => {
    const deps = options([{ code: 0, retryable: false }]);
    expect(await runAndroidUpdaterTests(deps)).toBe(0);
    expect(deps.run).toHaveBeenCalledExactlyOnceWith(1);
    expect(deps.wait).not.toHaveBeenCalled();
    expect(gradleArguments).toContain(':iznik-app-updater:testDebugUnitTest');
    expect(gradleArguments).toContain('../.github/gradle/ci.init.gradle');
    expect(gradleArguments).not.toContain('--continue');
  });

  it('retries a download failure with backoff, then requires successful tests', async () => {
    const deps = options([{ code: 1, retryable: true }, { code: 0, retryable: false }]);
    expect(await runAndroidUpdaterTests(deps)).toBe(0);
    expect(deps.run.mock.calls).toEqual([[1], [2]]);
    expect(deps.wait).toHaveBeenCalledExactlyOnceWith(10_000);
  });

  it('fails immediately for a genuine test/compiler failure', async () => {
    const deps = options([{ code: 1, retryable: false }]);
    expect(await runAndroidUpdaterTests(deps)).toBe(1);
    expect(deps.run).toHaveBeenCalledTimes(1);
    expect(deps.wait).not.toHaveBeenCalled();
  });

  it('still fails after three infrastructure failures', async () => {
    const deps = options(Array(3).fill({ code: 1, retryable: true }));
    expect(await runAndroidUpdaterTests(deps)).toBe(1);
    expect(deps.run.mock.calls).toEqual([[1], [2], [3]]);
    expect(deps.wait.mock.calls).toEqual([[10_000], [20_000]]);
  });

  it('routes only Foojay to its actual publishing repository', () => {
    const init = readFileSync('.github/gradle/ci.init.gradle', 'utf8');
    expect(init).toContain('exclusiveContent');
    expect(init).toContain("url = 'https://plugins.gradle.org/m2'");
    expect(init).toContain("includeGroup('org.gradle.toolchains.foojay-resolver-convention')");
    expect(init).toContain("includeGroup('org.gradle.toolchains')");
    expect(init).toContain('mavenCentral()');
    expect(init).toContain('google()');
    expect(init).toContain('gradlePluginPortal()');
    const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
    expect(workflow).toContain('gradle/actions/setup-gradle@v4');
    expect(workflow).toContain('node scripts/run-android-updater-tests.mjs');
  });

  it('does not create another APK release for a CI/test-only fix', () => {
    const releaseWorkflow = readFileSync('.github/workflows/build-release-apk.yml', 'utf8');
    expect(releaseWorkflow).toContain("- '.github/**'");
    expect(releaseWorkflow).toContain("- 'scripts/**'");
    expect(releaseWorkflow).toContain("- 'tests/**'");
  });

  it('restricts production deployment to the customer repository', () => {
    const workflow = readFileSync('.github/workflows/deploy-production.yml', 'utf8');
    const job = workflow.slice(workflow.indexOf('\n  deploy:'));
    expect(job).toContain("if: ${{ github.repository == 'osmankamilcil/iznik-sales' }}");
    expect(job.indexOf('if:')).toBeLessThan(job.indexOf('runs-on:'));
  });
});
