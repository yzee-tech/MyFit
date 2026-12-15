import type { Context } from '$lib/trpc/context';
import { FutureTimeError } from '$lib/utils/futureTimes';
import { initTRPC } from '@trpc/server';
import transformer from 'trpc-transformer';

export const t = initTRPC.context<Context>().create({
	transformer,
	// A workout refused for a time too far ahead says which time (futureTime), so the phone offers to fix that time
	// for this refusal only, not for any other 422
	errorFormatter({ shape, error }) {
		return {
			...shape,
			data: { ...shape.data, futureTime: error.cause instanceof FutureTimeError ? error.cause.which : null }
		};
	}
});
