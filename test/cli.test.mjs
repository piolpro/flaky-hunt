import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const fixture = name => join(root, 'test', 'fixtures', name);
const run = (args, env) => spawnSync(process.execPath, [join(root, 'dist/cli.js'), ...args], {
  encoding: 'utf8',
  env: { ...process.env, ...env },
});

function workspace(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'flaky-hunt-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}

for (const [runner, language] of [['jest', 'js'], ['vitest', 'js'], ['pytest', 'python'], ['go', 'go']]) {
  test(`${runner} finds a real alternating test in two attempts`, t => {
    const state = join(workspace(t), 'state');
    const selected = language === 'js' ? ['--runner', runner] : [];
    const result = run(['--cwd', fixture(language), ...selected, '--runs', '2', '--format', 'json', '--fail-on-flaky'], {
      FLAKY_FIXTURE_STATE: state,
    });
    assert.equal(result.status, 1, result.stderr + result.stdout);
    const report = JSON.parse(result.stdout);
    assert.equal(report.runner, runner);
    assert.equal(report.completedRuns, 2);
    assert.equal(report.flakyTests, 1);
    assert.equal(report.tests.length, 3);
    assert.match(report.tests[0].name, /alternates/i);
    assert.equal(report.tests[0].passRate, 0.5);
    assert.equal(report.tests[0].passed, 1);
    assert.equal(report.tests[0].failed, 1);
    assert.equal(report.tests.find(x => x.skipped).passRate, null);
  });
}

const suite = '<testsuite name="demo"><testcase name="test sample"/></testsuite>';
const writeReport = `node -e 'require("node:fs").writeFileSync(process.env.FLAKY_HUNT_JUNIT, \`${suite}\`)'`;

test('custom commands receive a fresh report path and can write to an explicit path', t => {
  const cwd = workspace(t);
  const result = run(['--cwd', cwd, '--cmd', writeReport, '--runs', '2', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(JSON.parse(result.stdout).tests[0].passed, 2);
  const explicit = run(['--cwd', cwd, '--cmd', writeReport, '--runs', '2', '--junit', 'result.xml', '--format', 'json']);
  assert.equal(explicit.status, 0, explicit.stderr + explicit.stdout);
  assert.equal(readFileSync(join(cwd, 'result.xml'), 'utf8'), suite);
});

test('an incomplete first run is not treated as a passing or failing test result', t => {
  const cwd = workspace(t);
  const report = join(cwd, 'report.xml');
  writeFileSync(report, suite);
  const cmd = `if [ -f marker ]; then ${writeReport}; else touch marker; fi`;
  const result = run(['--cwd', cwd, '--cmd', cmd, '--junit', report, '--runs', '2', '--format', 'json', '--fail-on-flaky']);
  assert.equal(result.status, 2, result.stderr + result.stdout);
  const data = JSON.parse(result.stdout);
  assert.equal(data.completedRuns, 1);
  assert.match(data.runs[0].error, /fresh report/);
  assert.equal(data.tests[0].missing, 0);
  assert.equal(data.tests[0].passed, 1);
});

test('invalid run counts, ambiguous autodetection, and timeouts exit 2', () => {
  const invalid = run(['--runs', '0']);
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /positive integer/);
  const ambiguous = run(['--cwd', fixture('js')]);
  assert.equal(ambiguous.status, 2);
  assert.match(ambiguous.stderr, /Multiple runners detected \(jest, vitest\)/);
  const timeout = run(['--cmd', "node -e 'setInterval(() => {}, 1000)'", '--timeout', '1', '--runs', '1']);
  assert.equal(timeout.status, 2);
  assert.match(timeout.stdout, /Timed out after 1s/);
});

test('composite Action writes a step summary even when failing on flakiness', t => {
  const cwd = workspace(t);
  const yaml = readFileSync(join(root, 'action.yml'), 'utf8');
  const script = yaml.split('      run: |\n')[1].replace(/^ {8}/gm, '');
  const summary = join(cwd, 'step summary.md');
  const result = spawnSync('bash', ['-eo', 'pipefail', '-c', script], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GITHUB_ACTION_PATH: root,
      GITHUB_STEP_SUMMARY: summary,
      FLAKY_FIXTURE_STATE: join(cwd, 'state'),
      FLAKY_INPUT_RUNS: '2',
      FLAKY_INPUT_CWD: fixture('python'),
      FLAKY_INPUT_RUNNER: 'pytest',
      FLAKY_INPUT_TIMEOUT: '60',
      FLAKY_INPUT_CMD: '',
      FLAKY_INPUT_JUNIT: '',
      FLAKY_INPUT_FAIL: 'true',
    },
  });
  assert.equal(result.status, 1, result.stderr + result.stdout);
  assert.match(readFileSync(summary, 'utf8'), /1 flaky \/ 3 tests \(2\/2 runs completed; pytest\)[\s\S]*50\.0% \| yes/);
});
