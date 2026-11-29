import assert from 'node:assert/strict';
import test from 'node:test';
import { parseGo, parseJest, parseJUnit } from '../dist/parsers.js';
import { aggregate, render } from '../dist/report.js';

test('JUnit retains entities, suite identity, failures, errors, and skips', () => {
  const { tests } = parseJUnit(`<?xml version="1.0"?>
    <testsuites><testsuite name="parent"><testsuite name="child">
      <testcase classname="pkg.file" name="a &amp; b"><system-out>failure</system-out></testcase>
      <testcase name="failed"><failure message="oops"/></testcase>
      <testcase name="error"><error/></testcase>
      <testcase name="skip"><skipped/></testcase>
    </testsuite></testsuite></testsuites>`);
  assert.deepEqual(tests, [
    { suite: 'pkg.file', name: 'a & b', outcome: 'passed' },
    { suite: 'parent › child', name: 'failed', outcome: 'failed' },
    { suite: 'parent › child', name: 'error', outcome: 'failed' },
    { suite: 'parent › child', name: 'skip', outcome: 'skipped' },
  ]);
  assert.throws(() => parseJUnit('<testsuite><testcase name="x">'));
  assert.throws(() => parseJUnit('<!DOCTYPE testsuite [<!ENTITY x "x">]><testsuite/>'), /DOCTYPE/);
  assert.throws(() => parseJUnit('<other/>'), /JUnit/);
});

test('Jest includes full names and flags a suite failure without assertions', () => {
  assert.deepEqual(parseJest(JSON.stringify({ testResults: [
    { name: '/workspace/one', status: 'passed', assertionResults: [{ fullName: 'describe passes', status: 'passed' }, { fullName: 'does later', status: 'todo' }] },
    { name: '/workspace/two', status: 'failed', assertionResults: [] },
  ] })), {
    tests: [
      { suite: '/workspace/one', name: 'describe passes', outcome: 'passed' },
      { suite: '/workspace/one', name: 'does later', outcome: 'skipped' },
    ],
    problems: ['Jest suite failed without a failed test: /workspace/two'],
  });
});

test('Go keeps subtests and distinguishes failed tests from package errors', () => {
  const event = (Action, Package, Test) => ({ Action, Package, Test });
  const data = [
    event('output', 'pkg1'),
    event('fail', 'pkg1', 'TestParent/child'),
    event('fail', 'pkg1', 'TestParent'),
    event('fail', 'pkg1'),
    event('skip', 'pkg1', 'TestSkipped'),
    event('fail', 'pkg2'),
    { Action: 'build-fail', ImportPath: 'pkg3' },
  ].map(value => JSON.stringify(value)).join('\n');
  assert.deepEqual(parseGo(data), {
    tests: [
      { suite: 'pkg1', name: 'TestParent/child', outcome: 'failed' },
      { suite: 'pkg1', name: 'TestParent', outcome: 'failed' },
      { suite: 'pkg1', name: 'TestSkipped', outcome: 'skipped' },
    ],
    problems: ['Go package failed without a failed test: pkg2', 'Go package failed without a failed test: pkg3'],
  });
});

test('aggregation separates skipped, missing, and incomplete runs and escapes Markdown', () => {
  const t = (name, outcome) => ({ suite: 'suite', name, outcome });
  const report = aggregate('custom', [
    { run: 1, durationMs: 1, tests: [t('<x|y>', 'passed'), t('never runs', 'skipped')] },
    { run: 2, durationMs: 1, tests: [t('<x|y>', 'failed')] },
    { run: 3, durationMs: 1, tests: [t('<x|y>', 'skipped')] },
    { run: 4, durationMs: 1, error: 'no report' },
  ]);
  assert.equal(report.flakyTests, 1);
  assert.equal(report.completedRuns, 3);
  assert.deepEqual(report.tests[0], {
    suite: 'suite', name: '<x|y>', passed: 1, failed: 1, skipped: 1, missing: 0, passRate: 0.5, flaky: true,
  });
  assert.equal(report.tests[1].passRate, null);
  assert.equal(report.tests[1].missing, 2);
  assert.match(render(report, 'markdown'), /&#60;x&#124;y&#62;/);
  assert.match(render(report, 'table'), /50\.0%/);
  assert.match(render(report, 'table'), /Run 4: no report/);
});
