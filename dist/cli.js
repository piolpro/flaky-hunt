#!/usr/bin/env node
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { aggregate, render } from './report.js';
import { detectRunner, runners, runSuite } from './runners.js';
const help = `Usage: flaky-hunt [options]

  --runs N              Number of attempts (default: 5)
  --runner NAME         jest, vitest, pytest, go, or custom (default: auto-detect)
  --cwd PATH            Project directory (default: current directory)
  --cmd COMMAND         Custom shell command (implies --runner custom)
  --junit PATH          Custom command's report relative to --cwd, or absolute
                        (default: a fresh path in $FLAKY_HUNT_JUNIT per run)
  --format FORMAT       table, json, or markdown (default: table)
  --fail-on-flaky       Exit 1 if any test both passes and fails
  --timeout SECONDS     Per-run timeout (default: 300)
  --help, -h            Show this help

Exit codes: 0 completed, 1 flaky with --fail-on-flaky, 2 usage or incomplete runs.`;
function positiveInteger(value, name, max = Number.MAX_SAFE_INTEGER) {
    const n = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < 1 || n > max) {
        throw new Error(`--${name} must be a positive integer${max < Number.MAX_SAFE_INTEGER ? ` (max ${max})` : ''}`);
    }
    return n;
}
async function main() {
    const { values } = parseArgs({
        options: {
            runs: { type: 'string', default: '5' },
            runner: { type: 'string' },
            cwd: { type: 'string', default: '.' },
            cmd: { type: 'string' },
            junit: { type: 'string' },
            format: { type: 'string', default: 'table' },
            'fail-on-flaky': { type: 'boolean' },
            timeout: { type: 'string', default: '300' },
            help: { type: 'boolean', short: 'h' },
        },
    });
    if (values.help) {
        console.log(help);
        return 0;
    }
    const tries = positiveInteger(values.runs, 'runs');
    const timeout = positiveInteger(values.timeout, 'timeout', 2_147_483);
    const cwd = resolve(values.cwd);
    if (!statSync(cwd, { throwIfNoEntry: false })?.isDirectory())
        throw new Error(`Not a directory: ${cwd}`);
    if (values.format !== 'table' && values.format !== 'json' && values.format !== 'markdown') {
        throw new Error('--format must be table, json, or markdown');
    }
    const format = values.format;
    const selected = values.runner ?? (values.cmd !== undefined ? 'custom' : undefined);
    if (selected !== undefined && !runners.includes(selected)) {
        throw new Error(`--runner must be one of: ${runners.join(', ')}`);
    }
    if (selected === 'custom' && !values.cmd?.trim())
        throw new Error('A custom runner requires --cmd');
    if (selected !== 'custom' && (values.cmd !== undefined || values.junit !== undefined)) {
        throw new Error('--cmd and --junit can only be used with the custom runner');
    }
    if (values.junit === '')
        throw new Error('--junit must not be empty');
    const runner = selected ?? detectRunner(cwd);
    const directory = mkdtempSync(join(tmpdir(), 'flaky-hunt-'));
    try {
        const runs = [];
        for (let run = 1; run <= tries; run++) {
            runs.push(await runSuite({ cwd, runner, cmd: values.cmd, junit: values.junit, timeout }, directory, run));
        }
        const report = aggregate(runner, runs);
        console.log(render(report, format));
        if (report.completedRuns !== report.requestedRuns)
            return 2;
        return values['fail-on-flaky'] && report.flakyTests ? 1 : 0;
    }
    finally {
        rmSync(directory, { recursive: true, force: true });
    }
}
main().then(code => { process.exitCode = code; }).catch(error => {
    console.error(`flaky-hunt: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
});
