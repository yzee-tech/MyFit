/**
 * A workout can't start, or (edited) end, more than an hour after the server's clock. The hour is for a phone
 * clock a little fast or set an hour off (a time zone, a clock change); a wrong date, or a phone set hours
 * ahead, is refused. A saved time is an exact moment, so time zones need no margin of their own
 */
export const FUTURE_GRACE_MS = 60 * 60 * 1000;

export type WorkoutTime = 'start' | 'end';

/** Whether a time is more than the hour after `now` */
export function tooFarAhead(time: Date | string | null | undefined, now = Date.now()): boolean {
	if (time === null || time === undefined) return false;
	const ms = new Date(time).getTime();
	return Number.isFinite(ms) && ms > now + FUTURE_GRACE_MS;
}

/** The first of a workout's times that is too far ahead, if any (the start before the end) */
export function timeTooFarAhead(
	times: { start?: Date | string | null; end?: Date | string | null },
	now = Date.now()
): WorkoutTime | null {
	if (tooFarAhead(times.start, now)) return 'start';
	if (tooFarAhead(times.end, now)) return 'end';
	return null;
}

/** The server's refusal: which time, and what to check (the phone's clock is the usual cause) */
export function futureTimeRefusal(which: WorkoutTime): string {
	return `This workout's ${which} time is more than an hour from now. Check its date and time, and your phone's clock, then try again.`;
}

/**
 * The cause of the server's refusal, so the phone can tell it from any other 422: the error formatter ($lib/trpc/t)
 * puts `which` in the answer as `futureTime`, and only then is the date and time offered to fix
 */
export class FutureTimeError extends Error {
	constructor(readonly which: WorkoutTime) {
		super(futureTimeRefusal(which));
		this.name = 'FutureTimeError';
	}
}
