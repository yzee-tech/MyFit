import type { OutboxState } from './outbox';

/**
 * What the finish screen says after a workout is kept on the phone, from the phone's waiting list as it is. One table
 * for every case, so the words never promise what the list won't do:
 * - waiting: sent by itself (when the app opens, comes back online or to the front, every minute, or Send now)
 * - signIn: tried again by itself once signed in (any of those but the minute's timer), so it asks for a sign-in
 * - refused: never sent as it is: fix the date and time, retry or discard it on the Workouts list
 */
export type FinishScreen = {
	heading: string;
	lines: string[];
	/** Send now: only for workouts that are ready to send */
	sendNow: boolean;
	/** Sign in, back to this screen: for workouts waiting for a sign-in */
	signIn: boolean;
};

/** The workout this screen kept, when it still knows which one */
export type KeptWorkout = {
	/** This tab's send was acknowledged, or the server has it under its id */
	confirmedSent: boolean;
	/** Still on the phone's waiting list */
	onPhone: boolean;
	/** Its entry on the list, if it belongs to the active account */
	entry?: { state: OutboxState; lastError: string | null; fixTimes?: boolean };
	/** Off the list and not confirmed: the server lookup's progress */
	lookup: 'checking' | 'unconfirmed';
};

/** The active account's waiting list, by state: what the screen shows once it no longer knows its workout */
export type QueueCounts = { waiting: number; signIn: number; refused: number };

// Signing in only lets MyFit try again: the server can still refuse it (its date, say), so nothing promises it is sent
const SIGN_IN_LINE = 'Sign in so MyFit can retry.';

export function keptScreen(kept: KeptWorkout): FinishScreen {
	const none = { sendNow: false, signIn: false };
	if (kept.confirmedSent) return { heading: 'Workout sent', lines: ['It reached your account.'], ...none };
	if (kept.onPhone) {
		const entry = kept.entry;
		if (entry?.state === 'refused') {
			return {
				heading: "Couldn't be sent",
				lines: [
					entry.lastError ?? 'The server refused it.',
					entry.fixTimes
						? "It won't be sent until its date and time are fixed: on your Workouts list, tap Fix date and time."
						: "It won't be sent as it is. It stays on your Workouts list, where you can retry it or discard it."
				],
				...none
			};
		}
		if (entry?.state === 'signIn') {
			return {
				heading: 'Waiting for sign-in',
				lines: ['Your sign-in has expired, so this workout is kept on this phone.', SIGN_IN_LINE],
				sendNow: false,
				signIn: true
			};
		}
		return {
			heading: 'Saved on this phone',
			lines: [
				"Your workout is kept on this phone and will be sent when you're back online. Open MyFit then to send it, or tap Send now."
			],
			sendNow: true,
			signIn: false
		};
	}
	if (kept.lookup === 'unconfirmed') {
		return {
			heading: 'No longer on this phone',
			lines: ['This workout is no longer waiting on this phone. Check your Workouts list.'],
			...none
		};
	}
	return { heading: 'No longer on this phone', lines: ['Checking whether it reached your account…'], ...none };
}

const workouts = (count: number) => `${count} ${count === 1 ? 'workout' : 'workouts'}`;
const pronoun = (count: number) => (count === 1 ? 'it' : 'them');

/**
 * The list as it is, without guessing which workout was this screen's. One sentence per group that has workouts in it;
 * the first says "on this phone". The heading follows the first group: ready, then waiting for sign-in, then refused
 */
export function queueScreen({ waiting, signIn, refused }: QueueCounts): FinishScreen {
	const lines: string[] = [];
	if (waiting > 0) {
		lines.push(
			`${workouts(waiting)} kept on this phone will be sent when you're back online. Open MyFit then to send ${pronoun(waiting)}, or tap Send now.`
		);
	}
	if (signIn > 0) {
		const where = lines.length === 0 ? ' on this phone' : '';
		lines.push(
			`${workouts(signIn)}${where} ${signIn === 1 ? 'is' : 'are'} waiting for sign-in: sign in so MyFit can retry ${pronoun(signIn)}.`
		);
	}
	if (refused > 0) {
		const where = lines.length === 0 ? ' on this phone' : '';
		const one = refused === 1;
		lines.push(
			`${workouts(refused)}${where} ${one ? 'needs' : 'need'} your attention: ${one ? 'it' : 'they'} won't be sent as ${one ? 'it is' : 'they are'}. Open your Workouts list to fix or discard ${pronoun(refused)}.`
		);
	}
	const heading = waiting > 0 ? 'Saved on this phone' : signIn > 0 ? 'Waiting for sign-in' : "Couldn't be sent";
	return { heading, lines, sendNow: waiting > 0, signIn: signIn > 0 };
}

/** The toast when a workout is put on the list: what it waits for */
export function keptToast(state: OutboxState): string {
	return state === 'signIn'
		? 'Saved on this phone. Sign in so MyFit can retry.'
		: "Saved on this phone. It will be sent when you're back online.";
}
