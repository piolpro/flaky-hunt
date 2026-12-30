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

test('duplicate JUnit identities are matched by occurrence without merging literal suffixes', t => {
  const cwd = workspace(t);
  writeFileSync(join(cwd, 'report.cjs'), `
    const fs = require('node:fs');
    const fails = fs.existsSync('marker');
    if (fails) fs.unlinkSync('marker');
    else fs.writeFileSync('marker', '');
    fs.writeFileSync(process.env.FLAKY_HUNT_JUNIT, \`<testsuite name="suite">
      <testcase name="repeat"/>
      <testcase name="repeat">\${fails ? '<failure/>' : ''}</testcase>
      <testcase name="repeat"><skipped/></testcase>
      <testcase name="repeat #2"/>
    </testsuite>\`);
    process.exitCode = Number(fails);
  `);
  const args = ['--cwd', cwd, '--cmd', 'node report.cjs', '--runs', '2', '--fail-on-flaky'];
  const result = run([...args, '--format', 'json']);
  assert.equal(result.status, 1, result.stderr + result.stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.completedRuns, 2);
  assert.equal(report.duplicateTests, 2);
  assert.equal(report.flakyTests, 1);
  assert.deepEqual(report.tests.map(({ name, passed, failed, skipped }) => [name, passed, failed, skipped]), [
    ['repeat #2 (duplicate)', 1, 1, 0],
    ['repeat', 2, 0, 0],
    ['repeat #2', 2, 0, 0],
    ['repeat #3', 0, 0, 2],
  ]);
  for (const format of ['table', 'markdown']) {
    const rendered = run([...args, '--format', format]);
    assert.equal(rendered.status, 1, rendered.stderr + rendered.stdout);
    assert.match(rendered.stdout, /Disambiguated 2 duplicate test entries by order of appearance/);
  }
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

test('autodetect reads a UTF-8 BOM package manifest', t => {
  const cwd = workspace(t);
  writeFileSync(join(cwd, 'package.json'), '\uFEFF' + JSON.stringify({devDependencies: {jest: '1', vitest: '1'}}));
  const r = run(['--cwd', cwd, '--runs', '1']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Multiple runners detected \(jest, vitest\)/);
});
