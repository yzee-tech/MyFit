import { test, expect } from '@playwright/test';
import { getStorage, clearAllStorage } from '../../src/lib/utils/safeStorage';

// The phone's storage (localStorage) can be blocked, and then even reading the property throws: the guard turns that
// into "no storage", so the callers carry on without it instead of failing. Simulated on globalThis, where the guard
// reads it, the same global the browser code reads. A browser test can't block it for the whole page: the Terms
// dialog and other layout code read it unguarded, so the page never starts. That's why this is tested at the guard.

function withLocalStorage(descriptor: PropertyDescriptor, run: () => void) {
	const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
	try {
		Object.defineProperty(globalThis, 'localStorage', { configurable: true, ...descriptor });
		run();
	} finally {
		if (original) Object.defineProperty(globalThis, 'localStorage', original);
		else delete (globalThis as Record<string, unknown>).localStorage;
	}
}

const blocked: PropertyDescriptor = {
	get() {
		throw new DOMException('Access is denied', 'SecurityError');
	}
};

test('getStorage: a blocked localStorage reads as no storage, an open one is used', () => {
	withLocalStorage(blocked, () => expect(getStorage()).toBeNull());
	const open = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
	withLocalStorage({ value: open }, () => expect(getStorage()).toBe(open));
});

test('clearAllStorage: clears an open storage, and is false (never throws) when blocked or when clear fails', () => {
	let cleared = 0;
	const open = { clear: () => void cleared++ };
	withLocalStorage({ value: open }, () => expect(clearAllStorage()).toBe(true));
	expect(cleared).toBe(1);

	withLocalStorage(blocked, () => expect(clearAllStorage()).toBe(false));

	const failing = {
		clear() {
			throw new DOMException('Access is denied', 'SecurityError');
		}
	};
	withLocalStorage({ value: failing }, () => expect(clearAllStorage()).toBe(false));
});
