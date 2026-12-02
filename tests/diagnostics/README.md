# Safe first-failure evidence

CI writes `playwright-diagnostics/`. The upload runs even when the test command fails, but only after
`safe-artifacts.cjs` validates every file. It never uploads `test-results/` or `playwright-report/`.

The suite runs as parallel CI shards, each on its own runner: every shard writes and uploads its own
`playwright-diagnostics/` as `playwright-safe-evidence-<shard>`, and lists its retried tests in its own job summary.
`shards.txt` says which test files each shard runs, and `shards.sh check` verifies, before the run, that the shards
together run every test exactly once (it fails on a test in no shard or in two). Playwright's own `--shard` splits by
test count, which gave one shard all the fast logic tests and the other all the slow browser tests, so the browser
files are split by file name instead. The shards must stay balanced (within about 10% of each other, or sharding saves
nothing): after adding tests or slow tests, compare both shards' durations in the run's job summary and move the letter in
`shards.txt` (or a file) before they drift apart.

- Each attempt has a JSON record: test source/line, retry index, outcome, duration, up to 500 step timings,
  fixed action categories/operations, and up to 200 fixed UI-state changes. Records are written for every
  attempt, pass or fail, and are kept 7 days. Step entries name the operation (click, expect) and its
  category, never the element or selector.
- Unexpected failures also have an action-only `.zip` timeline. Open it with `pnpm exec playwright show-trace`.
  This is a Trace Viewer projection built from the validated JSON, not a full raw trace. The blank page preview
  is intentional: it contains no screenshots, snapshots, network events, source files, arguments, URLs or raw errors.
- The page fixture passively watches only the cardio and exercises specs; other specs produce just the
  attempt record above, with no UI-state capture. It watches Run/Bike checkbox states, Add count,
  Run/Bike menu visibility, and Pick/New button visibility, picker expansion and search visibility. State times are relative to the test start. A checkbox
  not currently in the filtered DOM has `*CheckboxVisible: false`; its `*Checked: false` is not proof it was unticked.
- The state buffer belongs to the current document. Navigation resets it. A closed/crashed page may produce no
  states; that is missing evidence, not proof a button or selection was absent. Timings still come from the runner.
- Timings are bounded and omit raw action titles. UI observation adds no polling, clicks, waits, routes or app changes.
  Normal test timeout, retry and fail-on-flaky settings are unchanged. Native raw artifacts stay local and are not uploaded.
- The strict validator rejects extra fields, wrong types, unexpected paths and any zip entry other than the exact
  generated timeline. It verifies decompressed trace bytes against a fresh projection of the validated JSON.

Run `node --test tests/diagnostics/capture.test.cjs` to exercise an actual locator timeout followed by a passing
retry. It verifies the first failure's state/timeline survive, the runner still exits 1 for flaky results, sentinel
secrets never reach the safe record, and unexpected artifact content is rejected. It uses local Chromium and Python 3
(the standard library only). This test does not need the app or database.

The two `tests/helpers/quickAdd.spec.ts` cases check the helper contract with synthetic UI. They do not reproduce
or diagnose the historical CI flake. The actual cardio test and full CI remain separate integration checks.

## Pinned test clock

`playwright.config.ts` pins "today" for the preview server, `global-setup`, test workers and browser via
`tests/support/testClock.cjs` (default `2026-11-28T12:00:00Z`, ticking forward normally) so fixed-date tests
never expire as the real calendar advances. `pnpm build` runs with `TEST_CLOCK_DATE=off` so build outputs are
unshifted. To run against the real wall clock locally, set `TEST_CLOCK_DATE=off`.
