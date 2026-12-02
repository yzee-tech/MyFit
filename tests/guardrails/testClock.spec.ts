import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const clockPath = path.resolve(process.cwd(), 'tests/support/testClock.cjs');
const { DEFAULT_TEST_CLOCK_DATE, RealDate, resolveClockOffsetMs } = require(clockPath) as {
	DEFAULT_TEST_CLOCK_DATE: string;
	RealDate: DateConstructor;
	resolveClockOffsetMs: (env?: NodeJS.ProcessEnv, realNow?: number) => number | null;
};

test('resolveClockOffsetMs handles TEST_CLOCK_DATE, TEST_CLOCK_OFFSET_MS, and opt-out', () => {
	const fakeRealNow = RealDate.parse('2027-06-15T00:00:00Z');
	expect(resolveClockOffsetMs({ TEST_CLOCK_DATE: 'off', TEST_CLOCK_OFFSET_MS: '1234' }, fakeRealNow)).toBeNull();
	expect(resolveClockOffsetMs({ TEST_CLOCK_DATE: '', TEST_CLOCK_OFFSET_MS: '1234' }, fakeRealNow)).toBeNull();
	expect(resolveClockOffsetMs({}, fakeRealNow)).toBeNull();

	expect(resolveClockOffsetMs({ TEST_CLOCK_DATE: DEFAULT_TEST_CLOCK_DATE }, fakeRealNow)).toBe(
		RealDate.parse(DEFAULT_TEST_CLOCK_DATE) - fakeRealNow
	);
	// Explicit offset wins over TEST_CLOCK_DATE so child processes share the exact same millisecond offset
	expect(
		resolveClockOffsetMs({ TEST_CLOCK_DATE: DEFAULT_TEST_CLOCK_DATE, TEST_CLOCK_OFFSET_MS: '-9000' }, fakeRealNow)
	).toBe(-9000);
	expect(() => resolveClockOffsetMs({ TEST_CLOCK_DATE: 'not-a-date' }, fakeRealNow)).toThrow(/Invalid TEST_CLOCK_DATE/);
});

test('preloading testClock.cjs shifts now while preserving Date semantics and respecting TEST_CLOCK_DATE=off', () => {
	const probe = `
		const now1 = Date.now();
		const d = new Date();
		const fixed = new Date('2025-05-01T00:00:00Z');
		const asString = Date();
		console.log(JSON.stringify({
			now1,
			iso: d.toISOString(),
			isDateInstance: d instanceof Date,
			toStringTag: Object.prototype.toString.call(d),
			fixedIso: fixed.toISOString(),
			asStringHasYear: asString.includes(String(d.getFullYear()))
		}));
	`;

	const pinnedOut = execFileSync(process.execPath, ['--require', clockPath, '-e', probe], {
		env: { ...process.env, TEST_CLOCK_DATE: '2026-11-28T12:00:00Z', TEST_CLOCK_OFFSET_MS: '' },
		encoding: 'utf8'
	});
	const pinned = JSON.parse(pinnedOut.trim());
	expect(pinned.iso.startsWith('2026-11-28T12:00:')).toBe(true);
	expect(pinned.isDateInstance).toBe(true);
	expect(pinned.toStringTag).toBe('[object Date]');
	expect(pinned.fixedIso).toBe('2025-05-01T00:00:00.000Z');
	expect(pinned.asStringHasYear).toBe(true);

	// Build step sets TEST_CLOCK_DATE=off even while NODE_OPTIONS still carries --require
	const realBefore = RealDate.now();
	const offOut = execFileSync(process.execPath, ['--require', clockPath, '-e', probe], {
		env: { ...process.env, TEST_CLOCK_DATE: 'off', TEST_CLOCK_OFFSET_MS: '-999999999' },
		encoding: 'utf8'
	});
	const off = JSON.parse(offOut.trim());
	expect(Math.abs(off.now1 - realBefore)).toBeLessThan(10000);
});

test('Playwright test workers inherit the pinned clock by default', () => {
	if (process.env.TEST_CLOCK_DATE === 'off' || process.env.TEST_CLOCK_DATE === '') return;
	// Running under the default 2026-11-28T12:00:00Z pin
	expect(new Date().toISOString().startsWith('2026-11-28T12:')).toBe(true);
});
