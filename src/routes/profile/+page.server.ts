import { prisma } from '$lib/prisma.js';
import { redirect } from '@sveltejs/kit';

export const load = async (event) => {
	const session = await event.locals.auth();
	if (!session) redirect(302, '/');

	// Workouts for the activity graph: its 53 weeks start up to 370 days back (the Sunday of the week a year
	// ago), counted in the phone's days; the extra days are for a timezone ahead of or behind the server's.
	// Only those started by now, the same cutoff as the records and totals (stats.profileRecords): a workout dated
	// ahead (a phone set ahead) counts nowhere on the page
	const now = new Date();
	const graphStart = new Date(now.getTime() - 372 * 24 * 60 * 60 * 1000);

	const workoutsForGraph = prisma.workout.findMany({
		where: {
			userId: session.user?.id,
			startedAt: { gte: graphStart, lt: now }
		},
		select: { startedAt: true },
		orderBy: { startedAt: 'asc' }
	});

	return { workoutsForGraph };
};
