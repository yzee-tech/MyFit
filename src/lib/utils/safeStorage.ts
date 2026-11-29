/**
 * The phone's storage (localStorage), guarded. A phone can block it, and then even reading the `localStorage` property
 * throws, before any getItem/setItem guard can run. So code that keeps things on the phone gets the storage here, as null
 * when it's blocked, and carries on without it (nothing kept, nothing read) instead of failing.
 */

/** What the outbox and the week strip's saved checks need from a storage */
export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** The phone's storage, or null when even reading the localStorage property throws (storage blocked) */
export function getStorage(): StorageLike | null {
	try {
		return localStorage;
	} catch {
		return null;
	}
}

/** Clears everything stored on this phone (sign-out); false, never a throw, when it's blocked or won't clear */
export function clearAllStorage(): boolean {
	try {
		localStorage.clear();
		return true;
	} catch {
		return false;
	}
}
