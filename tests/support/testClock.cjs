/**
 * Pins "today" for the Playwright test suite so fixed-date tests never expire as the real calendar
 * moves forward. The clock still ticks forward normally (by a fixed millisecond offset from real time),
 * so timeouts, elapsed durations and Date.now() deltas behave as in production.
 *
 * Set TEST_CLOCK_DATE=off (or "") to run against the real wall clock.
 */
const DEFAULT_TEST_CLOCK_DATE = '2026-11-28T12:00:00Z';

const RealDate = globalThis.Date;
let installedOffsetMs = null;

/**
 * Returns the millisecond offset to add to real time, or null when the test clock is disabled.
 * Prefers TEST_CLOCK_OFFSET_MS (computed once in playwright.config.ts and inherited by preview,
 * global-setup, workers and the browser) so every process shares the exact same clock.
 */
function resolveClockOffsetMs(env = process.env, realNow = RealDate.now()) {
	const dateSetting = env.TEST_CLOCK_DATE;
	if (dateSetting === 'off' || dateSetting === '') return null;

	const rawOffset = env.TEST_CLOCK_OFFSET_MS;
	if (rawOffset !== undefined && rawOffset !== '') {
		const parsed = Number(rawOffset);
		if (!Number.isFinite(parsed)) {
			throw new Error(`Invalid TEST_CLOCK_OFFSET_MS: ${rawOffset}`);
		}
		return parsed;
	}

	if (dateSetting === undefined) return null;

	const targetMs = RealDate.parse(dateSetting);
	if (!Number.isFinite(targetMs)) {
		throw new Error(`Invalid TEST_CLOCK_DATE: ${dateSetting}`);
	}
	return targetMs - realNow;
}

/** Replaces globalThis.Date with a Proxy that shifts "now" by offsetMs while returning genuine Date instances. */
function installTestClock(offsetMs) {
	if (offsetMs === null || offsetMs === undefined) return;
	if (installedOffsetMs === offsetMs) return;

	const ShiftedDate = new Proxy(RealDate, {
		construct(target, args, newTarget) {
			const effectiveNewTarget = newTarget === ShiftedDate ? target : newTarget;
			if (args.length === 0) {
				return Reflect.construct(target, [target.now() + offsetMs], effectiveNewTarget);
			}
			return Reflect.construct(target, args, effectiveNewTarget);
		},
		apply(target) {
			return new target(target.now() + offsetMs).toString();
		},
		get(target, prop, receiver) {
			if (prop === 'now') return () => target.now() + offsetMs;
			return Reflect.get(target, prop, receiver);
		}
	});

	globalThis.Date = ShiftedDate;
	installedOffsetMs = offsetMs;
}

/**
 * Called once from playwright.config.ts: fixes TEST_CLOCK_OFFSET_MS for the whole run, wires NODE_OPTIONS
 * so preview and worker processes preload this file, and installs the shift in the current process.
 */
function initTestClockEnv(env = process.env) {
	if (env.TEST_CLOCK_DATE === 'off' || env.TEST_CLOCK_DATE === '') return null;

	if (env.TEST_CLOCK_DATE === undefined) {
		env.TEST_CLOCK_DATE = DEFAULT_TEST_CLOCK_DATE;
	}

	const offsetMs = resolveClockOffsetMs(env);
	if (offsetMs === null) return null;

	env.TEST_CLOCK_OFFSET_MS = String(offsetMs);
	const requireFlag = `--require ${__filename}`;
	const existingOptions = env.NODE_OPTIONS || '';
	if (!existingOptions.includes(__filename)) {
		env.NODE_OPTIONS = existingOptions ? `${existingOptions} ${requireFlag}` : requireFlag;
	}

	installTestClock(offsetMs);
	return offsetMs;
}

// Auto-install when preloaded via NODE_OPTIONS="--require .../testClock.cjs"
const autoOffsetMs = resolveClockOffsetMs(process.env);
if (autoOffsetMs !== null) {
	installTestClock(autoOffsetMs);
}

module.exports = {
	DEFAULT_TEST_CLOCK_DATE,
	RealDate,
	resolveClockOffsetMs,
	installTestClock,
	initTestClockEnv
};
