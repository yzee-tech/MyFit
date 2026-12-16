import { test, expect } from '@playwright/test';
import { keptScreen, keptToast, queueScreen, type KeptWorkout } from '../../src/lib/utils/finishScreen';

/**
 * Every case of the finish screen after a workout is kept on the phone. The words must match what the waiting list
 * will do: a ready workout is sent by itself, one waiting for sign-in once signed in, a refused one never as it is
 */
const kept = (over: Partial<KeptWorkout>): KeptWorkout => ({
	confirmedSent: false,
	onPhone: true,
	lookup: 'checking',
	...over
});
const entry = (state: 'waiting' | 'signIn' | 'refused', fixTimes?: boolean) => ({
	state,
	lastError: state === 'refused' ? 'The reason' : null,
	fixTimes
});

test('the workout it knows: each state has its heading, its words and only the button that can help', () => {
	const cases: [string, KeptWorkout, string, RegExp, boolean, boolean][] = [
		[
			'ready',
			kept({ entry: entry('waiting') }),
			'Saved on this phone',
			/will be sent when you're back online/,
			true,
			false
		],
		['not this account', kept({}), 'Saved on this phone', /will be sent when you're back online/, true, false],
		['sign-in', kept({ entry: entry('signIn') }), 'Waiting for sign-in', /Sign in so MyFit can retry/, false, true],
		[
			'date refused',
			kept({ entry: entry('refused', true) }),
			"Couldn't be sent",
			/^The reason It won't be sent until its date and time are fixed.*Fix date and time\.$/,
			false,
			false
		],
		[
			'refused',
			kept({ entry: entry('refused') }),
			"Couldn't be sent",
			/^The reason .*retry it or discard it\.$/,
			false,
			false
		],
		[
			'sent',
			kept({ confirmedSent: true, entry: entry('waiting') }),
			'Workout sent',
			/^It reached your account\.$/,
			false,
			false
		],
		['checking', kept({ onPhone: false }), 'No longer on this phone', /^Checking whether/, false, false],
		[
			'unconfirmed',
			kept({ onPhone: false, lookup: 'unconfirmed' }),
			'No longer on this phone',
			/^This workout is no longer waiting on this phone\. Check your Workouts list\.$/,
			false,
			false
		]
	];
	for (const [name, input, heading, text, sendNow, signIn] of cases) {
		const screen = keptScreen(input);
		expect(screen.heading, name).toBe(heading);
		expect(screen.lines.join(' '), name).toMatch(text);
		expect([screen.sendNow, screen.signIn], name).toEqual([sendNow, signIn]);
	}
	// Only a ready workout is promised to go by itself; a refused one is the only one told to fix or discard
	expect(keptScreen(kept({ entry: entry('signIn') })).lines.join(' ')).not.toMatch(/back online|discard|Fix date/);
	// Signing in only lets MyFit try again: the server can still refuse it, so nothing promises it will be sent
	expect(keptScreen(kept({ entry: entry('signIn') })).lines.join(' ')).not.toMatch(
		/will be sent|once you're signed in/
	);
});

test('the queue after a reload: every mix of ready, sign-in and refused, with no workout singled out', () => {
	for (let waiting = 0; waiting <= 2; waiting++) {
		for (let signIn = 0; signIn <= 2; signIn++) {
			for (let refused = 0; refused <= 2; refused++) {
				if (waiting + signIn + refused === 0) continue;
				const name = `${waiting} ready, ${signIn} sign-in, ${refused} refused`;
				const screen = queueScreen({ waiting, signIn, refused });
				const text = screen.lines.join(' ');
				expect(screen.lines, name).toHaveLength([waiting, signIn, refused].filter((count) => count > 0).length);
				expect(screen.heading, name).toBe(
					waiting > 0 ? 'Saved on this phone' : signIn > 0 ? 'Waiting for sign-in' : "Couldn't be sent"
				);
				expect(screen.sendNow, name).toBe(waiting > 0);
				expect(screen.signIn, name).toBe(signIn > 0);
				expect(text.includes('back online'), name).toBe(waiting > 0);
				expect(text.includes('waiting for sign-in'), name).toBe(signIn > 0);
				expect(text.includes('fix or discard'), name).toBe(refused > 0);
				// "on this phone" once, on the first sentence; never "sent" or "this workout"
				expect(screen.lines[0], name).toContain('on this phone');
				expect(text.split('on this phone').length - 1, name).toBe(1);
				expect(text, name).not.toMatch(/this workout|reached your account| sent\b(?! when| once| as)/);
			}
		}
	}
	expect(queueScreen({ waiting: 1, signIn: 0, refused: 0 }).lines[0]).toBe(
		"1 workout kept on this phone will be sent when you're back online. Open MyFit then to send it, or tap Send now."
	);
	expect(queueScreen({ waiting: 0, signIn: 2, refused: 1 }).lines).toEqual([
		'2 workouts on this phone are waiting for sign-in: sign in so MyFit can retry them.',
		"1 workout needs your attention: it won't be sent as it is. Open your Workouts list to fix or discard it."
	]);
});

test('the toast when it is kept says what it waits for', () => {
	expect(keptToast('waiting')).toBe("Saved on this phone. It will be sent when you're back online.");
	expect(keptToast('signIn')).toBe('Saved on this phone. Sign in so MyFit can retry.');
});
