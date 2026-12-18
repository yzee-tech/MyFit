import { prisma } from '$lib/prisma.js';
import { redirect } from '@sveltejs/kit';

export const load = async (event) => {
	event.depends('workouts:all');
	const session = await event.locals.auth();
	if (!session) redirect(302, '/');

	// Workouts for the activity graph: its 53 weeks start up to 370 days back (the Sunday of the week a year
	// ago), counted in the phone's days; the extra days are for a timezone ahead of or behind the server's.
	// Upper bound matches fetchProfileRecords so future-dated workouts don't appear on the graph either.
	const cutoff = new Date();
	const graphStart = new Date(cutoff.getTime() - 372 * 24 * 60 * 60 * 1000);

	const workoutsForGraph = prisma.workout.findMany({
		where: {
			userId: session.user?.id,
			startedAt: { gte: graphStart, lt: cutoff }
		},
		select: { startedAt: true },
		orderBy: { startedAt: 'asc' }
	});

	return {
		workoutsForGraph
	};
};
