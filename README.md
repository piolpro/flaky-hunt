# Flaky Hunt

Flaky Hunt reruns a test suite and shows which tests both passed and failed. It reports per-test pass rates for Jest and Vitest (JavaScript/TypeScript), pytest (Python), Go, or any command that writes JUnit XML.

## Run the CLI

Use Node.js 20 or newer and install your project's usual test dependencies. There is no npm publish or global install required.

```sh
npx --yes github:piolpro/flaky-hunt#v0.1.0 --runs 5
```

Run from the project directory or pass `--cwd`. Flaky Hunt detects common Jest/Vitest configurations and dependencies, pytest configuration, and Go module/workspace files; if multiple runners match or the project has no recognized configuration, select one with `--runner`.

```sh
npx --yes github:piolpro/flaky-hunt#v0.1.0 --cwd packages/web --runner vitest --runs 10 --fail-on-flaky
npx --yes github:piolpro/flaky-hunt#v0.1.0 --runner pytest --runs 5 --format json > results.json
npx --yes github:piolpro/flaky-hunt#v0.1.0 --runner go --runs 5 --format markdown
```

For a different test runner, test filters, or a repository-specific test script, pass a shell command that produces JUnit XML. Quote the command so the shell inside Flaky Hunt expands the fresh per-attempt report path:

```sh
npx --yes github:piolpro/flaky-hunt#v0.1.0 --runs 5 \
  --cmd 'python3 -m pytest -m integration --junitxml "$FLAKY_HUNT_JUNIT"'
```

If the command already writes to a fixed path, pass `--junit path/to/results.xml`. The path is relative to `--cwd` unless absolute. Flaky Hunt will read it only if the command creates or updates it for that attempt; it does not delete the file.

| Option | Default | Meaning |
| --- | --- | --- |
| `--runs N` | `5` | Positive number of sequential suite attempts |
| `--runner NAME` | auto | `jest`, `vitest`, `pytest`, `go`, or `custom` |
| `--cwd PATH` | `.` | Project directory |
| `--cmd COMMAND` | none | Shell command; implies `--runner custom` |
| `--junit PATH` | temporary file | Custom report path, also available as `FLAKY_HUNT_JUNIT` |
| `--format FORMAT` | `table` | `table`, `json`, or `markdown` |
| `--timeout SECONDS` | `300` | Per-attempt timeout |
| `--fail-on-flaky` | off | Exit 1 if all runs completed and a test is flaky |

Exit **0** means all attempts produced usable reports; it does not imply all tests passed. Exit **1** means an observed flake with `--fail-on-flaky`. Exit **2** means invalid usage or at least one incomplete attempt. If some attempts completed, their results are still reported.

## GitHub Action

Install the project's toolchain and dependencies before invoking the Action. It writes a Markdown report to the job summary, including when `fail-on-flaky` fails the step.

```yaml
name: Hunt flaky tests
on: [workflow_dispatch]
permissions:
  contents: read
jobs:
  flaky-hunt:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - uses: piolpro/flaky-hunt@v0.1.0
        with:
          runner: vitest
          runs: '5'
          fail-on-flaky: 'true'
```

The Action accepts `runs`, `runner`, `cwd`, `cmd`, `junit`, `timeout`, and `fail-on-flaky` with the same defaults as the CLI. To use pytest or Go, set up that toolchain, install any test dependencies, and change the runner.

## Interpreting the report

- **Flaky** means at least one observed pass and one observed failure for the same suite and test name. An always-failing test is not flaky.
- **Pass rate** is passes divided by passes plus failures (a fraction from 0–1 in JSON). Skips and tests missing from an otherwise usable attempt do not enter the denominator. A test with no pass/fail observations shows a dash or JSON `null`.
- Reports come from Jest's native JSON, Vitest and pytest's JUnit XML, and Go's `go test -json -count=1 ./...`. Jest runs in CI mode with `--runInBand`; pytest uses `python3` by default (or `python` on Windows), overridable with `PYTHON`. Run at a module root for Go. Built-in adapters invoke the test runner directly, not package scripts, type checks, lint, or repo-specific setup.
- Runner crashes, timeouts, and missing or empty reports can make an attempt incomplete. Run the failing runner directly for raw diagnostics. Custom commands should only emit JUnit for complete attempts; a nonzero exit with recorded test failures is accepted as a test failure.
- Tests with the same suite and name are matched by order of appearance in each attempt. Later occurrences get suffixes such as ` #2` and ` #3` (with ` (duplicate)` added if needed to avoid a literal name). Output flags this disambiguation; JSON counts the suffixed rows in `duplicateTests`. If duplicates are reordered or a preceding occurrence is missing in some attempts, rates can be attributed to the wrong test. Use unique names where possible.
- A zero-flake run is not proof of determinism. Built-in retries and shared state can hide or introduce flakes; run in a clean environment with project retries disabled for a clearer signal. Go reports both parents and subtests, so a flaky subtest can also mark its parent as flaky. Large reports may exceed GitHub's job summary size limit; use CLI JSON for those suites.
- Test commands and project configurations execute code. Only run Flaky Hunt on projects and commands you trust; it does not sandbox them.

See [real-world results](docs/real-world-results.md) for five-attempt runs against public projects.

## Develop locally

Install Node.js 20+, Python with pytest, Go, and Bash. Activate your Python environment (or point `PYTHON` at its interpreter) before running the tests.

```sh
npm ci
python3 -m pip install pytest
npm test
```

The tests cover parser and aggregation behavior, real runner fixtures with an intentionally alternating test, and the Action's summary step run locally. If TypeScript sources change, use `npm run build` and commit the updated `dist/` files; GitHub installs use those files directly.
