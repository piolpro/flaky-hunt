import type { TestResult } from './parsers.js';

export type RunResult = { run: number; durationMs: number; tests?: TestResult[]; error?: string };

export function aggregate(runner: string, runs: RunResult[]) {
  const counts = new Map<string, { suite: string; name: string; passed: number; failed: number; skipped: number }>();
  const completedRuns = runs.filter(run => run.tests !== undefined).length;
  for (const { tests } of runs) {
    for (const { suite, name, outcome } of tests ?? []) {
      const key = testKey(suite, name);
      let count = counts.get(key);
      if (!count) {
        count = { suite, name, passed: 0, failed: 0, skipped: 0 };
        counts.set(key, count);
      }
      count[outcome]++;
    }
  }
  const tests = [...counts.values()].map(test => {
    const { passed, failed, skipped } = test;
    return {
      ...test,
      missing: completedRuns - passed - failed - skipped,
      passRate: passed + failed ? passed / (passed + failed) : null,
      flaky: passed > 0 && failed > 0,
    };
  }).sort((a, b) => Number(b.flaky) - Number(a.flaky)
    || a.suite.localeCompare(b.suite) || a.name.localeCompare(b.name));
  return {
    runner,
    requestedRuns: runs.length,
    completedRuns,
    flakyTests: tests.filter(test => test.flaky).length,
    runs: runs.map(({ run, durationMs, tests, error }) => ({ run, durationMs, observedTests: tests?.length, error })),
    tests,
  };
}

export function testKey(suite: string, name: string) {
  return JSON.stringify([suite, name]);
}

export type Report = ReturnType<typeof aggregate>;
export type Format = 'table' | 'json' | 'markdown';
const columns = ['Suite', 'Test', 'Passed', 'Failed', 'Skipped', 'Missing', 'Pass rate', 'Flaky'];

const plain = (value: string) => value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
const markdown = (value: string) => plain(value).replace(/[&<>|\\`*_~\[\]]/g, char => `&#${char.charCodeAt(0)};`);

export function render(report: Report, format: Format): string {
  if (format === 'json') return JSON.stringify(report, null, 2);
  const encode = format === 'markdown' ? markdown : plain;
  const rows = [columns, ...report.tests.map(test => [
    encode(test.suite), encode(test.name), String(test.passed), String(test.failed), String(test.skipped),
    String(test.missing), test.passRate === null ? '—' : `${(test.passRate * 100).toFixed(1)}%`,
    test.flaky ? 'yes' : 'no',
  ])];
  const summary = `flaky-hunt: ${report.flakyTests} flaky / ${report.tests.length} tests (${report.completedRuns}/${report.requestedRuns} runs completed; ${report.runner})`;
  const warnings = report.runs.flatMap(run => run.error ? [`Run ${run.run}: ${encode(run.error)}`] : []);
  if (format === 'markdown') {
    rows.splice(1, 0, columns.map(() => '---'));
    return [`## ${summary}`, ...warnings.map(warning => `\n- ${warning}`), '',
      ...rows.map(row => `| ${row.join(' | ')} |`)].join('\n');
  }
  const widths = columns.map((_, col) => rows.reduce((max, row) => Math.max(max, row[col].length), 0));
  rows.splice(1, 0, widths.map(width => '-'.repeat(width)));
  return [summary, ...warnings, '',
    ...rows.map(row => row.map((value, i) => value.padEnd(widths[i])).join('  ').trimEnd())].join('\n');
}
