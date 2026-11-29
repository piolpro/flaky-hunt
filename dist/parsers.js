import { SaxesParser } from 'saxes';
export function parseJUnit(xml) {
    const tests = [];
    const suites = [];
    const parser = new SaxesParser();
    let root = '';
    let depth = 0;
    let current;
    let caseDepth = 0;
    parser.on('doctype', () => { throw new Error('JUnit DOCTYPE is not supported'); });
    parser.on('opentag', ({ name, attributes }) => {
        depth++;
        if (!root)
            root = name;
        if (current) {
            if (depth === caseDepth + 1) {
                if (name === 'failure' || name === 'error')
                    current.outcome = 'failed';
                else if (name === 'skipped' && current.outcome !== 'failed')
                    current.outcome = 'skipped';
            }
        }
        else if (name === 'testsuite') {
            suites.push(attributes.name ?? '');
        }
        else if (name === 'testcase' && suites.length) {
            if (!attributes.name)
                throw new Error('JUnit testcase is missing its name');
            current = {
                suite: attributes.classname || suites.filter(Boolean).join(' › '),
                name: attributes.name,
                outcome: 'passed',
            };
            caseDepth = depth;
        }
    });
    parser.on('closetag', ({ name }) => {
        if (current && depth === caseDepth) {
            tests.push(current);
            current = undefined;
        }
        else if (!current && name === 'testsuite') {
            suites.pop();
        }
        depth--;
    });
    parser.write(xml).close();
    if (root !== 'testsuite' && root !== 'testsuites')
        throw new Error('Expected a JUnit testsuite or testsuites root');
    return { tests };
}
export function parseJest(json) {
    const { testResults } = JSON.parse(json);
    if (!Array.isArray(testResults))
        throw new Error('Jest report is missing testResults');
    const tests = [];
    const problems = [];
    for (const file of testResults) {
        if (!Array.isArray(file.assertionResults) || typeof file.name !== 'string') {
            throw new Error('Malformed Jest suite result');
        }
        if (file.status === 'failed' && !file.assertionResults.some((test) => test.status === 'failed')) {
            problems.push(`Jest suite failed without a failed test: ${file.name}`);
        }
        for (const test of file.assertionResults) {
            if (typeof test.fullName !== 'string' || !['passed', 'failed', 'pending', 'todo', 'disabled', 'skipped'].includes(test.status)) {
                throw new Error('Malformed Jest assertion result');
            }
            const outcome = test.status === 'passed' || test.status === 'failed' ? test.status : 'skipped';
            tests.push({ suite: file.name, name: test.fullName, outcome });
        }
    }
    return { tests, problems };
}
export function parseGo(jsonLines) {
    const tests = [];
    const packagesWithFailures = new Set();
    const failedPackages = new Set();
    for (const line of jsonLines.split(/\r?\n/)) {
        if (!line.trim())
            continue;
        const event = JSON.parse(line);
        if (event.Action === 'build-fail')
            failedPackages.add(event.ImportPath);
        const outcome = event.Action === 'pass' ? 'passed' : event.Action === 'fail' ? 'failed' : event.Action === 'skip' ? 'skipped' : undefined;
        if (!outcome)
            continue;
        if (typeof event.Package !== 'string')
            throw new Error('Go result is missing its package');
        if (typeof event.Test === 'string') {
            tests.push({ suite: event.Package, name: event.Test, outcome });
            if (outcome === 'failed')
                packagesWithFailures.add(event.Package);
        }
        else if (outcome === 'failed') {
            failedPackages.add(event.Package);
        }
    }
    return {
        tests,
        problems: [...failedPackages]
            .filter(pkg => !packagesWithFailures.has(pkg))
            .map(pkg => `Go package failed without a failed test: ${pkg}`),
    };
}
