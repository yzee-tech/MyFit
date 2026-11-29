import { test, expect } from '@playwright/test';
import { readFileSync } from 'fs';
import path from 'path';

/**
 * Even reading the localStorage property throws on a phone that blocks storage, so these files get the phone's
 * storage only through src/lib/utils/safeStorage.ts (null when blocked), never by naming localStorage themselves
 */
const GUARDED = [
	'src/lib/workoutOutbox.svelte.ts',
	'src/lib/components/workouts/OutboxBar.svelte',
	'src/routes/(components)/layout/UserDropdown.svelte',
	'src/routes/dashboard/(components)/WeekStrip.svelte',
	'src/routes/dashboard/weekChecks.ts'
];

for (const file of GUARDED) {
	test(`${file} doesn't name localStorage itself`, () => {
		const source = readFileSync(path.join(process.cwd(), file), 'utf8');
		// Comments may talk about it
		const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
		expect(code).not.toMatch(/\blocalStorage\b/);
	});
}

test('the week strip has no storage guard of its own any more', () => {
	const source = readFileSync(path.join(process.cwd(), 'src/routes/dashboard/weekChecks.ts'), 'utf8');
	expect(source).not.toMatch(/weekChecksStorage/);
});
