import { test, expect } from '@playwright/test';
import { weekChecksStorage } from '../../src/routes/dashboard/weekChecks';

// The week strip's saved checks live in localStorage, and even reading that property can throw on a phone that
// blocks storage: the guard turns that into "no save", so the strip still asks the server instead of failing.
// Simulated on globalThis, where the helper reads it, the same global the browser code reads
test('weekChecksStorage: a blocked localStorage reads as no storage, an open one is used', () => {
	const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
	try {
		Object.defineProperty(globalThis, 'localStorage', {
			configurable: true,
			get() {
				throw new DOMException('Access is denied', 'SecurityError');
			}
		});
		expect(weekChecksStorage()).toBeNull();

		const open = { getItem: () => null, setItem: () => undefined };
		Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: open });
		expect(weekChecksStorage()).toBe(open);
	} finally {
		if (original) Object.defineProperty(globalThis, 'localStorage', original);
		else delete (globalThis as Record<string, unknown>).localStorage;
	}
});
