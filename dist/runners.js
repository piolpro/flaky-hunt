import { spawn } from 'node:child_process';
import { closeSync, existsSync, openSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { parseGo, parseJest, parseJUnit } from './parsers.js';
import { testKey } from './report.js';
export const runners = ['jest', 'vitest', 'pytest', 'go', 'custom'];
export function detectRunner(cwd) {
    const files = readdirSync(cwd);
    const manifestPath = join(cwd, 'package.json');
    const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : {};
    const dependencies = { ...manifest.dependencies, ...manifest.devDependencies };
    const matches = [];
    for (const runner of ['jest', 'vitest']) {
        if (dependencies[runner] || manifest[runner] || files.some(file => file.startsWith(`${runner}.config.`))) {
            matches.push(runner);
        }
    }
    if (files.includes('go.mod') || files.includes('go.work'))
        matches.push('go');
    function hasSection(file, section) {
        return files.includes(file) && readFileSync(join(cwd, file), 'utf8').split(/\r?\n/)
            .some(line => line.trim().startsWith(section));
    }
    if (files.includes('pytest.ini') || files.includes('pytest.toml') || files.includes('.pytest.ini')
        || files.includes('.pytest.toml') || files.includes('conftest.py')
        || hasSection('pyproject.toml', '[tool.pytest.') || hasSection('pyproject.toml', '[tool.pytest]')
        || hasSection('setup.cfg', '[tool:pytest]') || hasSection('tox.ini', '[pytest]')) {
        matches.push('pytest');
    }
    if (!matches.length && files.includes('pyproject.toml'))
        matches.push('pytest');
    if (matches.length !== 1) {
        throw new Error(matches.length
            ? `Multiple runners detected (${matches.join(', ')}); select one with --runner`
            : 'Could not detect a runner; select one with --runner or use --cmd');
    }
    return matches[0];
}
function nodeRunner(cwd, name, args) {
    const require = createRequire(join(cwd, 'package.json'));
    let manifestPath;
    try {
        manifestPath = require.resolve(`${name}/package.json`);
    }
    catch {
        throw new Error(`Cannot find ${name} from ${cwd}; install the project's test dependencies first`);
    }
    const { bin } = JSON.parse(readFileSync(manifestPath, 'utf8'));
    return { file: process.execPath, args: [resolve(dirname(manifestPath), typeof bin === 'string' ? bin : bin[name]), ...args] };
}
function getCommand(options, report) {
    switch (options.runner) {
        case 'jest': return nodeRunner(options.cwd, 'jest', ['--ci', '--runInBand', '--json', '--outputFile', report]);
        case 'vitest': return nodeRunner(options.cwd, 'vitest', ['run', '--reporter=junit', '--outputFile', report]);
        case 'pytest': return {
            file: process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
            args: ['-m', 'pytest', '--junitxml', report],
        };
        case 'go': return { file: 'go', args: ['test', '-json', '-count=1', './...'] };
        case 'custom': return { file: options.cmd, args: [], shell: true };
    }
}
async function execute(command, options, report, stdout) {
    const fd = openSync(stdout, 'w');
    const detached = process.platform !== 'win32';
    const child = (() => {
        try {
            return spawn(command.file, command.args, {
                cwd: options.cwd,
                env: { ...process.env, FLAKY_HUNT_JUNIT: report },
                shell: command.shell,
                detached,
                stdio: ['ignore', fd, 'ignore'],
            });
        }
        finally {
            closeSync(fd);
        }
    })();
    return new Promise((resolve, reject) => {
        let timedOut = false;
        const timer = setTimeout(() => {
            timedOut = true;
            if (detached && child.pid) {
                try {
                    process.kill(-child.pid, 'SIGKILL');
                }
                catch (error) {
                    if (error.code !== 'ESRCH')
                        child.kill('SIGKILL');
                }
            }
            else {
                child.kill('SIGKILL');
            }
        }, options.timeout * 1000);
        child.once('error', error => {
            clearTimeout(timer);
            reject(error);
        });
        child.once('close', (code, signal) => {
            clearTimeout(timer);
            if (timedOut)
                reject(new Error(`Timed out after ${options.timeout}s`));
            else
                resolve({ code, signal });
        });
    });
}
function reportStamp(path) {
    const stat = statSync(path, { bigint: true, throwIfNoEntry: false });
    return stat ? [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':') : undefined;
}
export async function runSuite(options, directory, run) {
    const start = Date.now();
    const stdout = join(directory, `${run}.stdout`);
    const report = options.junit ? resolve(options.cwd, options.junit)
        : join(directory, `${run}.${options.runner === 'jest' || options.runner === 'go' ? 'json' : 'xml'}`);
    try {
        const before = options.junit ? reportStamp(report) : undefined;
        const { code, signal } = await execute(getCommand(options, report), options, report, stdout);
        if (signal)
            throw new Error(`Runner terminated by ${signal}`);
        if (options.runner !== 'custom' && code !== 0 && code !== 1) {
            throw new Error(`Runner exited with code ${code}; check the suite directly`);
        }
        const stamp = reportStamp(options.runner === 'go' ? stdout : report);
        if (!stamp || stamp === before) {
            throw new Error(`Runner exited with code ${code} without writing a fresh report; check the suite directly`);
        }
        const data = readFileSync(options.runner === 'go' ? stdout : report, 'utf8');
        const parsed = options.runner === 'go' ? parseGo(data) : options.runner === 'jest' ? parseJest(data) : parseJUnit(data);
        if (parsed.problems?.length)
            throw new Error(parsed.problems.join('; '));
        if (!parsed.tests.length)
            throw new Error('Report contains no tests');
        if (code !== 0 && !parsed.tests.some(test => test.outcome === 'failed')) {
            throw new Error(`Runner exited with code ${code} without a failing test; check the suite directly`);
        }
        const seen = new Set();
        for (const test of parsed.tests) {
            if (options.runner === 'jest' && isAbsolute(test.suite))
                test.suite = relative(options.cwd, test.suite);
            const key = testKey(test.suite, test.name);
            if (seen.has(key))
                throw new Error(`Duplicate test identity: ${test.suite} › ${test.name}`);
            seen.add(key);
        }
        return { run, durationMs: Date.now() - start, tests: parsed.tests };
    }
    catch (error) {
        return { run, durationMs: Date.now() - start, error: error instanceof Error ? error.message : String(error) };
    }
}
