# Real-world runs

Flaky Hunt v0.1.0 was tested locally on Ubuntu with Node.js 24.22.2, Python 3.12.16/pytest 9.2.0, and Go 1.23.4. Each command targeted the project root. The ufo and uuid runs selected their runners explicitly; defu and itsdangerous used auto-detection. Durations are the sum of the five attempt durations reported in JSON, excluding dependency installation.

| Project and commit | Test runner command | Completed | Tests observed | Flaky | Total |
| --- | --- | ---: | ---: | ---: | ---: |
| [unjs/defu @ `82632b6`](https://github.com/unjs/defu/tree/82632b66f5914e9946edce300e10633a3d5c0cb7) | `vitest run --reporter=junit --outputFile <temporary report>` | 5/5 | 23 | 0 | 2.006 s |
| [unjs/ufo @ `f06c800`](https://github.com/unjs/ufo/tree/f06c800d0c59f2a4a1b9ba65eb6cb61a84419be6) | `vitest run --reporter=junit --outputFile <temporary report>` | 5/5 | 489 | 0 | 3.206 s |
| [pallets/itsdangerous @ `672971d`](https://github.com/pallets/itsdangerous/tree/672971d66a2ef9f85151e53283113f33d642dabd) | `python -m pytest --junitxml <temporary report>` | 5/5 | 297 | 0 | 4.019 s |
| [google/uuid @ `2d3c2a9`](https://github.com/google/uuid/tree/2d3c2a9cc518326daf99a383f07c4d3c44317e4d) | `go test -json -count=1 ./...` | 5/5 | 213 | 0 | 12.075 s |

All observed pass/fail results were passes. One Go test was skipped in all five attempts and had no pass rate. The ufo report includes six duplicate entries matched by order of appearance; all 489 tests passed in each attempt. These runs show that the adapters handled real suites; five attempts do not establish that a suite is flake-free. The repo's alternating fixtures demonstrate positive detection at a 50% pass rate.

## Reproduce

Check out the linked commit, then run the setup and hunt command from the project root:

| Project | Setup and Flaky Hunt command |
| --- | --- |
| defu | `pnpm install --frozen-lockfile`, then `npx --yes github:piolpro/flaky-hunt#v0.1.0 --runs 5 --format json` |
| ufo | `pnpm install --frozen-lockfile`, then `npx --yes github:piolpro/flaky-hunt#v0.1.0 --runner vitest --runs 5 --format json` |
| itsdangerous | In a virtual environment, run `python -m pip install -e . pytest==9.2.0 freezegun==1.5.5`, then `PYTHON=python npx --yes github:piolpro/flaky-hunt#v0.1.0 --runs 5 --format json` |
| uuid | With Go installed, run `npx --yes github:piolpro/flaky-hunt#v0.1.0 --runner go --runs 5 --format json` |
