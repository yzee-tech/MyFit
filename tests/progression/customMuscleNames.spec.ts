import { test, expect } from '@playwright/test';
import { customMuscleNames } from '../../src/lib/utils/muscleShares';

/**
 * The custom muscle group names a person already uses, to suggest when they make a new exercise: kept as
 * entered (muscleShares counts sets under the exact string, so "TVA" and "Tva" are two groups), most used
 * first, then alphabetical
 */

const custom = (name: string | null | undefined, extra: Record<string, unknown> = {}) => ({
	targetMuscleGroup: 'Custom',
	customMuscleGroup: name,
	...extra
});

test('nothing without exercises, or when none has a custom group', () => {
	expect(customMuscleNames([])).toEqual([]);
	expect(
		customMuscleNames([
			{ targetMuscleGroup: 'Chest', customMuscleGroup: null },
			{ targetMuscleGroup: 'Chest' },
			custom(null),
			custom(undefined)
		])
	).toEqual([]);
});

test('trims, and ignores blank and whitespace-only names', () => {
	expect(customMuscleNames([custom('  TVA '), custom('TVA'), custom(''), custom('   '), custom('\t\n')])).toEqual([
		'TVA'
	]);
});

test('keeps every exact spelling: TVA and Tva are two groups', () => {
	expect(customMuscleNames([custom('TVA'), custom('TVA'), custom('Tva')])).toEqual(['TVA', 'Tva']);
});

test('most used first, then alphabetical', () => {
	const names = [custom('Soleus'), custom('TVA'), custom('TVA'), custom('Brachialis'), custom('TVA'), custom('Soleus')];
	expect(customMuscleNames(names)).toEqual(['TVA', 'Soleus', 'Brachialis']);
	// The same used as often: alphabetical, whatever the case
	expect(customMuscleNames([custom('tibialis'), custom('Soleus'), custom('Brachialis')])).toEqual([
		'Brachialis',
		'Soleus',
		'tibialis'
	]);
});

test('the same exercises in any order give the same list, ties between mixed-case spellings included', () => {
	const exercises = [custom('tva'), custom('TVA'), custom('Soleus'), custom('soleus'), custom('Tva'), custom('SOLEUS')];
	const expected = customMuscleNames(exercises);
	// One use each, so every name ties: alphabetical with the case-blind order first, then the exact spelling
	expect(expected).toEqual(['SOLEUS', 'Soleus', 'soleus', 'TVA', 'Tva', 'tva']);
	for (let shift = 1; shift < exercises.length; shift++) {
		expect(customMuscleNames([...exercises.slice(shift), ...exercises.slice(0, shift)])).toEqual(expected);
	}
	expect(customMuscleNames([...exercises].reverse())).toEqual(expected);
});

test('archived exercises are ignored', () => {
	expect(
		customMuscleNames([
			custom('Retired', { archived: true }),
			custom('Retired', { archived: true }),
			custom('TVA'),
			custom('Retired2', { archived: false })
		])
	).toEqual(['Retired2', 'TVA']);
	// A name used by an archived exercise and a live one counts the live one only
	expect(
		customMuscleNames([custom('TVA', { archived: true }), custom('TVA'), custom('Soleus'), custom('Soleus')])
	).toEqual(['Soleus', 'TVA']);
});

test('a custom name on an exercise that is not Custom is not a group (the stats ignore it too)', () => {
	expect(customMuscleNames([{ targetMuscleGroup: 'Chest', customMuscleGroup: 'Leftover' }, custom('TVA')])).toEqual([
		'TVA'
	]);
	// No muscle group given at all: the name counts
	expect(customMuscleNames([{ customMuscleGroup: 'TVA' }])).toEqual(['TVA']);
});

test('a name like "constructor" or "__proto__" is an ordinary name', () => {
	expect(customMuscleNames([custom('constructor'), custom('__proto__'), custom('constructor')])).toEqual([
		'constructor',
		'__proto__'
	]);
});
