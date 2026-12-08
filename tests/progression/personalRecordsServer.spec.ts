import { test, expect } from '@playwright/test';
import { createId } from '@paralleldrive/cuid2';
import { config } from 'dotenv';
config();
import { prisma } from '../../src/lib/prisma';
import { createCaller } from '../../src/lib/trpc/router';
import {
	computePersonalRecords,
	personalRecordsDays,
	personalRecordsWindow,
	type PersonalRecordsDay
} from '../../src/lib/utils/personalRecords';
import { KG_PER_LB } from '../../src/lib/utils/weightUnits';
import { deleteTestUsers } from '../deleteTestUsers';

const createdUserIds: string[] = [];
test.afterAll(async () => {
	await deleteTestUsers(prisma, { id: { in: createdUserIds } });
});

async function makeUser(homeWeightUnit: 'KG' | 'LB' = 'KG') {
	const userId = createId();
	createdUserIds.push(userId);
	await prisma.user.create({
		data: {
			id: userId,
			email: `pr-server-${userId}@myfit.com`,
			settings: { create: { homeWeightUnit } }
		}
	});
	const caller = createCaller({ event: {} as never, userId });
	return { userId, caller };
}

/**
 * Reference oracle: the original full-history query from PR #91 (`23acedb`), loading every workout,
 * exercise, set, and mini-set before `to` and feeding them all into `computePersonalRecords` without `priorTotals`.
 */
async function fullHistoryOracle(
	userId: string,
	input: { from: Date; to: Date; utcOffsetMinutes?: number; days?: PersonalRecordsDay[] }
) {
	const inWindowCount = await prisma.workout.count({
		where: { userId, startedAt: { gte: input.from, lt: input.to } }
	});
	if (inWindowCount === 0) return { rows: [], totalRecords: 0 };

	const [workouts, userSettings, assistanceWeightSets] = await Promise.all([
		prisma.workout.findMany({
			where: { userId, startedAt: { lt: input.to } },
			orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
			select: {
				id: true,
				startedAt: true,
				userBodyweight: true,
				workoutExercises: {
					select: {
						exerciseId: true,
						name: true,
						weightUnit: true,
						bodyweightFraction: true,
						weightSetId: true,
						sets: {
							select: {
								reps: true,
								load: true,
								RIR: true,
								skipped: true,
								timeSeconds: true,
								distanceMeters: true,
								miniSets: { select: { reps: true, load: true, RIR: true } }
							}
						},
						exercise: {
							select: {
								name: true,
								repsOnly: true,
								assisted: true,
								distanceUnit: true
							}
						}
					}
				}
			}
		}),
		prisma.userSettings.findUnique({ where: { userId }, select: { homeWeightUnit: true } }),
		prisma.weightSet.findMany({ where: { userId, isAssistance: true }, select: { id: true } })
	]);

	return computePersonalRecords(
		workouts,
		{ from: input.from, to: input.to },
		{
			homeWeightUnit: userSettings?.homeWeightUnit ?? 'KG',
			assistanceWeightSetIds: new Set(assistanceWeightSets.map((ws) => ws.id)),
			utcOffsetMinutes: input.utcOffsetMinutes,
			days: input.days
		}
	);
}

/** Relative to a pinned anchor instant today so dates never expire against the server clock */
function makeAnchorWindow() {
	const now = new Date();
	now.setHours(14, 0, 0, 0);
	const window = personalRecordsWindow(now);
	const days = personalRecordsDays(now);
	const daysBeforeWindow = (d: number, hours = 10, minutes = 0) => {
		const dt = new Date(window.from);
		dt.setDate(dt.getDate() - d);
		dt.setHours(hours, minutes, 0, 0);
		return dt;
	};
	const dayInWindow = (offsetFromStart: number, hours = 10, minutes = 0) => {
		const dt = new Date(window.from);
		dt.setDate(dt.getDate() + offsetFromStart);
		dt.setHours(hours, minutes, 0, 0);
		return dt;
	};
	return { now, window, days, daysBeforeWindow, dayInWindow };
}

test('empty window and window with workouts but zero prior history match the full-history oracle', async () => {
	const { userId, caller } = await makeUser('KG');
	const { now, window, days, dayInWindow } = makeAnchorWindow();
	const queryInput = { from: window.from, to: window.to, utcOffsetMinutes: now.getTimezoneOffset(), days };

	// 1. Completely empty account -> early return
	expect(await caller.stats.personalRecords(queryInput)).toEqual({ rows: [], totalRecords: 0 });
	expect(await caller.stats.personalRecords(queryInput)).toEqual(await fullHistoryOracle(userId, queryInput));

	// 2. Workouts only inside the window (no prior history at all, first-time exercises)
	const squat = await prisma.exercise.create({
		data: { userId, name: 'Back squat', targetMuscleGroup: 'Quads' }
	});
	const d1 = dayInWindow(1);
	await prisma.workout.create({
		data: {
			userId,
			userBodyweight: 80,
			startedAt: d1,
			endedAt: new Date(d1.getTime() + 1800000),
			workoutExercises: {
				create: [
					{
						exerciseIndex: 0,
						exerciseId: squat.id,
						name: squat.name,
						targetMuscleGroup: 'Quads',
						setType: 'Straight',
						repRangeStart: 5,
						repRangeEnd: 8,
						sets: { create: [{ setIndex: 0, reps: 5, load: 100, RIR: 1, skipped: false }] }
					}
				]
			}
		}
	});
	expect(await caller.stats.personalRecords(queryInput)).toEqual(await fullHistoryOracle(userId, queryInput));

	// Second workout later in the same week beats Day 1's running best even with 0 pre-window history
	const d3 = dayInWindow(3);
	await prisma.workout.create({
		data: {
			userId,
			userBodyweight: 80,
			startedAt: d3,
			endedAt: new Date(d3.getTime() + 1800000),
			workoutExercises: {
				create: [
					{
						exerciseIndex: 0,
						exerciseId: squat.id,
						name: squat.name,
						targetMuscleGroup: 'Quads',
						setType: 'Straight',
						repRangeStart: 5,
						repRangeEnd: 8,
						sets: { create: [{ setIndex: 0, reps: 5, load: 105, RIR: 1, skipped: false }] }
					}
				]
			}
		}
	});
	const res = await caller.stats.personalRecords(queryInput);
	expect(res).toEqual(await fullHistoryOracle(userId, queryInput));
	expect(res.rows.length).toBe(1);
});

test('scoping & SQL totals match full-history oracle across renames, merges, legacy rows, linked-vs-unlinked collisions, mini-sets, per-part clamp, cardio, ties & isolation', async () => {
	const { userId, caller } = await makeUser('KG');
	const { userId: otherUserId } = await makeUser('KG');
	const { now, window, days, daysBeforeWindow, dayInWindow } = makeAnchorWindow();
	const queryInput = { from: window.from, to: window.to, utcOffsetMinutes: now.getTimezoneOffset(), days };

	// Exercises for user
	const [
		renamedEx,
		mergedTargetEx,
		sameNameLinkedEx,
		bwDipEx,
		assistedMachineEx,
		repsOnlyEx,
		levelEx,
		runEx,
		plankEx,
		untrainedEx,
		newThisWeekEx
	] = await Promise.all([
		prisma.exercise.create({ data: { userId, name: 'High-bar squat', targetMuscleGroup: 'Quads' } }),
		prisma.exercise.create({ data: { userId, name: 'Barbell bench press', targetMuscleGroup: 'Chest' } }),
		prisma.exercise.create({ data: { userId, name: 'Twin curl', targetMuscleGroup: 'Biceps' } }),
		prisma.exercise.create({
			data: { userId, name: 'Weighted dip', targetMuscleGroup: 'Triceps', bodyweightFraction: 1 }
		}),
		prisma.exercise.create({
			data: {
				userId,
				name: 'Assisted chin-up',
				targetMuscleGroup: 'Lats',
				bodyweightFraction: 1,
				machineWeights: [10, 20, 30],
				machineUnit: 'KG',
				assisted: true
			}
		}),
		prisma.exercise.create({
			data: { userId, name: 'Hanging leg raise', targetMuscleGroup: 'Abs', repsOnly: true }
		}),
		prisma.exercise.create({
			data: {
				userId,
				name: 'Cable pullover',
				targetMuscleGroup: 'Lats',
				levelsFrom: 1,
				levelsTo: 15,
				levelStep: 1
			}
		}),
		prisma.exercise.create({
			data: { userId, name: 'Road run', targetMuscleGroup: 'Cardio', measure: 'DistanceTime', distanceUnit: 'KM' }
		}),
		prisma.exercise.create({
			data: { userId, name: 'Plank hold', targetMuscleGroup: 'Abs', measure: 'Time' }
		}),
		prisma.exercise.create({ data: { userId, name: 'Leg extension (not this week)', targetMuscleGroup: 'Quads' } }),
		prisma.exercise.create({ data: { userId, name: 'Brand new calf raise', targetMuscleGroup: 'Calves' } })
	]);

	const assistanceSet = await prisma.weightSet.create({
		data: { userId, name: 'Bands', unit: 'KG', weights: [10, 20], isAssistance: true }
	});

	// Noise user in the same tables with huge numbers on identical exercise names (tests multi-user isolation)
	const otherEx = await prisma.exercise.create({
		data: { userId: otherUserId, name: 'High-bar squat', targetMuscleGroup: 'Quads' }
	});
	const otherAt = daysBeforeWindow(15);
	await prisma.workout.create({
		data: {
			userId: otherUserId,
			userBodyweight: 100,
			startedAt: otherAt,
			endedAt: new Date(otherAt.getTime() + 1800000),
			workoutExercises: {
				create: [
					{
						exerciseIndex: 0,
						exerciseId: otherEx.id,
						name: otherEx.name,
						targetMuscleGroup: 'Quads',
						setType: 'Straight',
						repRangeStart: 5,
						repRangeEnd: 8,
						sets: { create: [{ setIndex: 0, reps: 20, load: 500, RIR: 0, skipped: false }] }
					}
				]
			}
		}
	});

	// Prior Workout 1 (30 days before window):
	// - Renamed exercise stored under OLD snapshot name ("Low-bar squat"), linked to renamedEx.id
	// - Merged exercise stored under old pre-merge snapshot name ("Flat bench"), linked to mergedTargetEx.id
	// - Legacy unlinked row ("Vintage press", exerciseId: null)
	// - Unlinked row named "Twin curl" (exerciseId: null) — MUST stay distinct from linked `sameNameLinkedEx`!
	const p1At = daysBeforeWindow(30);
	await prisma.workout.create({
		data: {
			userId,
			userBodyweight: 80,
			startedAt: p1At,
			endedAt: new Date(p1At.getTime() + 1800000),
			workoutExercises: {
				create: [
					{
						exerciseIndex: 0,
						exerciseId: renamedEx.id,
						name: 'Low-bar squat (old snapshot)',
						targetMuscleGroup: 'Quads',
						setType: 'Straight',
						repRangeStart: 5,
						repRangeEnd: 8,
						sets: { create: [{ setIndex: 0, reps: 5, load: 120, RIR: 1, skipped: false }] } // tie 1 (earlier date!)
					},
					{
						exerciseIndex: 1,
						exerciseId: mergedTargetEx.id,
						name: 'Flat barbell bench (merged from)',
						targetMuscleGroup: 'Chest',
						setType: 'Straight',
						repRangeStart: 5,
						repRangeEnd: 8,
						sets: { create: [{ setIndex: 0, reps: 5, load: 90, RIR: 1, skipped: false }] }
					},
					{
						exerciseIndex: 2,
						exerciseId: null,
						name: 'Vintage press',
						targetMuscleGroup: 'FrontDelts',
						setType: 'Straight',
						repRangeStart: 5,
						repRangeEnd: 8,
						sets: { create: [{ setIndex: 0, reps: 8, load: 50, RIR: 1, skipped: false }] }
					},
					{
						exerciseIndex: 3,
						exerciseId: null,
						name: 'Twin curl', // unlinked row with same text as linked `sameNameLinkedEx`!
						targetMuscleGroup: 'Biceps',
						setType: 'Straight',
						repRangeStart: 8,
						repRangeEnd: 12,
						sets: { create: [{ setIndex: 0, reps: 10, load: 99, RIR: 0, skipped: false }] }
					}
				]
			}
		}
	});

	// Prior Workout 2 (20 days before window):
	// - Exact tie on `renamedEx` (120 × 5 @ RIR 1 -> must keep p1At as prevAt, NOT p2At!)
	// - Linked `sameNameLinkedEx` ("Twin curl") at 15 kg (must NOT inherit unlinked 99 kg!)
	// - `bwDipEx` with negative load on main set (-100 kg on 80 kg BW -> raw -20*5 = -100, clamped to 0!)
	//   PLUS positive miniSet (+10 kg on 80 kg BW -> 90*5 = 450 kg!). Tests per-part GREATEST(0, ...) clamp vs sum clamp!
	// - Skipped set with huge miniSets (must contribute 0 volume and 0 reps!)
	const p2At = daysBeforeWindow(20);
	await prisma.workout.create({
		data: {
			userId,
			userBodyweight: 80,
			startedAt: p2At,
			endedAt: new Date(p2At.getTime() + 1800000),
			workoutExercises: {
				create: [
					{
						exerciseIndex: 0,
						exerciseId: renamedEx.id,
						name: 'High-bar squat',
						targetMuscleGroup: 'Quads',
						setType: 'Straight',
						repRangeStart: 5,
						repRangeEnd: 8,
						sets: { create: [{ setIndex: 0, reps: 5, load: 120, RIR: 1, skipped: false }] }
					},
					{
						exerciseIndex: 1,
						exerciseId: sameNameLinkedEx.id,
						name: 'Twin curl',
						targetMuscleGroup: 'Biceps',
						setType: 'Straight',
						repRangeStart: 8,
						repRangeEnd: 12,
						sets: { create: [{ setIndex: 0, reps: 10, load: 15, RIR: 1, skipped: false }] }
					},
					{
						exerciseIndex: 2,
						exerciseId: bwDipEx.id,
						name: bwDipEx.name,
						targetMuscleGroup: 'Triceps',
						bodyweightFraction: 1,
						setType: 'Drop',
						repRangeStart: 5,
						repRangeEnd: 10,
						sets: {
							create: [
								{
									setIndex: 0,
									reps: 5,
									load: -100, // -100 + 80 = -20 -> clamped to 0 (NOT -100!)
									RIR: 0,
									skipped: false,
									miniSets: {
										create: [{ miniSetIndex: 0, reps: 5, load: 10, RIR: 0 }] // (10 + 80) * 5 = 450 kg
									}
								},
								{
									setIndex: 1,
									reps: 20,
									load: 200,
									RIR: 0,
									skipped: true,
									miniSets: {
										create: [{ miniSetIndex: 0, reps: 20, load: 200, RIR: 0 }] // skipped parent -> 0!
									}
								}
							]
						}
					}
				]
			}
		}
	});

	// Prior Workout 3 (12 days before window):
	// - `untrainedEx` (NOT trained in the 7-day window! Must still count toward lifetime volume, reps & workout milestones)
	// - Assisted machine, weightSet assistance, repsOnly, LEVEL, LB workout, DistanceTime run, Time plank
	const p3At = daysBeforeWindow(12);
	await prisma.workout.create({
		data: {
			userId,
			userBodyweight: 82,
			startedAt: p3At,
			endedAt: new Date(p3At.getTime() + 1800000),
			workoutExercises: {
				create: [
					{
						exerciseIndex: 0,
						exerciseId: untrainedEx.id,
						name: untrainedEx.name,
						targetMuscleGroup: 'Quads',
						setType: 'Drop',
						repRangeStart: 10,
						repRangeEnd: 15,
						sets: {
							create: [
								{
									setIndex: 0,
									reps: 15,
									load: 60,
									RIR: 1,
									skipped: false,
									miniSets: { create: [{ miniSetIndex: 0, reps: 10, load: 40, RIR: 0 }] }
								}
							]
						}
					},
					{
						exerciseIndex: 1,
						exerciseId: assistedMachineEx.id,
						name: assistedMachineEx.name,
						targetMuscleGroup: 'Lats',
						bodyweightFraction: 1,
						setType: 'Straight',
						repRangeStart: 8,
						repRangeEnd: 12,
						sets: { create: [{ setIndex: 0, reps: 10, load: -20, RIR: 1, skipped: false }] }
					},
					{
						exerciseIndex: 2,
						exerciseId: repsOnlyEx.id,
						name: repsOnlyEx.name,
						targetMuscleGroup: 'Abs',
						setType: 'Straight',
						repRangeStart: 10,
						repRangeEnd: 20,
						sets: { create: [{ setIndex: 0, reps: 15, load: 0, RIR: 0, skipped: false }] }
					},
					{
						exerciseIndex: 3,
						exerciseId: levelEx.id,
						name: levelEx.name,
						targetMuscleGroup: 'Lats',
						weightUnit: 'LEVEL',
						setType: 'Straight',
						repRangeStart: 10,
						repRangeEnd: 15,
						sets: { create: [{ setIndex: 0, reps: 12, load: 8, RIR: 1, skipped: false }] }
					},
					{
						exerciseIndex: 4,
						exerciseId: runEx.id,
						name: runEx.name,
						targetMuscleGroup: 'Cardio',
						setType: 'V2',
						repRangeStart: 1,
						repRangeEnd: 1,
						sets: {
							create: [
								{ setIndex: 0, reps: 0, load: 0, RIR: 0, skipped: false, distanceMeters: 5000, timeSeconds: 1500 }
							]
						}
					},
					{
						exerciseIndex: 5,
						exerciseId: plankEx.id,
						name: plankEx.name,
						targetMuscleGroup: 'Abs',
						setType: 'V2',
						repRangeStart: 1,
						repRangeEnd: 1,
						sets: { create: [{ setIndex: 0, reps: 0, load: 0, RIR: 0, skipped: false, timeSeconds: 90 }] }
					}
				]
			}
		}
	});

	// Prior Workout 4: empty workout (0 exercises) + Prior Workout 5..9 so window crosses 10th Workout Milestone!
	for (let i = 0; i < 5; i++) {
		const emptyAt = daysBeforeWindow(8 - i);
		await prisma.workout.create({
			data: {
				userId,
				userBodyweight: 80,
				startedAt: emptyAt,
				endedAt: new Date(emptyAt.getTime() + 600000)
			}
		});
	}

	// Prior Workout 9: 1 ms strictly BEFORE `window.from` (must be counted in prior, NOT in window!)
	const justBeforeFrom = new Date(window.from.getTime() - 1);
	await prisma.workout.create({
		data: {
			userId,
			userBodyweight: 80,
			startedAt: justBeforeFrom,
			endedAt: new Date(justBeforeFrom.getTime() + 900000),
			workoutExercises: {
				create: [
					{
						exerciseIndex: 0,
						exerciseId: mergedTargetEx.id,
						name: mergedTargetEx.name,
						weightUnit: 'LB',
						targetMuscleGroup: 'Chest',
						setType: 'Straight',
						repRangeStart: 5,
						repRangeEnd: 8,
						sets: { create: [{ setIndex: 0, reps: 5, load: 205 * KG_PER_LB, RIR: 1, skipped: false }] }
					}
				]
			}
		}
	});

	// Window Workout 10: stamped at EXACT `window.from` (must be counted ONCE, in window only -> crosses 10th workout!)
	const exactFrom = new Date(window.from.getTime());
	await prisma.workout.create({
		data: {
			userId,
			userBodyweight: 80,
			startedAt: exactFrom,
			endedAt: new Date(exactFrom.getTime() + 1800000),
			workoutExercises: {
				create: [
					{
						exerciseIndex: 0,
						exerciseId: renamedEx.id,
						name: renamedEx.name,
						targetMuscleGroup: 'Quads',
						setType: 'Straight',
						repRangeStart: 5,
						repRangeEnd: 8,
						sets: { create: [{ setIndex: 0, reps: 5, load: 125, RIR: 1, skipped: false }] }
					},
					{
						exerciseIndex: 1,
						exerciseId: null,
						name: 'Vintage press', // unlinked legacy exercise beating its 50 kg × 8 prior!
						targetMuscleGroup: 'FrontDelts',
						setType: 'Straight',
						repRangeStart: 5,
						repRangeEnd: 8,
						sets: { create: [{ setIndex: 0, reps: 8, load: 55, RIR: 1, skipped: false }] }
					},
					{
						exerciseIndex: 2,
						exerciseId: sameNameLinkedEx.id,
						name: 'Twin curl', // linked Twin curl at 17.5 kg: beats linked 15 kg (would FAIL if confused with unlinked 99 kg!)
						targetMuscleGroup: 'Biceps',
						setType: 'Straight',
						repRangeStart: 8,
						repRangeEnd: 12,
						sets: { create: [{ setIndex: 0, reps: 10, load: 17.5, RIR: 1, skipped: false }] }
					},
					{
						exerciseIndex: 3,
						exerciseId: newThisWeekEx.id,
						name: newThisWeekEx.name, // first-ever log -> must NOT fire a PR
						targetMuscleGroup: 'Calves',
						setType: 'Straight',
						repRangeStart: 10,
						repRangeEnd: 15,
						sets: { create: [{ setIndex: 0, reps: 12, load: 60, RIR: 1, skipped: false }] }
					}
				]
			}
		}
	});

	// Window Day +2: two workouts on the same day, testing merged target, assisted, repsOnly, LEVEL, cardio & volume/reps milestones
	const d2Morning = dayInWindow(2, 8, 30);
	await prisma.workout.create({
		data: {
			userId,
			userBodyweight: 80,
			startedAt: d2Morning,
			endedAt: new Date(d2Morning.getTime() + 1800000),
			workoutExercises: {
				create: [
					{
						exerciseIndex: 0,
						exerciseId: mergedTargetEx.id,
						name: mergedTargetEx.name,
						weightUnit: 'LB',
						targetMuscleGroup: 'Chest',
						setType: 'Straight',
						repRangeStart: 5,
						repRangeEnd: 8,
						sets: { create: [{ setIndex: 0, reps: 5, load: 215 * KG_PER_LB, RIR: 1, skipped: false }] }
					},
					{
						exerciseIndex: 1,
						exerciseId: assistedMachineEx.id,
						name: assistedMachineEx.name,
						weightSetId: assistanceSet.id,
						targetMuscleGroup: 'Lats',
						bodyweightFraction: 1,
						setType: 'Straight',
						repRangeStart: 8,
						repRangeEnd: 12,
						sets: { create: [{ setIndex: 0, reps: 14, load: -10, RIR: 1, skipped: false }] }
					},
					{
						exerciseIndex: 2,
						exerciseId: repsOnlyEx.id,
						name: repsOnlyEx.name,
						targetMuscleGroup: 'Abs',
						setType: 'Straight',
						repRangeStart: 10,
						repRangeEnd: 20,
						sets: { create: [{ setIndex: 0, reps: 20, load: 0, RIR: 0, skipped: false }] }
					},
					{
						exerciseIndex: 3,
						exerciseId: levelEx.id,
						name: levelEx.name,
						weightUnit: 'LEVEL',
						targetMuscleGroup: 'Lats',
						setType: 'Straight',
						repRangeStart: 10,
						repRangeEnd: 15,
						sets: { create: [{ setIndex: 0, reps: 15, load: 10, RIR: 1, skipped: false }] }
					}
				]
			}
		}
	});

	const d2Evening = dayInWindow(2, 18, 0);
	await prisma.workout.create({
		data: {
			userId,
			userBodyweight: 80,
			startedAt: d2Evening,
			endedAt: new Date(d2Evening.getTime() + 1800000),
			workoutExercises: {
				create: [
					{
						exerciseIndex: 0,
						exerciseId: mergedTargetEx.id,
						name: mergedTargetEx.name,
						weightUnit: 'LB',
						targetMuscleGroup: 'Chest',
						setType: 'Straight',
						repRangeStart: 5,
						repRangeEnd: 8,
						sets: { create: [{ setIndex: 0, reps: 5, load: 225 * KG_PER_LB, RIR: 1, skipped: false }] }
					},
					{
						exerciseIndex: 1,
						exerciseId: runEx.id,
						name: runEx.name,
						targetMuscleGroup: 'Cardio',
						setType: 'V2',
						repRangeStart: 1,
						repRangeEnd: 1,
						sets: {
							create: [
								{ setIndex: 0, reps: 0, load: 0, RIR: 0, skipped: false, distanceMeters: 7500, timeSeconds: 2200 }
							]
						}
					},
					{
						exerciseIndex: 2,
						exerciseId: plankEx.id,
						name: plankEx.name,
						targetMuscleGroup: 'Abs',
						setType: 'V2',
						repRangeStart: 1,
						repRangeEnd: 1,
						sets: { create: [{ setIndex: 0, reps: 0, load: 0, RIR: 0, skipped: false, timeSeconds: 130 }] }
					},
					{
						exerciseIndex: 3,
						exerciseId: bwDipEx.id,
						name: bwDipEx.name,
						targetMuscleGroup: 'Triceps',
						bodyweightFraction: 1,
						setType: 'Straight',
						repRangeStart: 5,
						repRangeEnd: 10,
						// Add enough volume & reps to cross 10k kg volume and 1k reps if applicable, and beat 450 kg setVol
						sets: {
							create: Array.from({ length: 8 }, (_, idx) => ({
								setIndex: idx,
								reps: 12,
								load: 25,
								RIR: 1,
								skipped: false
							}))
						}
					}
				]
			}
		}
	});

	const actualKg = await caller.stats.personalRecords(queryInput);
	const expectedKg = await fullHistoryOracle(userId, queryInput);
	expect(actualKg).toEqual(expectedKg);
	expect(actualKg.totalRecords).toBeGreaterThan(10);

	// Also verify in LB mode on the exact same dataset
	await prisma.userSettings.update({ where: { userId }, data: { homeWeightUnit: 'LB' } });
	const actualLb = await caller.stats.personalRecords(queryInput);
	const expectedLb = await fullHistoryOracle(userId, queryInput);
	expect(actualLb).toEqual(expectedLb);
});

/**
 * Uneven pound partitions that add up to exactly 10,000 lb, found by running many random partitions through the
 * real route with the 2-decimal rounding in `computePersonalRecords` temporarily removed. In each one the two
 * ways of adding (the database sums every earlier set in one flat pass, the full-history reference sums each
 * workout first) land on opposite sides of 10,000 lb by about two trillionths of a pound: the first has the
 * new path miss the milestone, the second has the reference miss it. Even partitions (all workouts the same
 * size) never show this, which is why the 9,000 + 1,000 case above passes with or without the rounding.
 * Each inner array is one earlier workout's sets in lb; `remainder` is the workout inside the window.
 * If the rounding is removed and this test still passes (a different database plan can add in another
 * order), search for new partitions the same way.
 */
const UNEVEN_LB_PARTITIONS = [
	{
		prior: [
			[1013, 1142],
			[364, 734],
			[1186, 1123, 471]
		],
		remainder: 3967
	},
	{
		prior: [
			[539, 1168, 914],
			[366, 750],
			[984, 556]
		],
		remainder: 4723
	}
];

test('threshold boundary parity: totals landing just below, dead on, and just above 10,000 (KG & LB) and 1,000 reps match oracle, and uneven lb partitions summing to exactly 10,000 lb fire the same in both', async () => {
	for (const unit of ['KG', 'LB'] as const) {
		const factor = unit === 'LB' ? KG_PER_LB : 1;
		for (const delta of [-1, 0, 1]) {
			const { userId, caller } = await makeUser(unit);
			const { now, window, days, daysBeforeWindow, dayInWindow } = makeAnchorWindow();
			const queryInput = { from: window.from, to: window.to, utcOffsetMinutes: now.getTimezoneOffset(), days };

			const [priorOnlyEx, winEx] = await Promise.all([
				prisma.exercise.create({ data: { userId, name: 'Prior-only row', targetMuscleGroup: 'Traps' } }),
				prisma.exercise.create({ data: { userId, name: 'Window press', targetMuscleGroup: 'Chest' } })
			]);

			// Prior workouts (using an exercise NOT trained in the window!) build 9,000 unit-volume and 900 reps across 9 workouts
			// Specifically include a negative main-set load (-100) + positive mini-set (100 * 10 = 1000) on workout 0
			// so clamping the sum instead of per-part or dropping miniSets would shift prior volume off 9,000!
			for (let i = 0; i < 9; i++) {
				const at = daysBeforeWindow(20 - i);
				await prisma.workout.create({
					data: {
						userId,
						userBodyweight: 50 * factor,
						startedAt: at,
						endedAt: new Date(at.getTime() + 1200000),
						workoutExercises: {
							create: [
								i === 0
									? {
											exerciseIndex: 0,
											exerciseId: priorOnlyEx.id,
											name: priorOnlyEx.name,
											targetMuscleGroup: 'Traps',
											bodyweightFraction: 1,
											setType: 'Drop',
											repRangeStart: 5,
											repRangeEnd: 15,
											sets: {
												create: [
													{
														setIndex: 0,
														reps: 50,
														load: -100 * factor, // (-100 + 50) = -50 -> clamps to 0 volume, 50 reps!
														RIR: 0,
														skipped: false,
														miniSets: {
															create: [
																{
																	miniSetIndex: 0,
																	reps: 50,
																	load: -30 * factor, // (-30 + 50) * 50 = 1,000 unit-volume, 50 reps!
																	RIR: 0
																}
															]
														}
													}
												]
											}
										}
									: {
											exerciseIndex: 0,
											exerciseId: priorOnlyEx.id,
											name: priorOnlyEx.name,
											targetMuscleGroup: 'Traps',
											setType: 'Straight',
											repRangeStart: 10,
											repRangeEnd: 10,
											sets: {
												create: [
													{
														setIndex: 0,
														reps: 100,
														load: 10 * factor, // 1,000 unit-volume, 100 reps
														RIR: 0,
														skipped: false
													}
												]
											}
										}
							]
						}
					}
				});
			}

			// 10th workout in window adds (1,000 + delta) unit-volume and (100 + delta) reps -> lands at 9999, 10000, or 10001
			// and 999, 1000, or 1001 reps!
			const winAt = dayInWindow(2);
			await prisma.workout.create({
				data: {
					userId,
					userBodyweight: 80 * factor,
					startedAt: winAt,
					endedAt: new Date(winAt.getTime() + 1200000),
					workoutExercises: {
						create: [
							{
								exerciseIndex: 0,
								exerciseId: winEx.id,
								name: winEx.name,
								targetMuscleGroup: 'Chest',
								setType: 'Straight',
								repRangeStart: 1,
								repRangeEnd: 100,
								sets: {
									create: [
										{
											setIndex: 0,
											reps: 100 + delta,
											load: ((1000 + delta) / (100 + delta)) * factor,
											RIR: 0,
											skipped: false
										}
									]
								}
							}
						]
					}
				}
			});

			const actual = await caller.stats.personalRecords(queryInput);
			const expected = await fullHistoryOracle(userId, queryInput);
			expect(actual, `unit=${unit} delta=${delta}`).toEqual(expected);

			const hasVol = actual.rows.some((r) => r.kind === 'milestone' && r.milestoneType === 'volume');
			const hasReps = actual.rows.some((r) => r.kind === 'milestone' && r.milestoneType === 'reps');
			expect(hasVol, `vol milestone unit=${unit} delta=${delta}`).toBe(delta >= 0);
			expect(hasReps, `reps milestone unit=${unit} delta=${delta}`).toBe(delta >= 0);
		}
	}
	// Uneven lb partitions: exactly 10,000 lb in total, split so the two ways of adding disagree without rounding
	for (const [n, { prior, remainder }] of UNEVEN_LB_PARTITIONS.entries()) {
		expect(
			prior.flat().reduce((sum, v) => sum + v, remainder),
			`partition ${n} must total 10,000 lb`
		).toBe(10000);
		const { userId, caller } = await makeUser('LB');
		const { now, window, days, daysBeforeWindow, dayInWindow } = makeAnchorWindow();
		const queryInput = { from: window.from, to: window.to, utcOffsetMinutes: now.getTimezoneOffset(), days };
		const [priorEx, winEx] = await Promise.all([
			prisma.exercise.create({ data: { userId, name: 'Prior row', targetMuscleGroup: 'Traps' } }),
			prisma.exercise.create({ data: { userId, name: 'Window press', targetMuscleGroup: 'Chest' } })
		]);
		// One set is 10 reps at (volume / 10) lb, stored in kg like every other weight
		const setOf = (setIndex: number, lb: number) => ({
			setIndex,
			reps: 10,
			load: (lb / 10) * KG_PER_LB,
			RIR: 0,
			skipped: false
		});
		for (const [w, setsLb] of prior.entries()) {
			const at = daysBeforeWindow(20 - w);
			await prisma.workout.create({
				data: {
					userId,
					userBodyweight: 80,
					startedAt: at,
					endedAt: new Date(at.getTime() + 1200000),
					workoutExercises: {
						create: [
							{
								exerciseIndex: 0,
								exerciseId: priorEx.id,
								name: priorEx.name,
								targetMuscleGroup: 'Traps',
								weightUnit: 'LB',
								setType: 'Straight',
								repRangeStart: 10,
								repRangeEnd: 10,
								sets: { create: setsLb.map((lb, i) => setOf(i, lb)) }
							}
						]
					}
				}
			});
		}
		const winAt = dayInWindow(2);
		await prisma.workout.create({
			data: {
				userId,
				userBodyweight: 80,
				startedAt: winAt,
				endedAt: new Date(winAt.getTime() + 1200000),
				workoutExercises: {
					create: [
						{
							exerciseIndex: 0,
							exerciseId: winEx.id,
							name: winEx.name,
							targetMuscleGroup: 'Chest',
							weightUnit: 'LB',
							setType: 'Straight',
							repRangeStart: 10,
							repRangeEnd: 10,
							sets: { create: [setOf(0, remainder)] }
						}
					]
				}
			}
		});

		const actual = await caller.stats.personalRecords(queryInput);
		const expected = await fullHistoryOracle(userId, queryInput);
		expect(actual, `uneven lb partition ${n}`).toEqual(expected);
		const fires = (result: typeof actual) =>
			result.rows.some((r) => r.kind === 'milestone' && r.milestoneType === 'volume');
		// Exactly 10,000 lb is reached, so the milestone fires in the new path and in the reference
		expect(fires(actual), `new path fires 10,000 lb, partition ${n}`).toBe(true);
		expect(fires(expected), `reference fires 10,000 lb, partition ${n}`).toBe(true);
	}
});

test('clock-change (DST) week through server procedure matches full-history oracle', async () => {
	const { userId, caller } = await makeUser('KG');
	// Relative DST-style 7-day window where day 3 shifts midnight by +1 hour (like US fall-back UTC-4 -> UTC-5)
	const base = new Date();
	base.setUTCHours(4, 0, 0, 0);
	base.setUTCDate(base.getUTCDate() - 6);
	const days: PersonalRecordsDay[] = Array.from({ length: 7 }, (_, i) => {
		const start = new Date(base.getTime() + i * 86400_000 + (i >= 3 ? 3600_000 : 0));
		const shifted = new Date(start.getTime() - (i >= 3 ? 5 : 4) * 3600_000);
		const key = `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`;
		return { key, start };
	});
	const from = days[0].start;
	const to = new Date(days[6].start.getTime() + 20 * 3600_000);

	const squat = await prisma.exercise.create({
		data: { userId, name: 'Squat', targetMuscleGroup: 'Quads' }
	});
	const priorAt = new Date(from.getTime() - 10 * 86400_000);
	const lateNightBeforeShift = new Date(days[1].start.getTime() + 23.5 * 3600_000); // 23:30 on day[1]

	for (const [at, load] of [
		[priorAt, 100],
		[lateNightBeforeShift, 110]
	] as const) {
		await prisma.workout.create({
			data: {
				userId,
				userBodyweight: 80,
				startedAt: at,
				endedAt: new Date(at.getTime() + 1800_000),
				workoutExercises: {
					create: [
						{
							exerciseIndex: 0,
							exerciseId: squat.id,
							name: squat.name,
							targetMuscleGroup: 'Quads',
							setType: 'Straight',
							repRangeStart: 5,
							repRangeEnd: 8,
							sets: { create: [{ setIndex: 0, reps: 5, load, RIR: 1, skipped: false }] }
						}
					]
				}
			}
		});
	}

	const input = { from, to, utcOffsetMinutes: 300, days };
	const actual = await caller.stats.personalRecords(input);
	const expected = await fullHistoryOracle(userId, input);
	expect(actual).toEqual(expected);
	expect(actual.rows[0]?.dayKey).toBe(days[1].key);
});

test('machine-level (LEVEL) exercises count 0 toward prior volume milestones while still counting toward prior rep milestones', async () => {
	// Case A: counting prior LEVEL main-set or mini-set load as volume would falsely cross 10,000 kg,
	// whereas omitting LEVEL reps would miss a real 1,000-rep milestone.
	{
		const { userId, caller } = await makeUser('KG');
		const { now, window, days, daysBeforeWindow, dayInWindow } = makeAnchorWindow();
		const queryInput = { from: window.from, to: window.to, utcOffsetMinutes: now.getTimezoneOffset(), days };

		const [priorRow, priorStack, winPress] = await Promise.all([
			prisma.exercise.create({ data: { userId, name: 'Prior row', targetMuscleGroup: 'Traps' } }),
			prisma.exercise.create({ data: { userId, name: 'Prior level stack', targetMuscleGroup: 'Traps' } }),
			prisma.exercise.create({ data: { userId, name: 'Window press', targetMuscleGroup: 'Chest' } })
		]);

		// Prior weighted workout: 9,000 kg volume (90 * 100 + 860 * 0), 950 reps
		const t1 = daysBeforeWindow(15);
		await prisma.workout.create({
			data: {
				userId,
				userBodyweight: 80,
				startedAt: t1,
				endedAt: new Date(t1.getTime() + 1200_000),
				workoutExercises: {
					create: [
						{
							exerciseIndex: 0,
							exerciseId: priorRow.id,
							name: priorRow.name,
							targetMuscleGroup: 'Traps',
							weightUnit: 'KG',
							setType: 'Straight',
							repRangeStart: 10,
							repRangeEnd: 100,
							sets: {
								create: [
									{ setIndex: 0, reps: 90, load: 100, RIR: 1, skipped: false },
									{ setIndex: 1, reps: 860, load: 0, RIR: 1, skipped: false }
								]
							}
						}
					]
				}
			}
		});

		// Prior LEVEL workout (not trained in window): 0 kg real volume, 40 real reps (20 main + 20 mini).
		// If main-set, mini-set, or both LEVEL loads were counted as kg (400, 400, or 800), prior volume would be
		// 9,400 or 9,800 (< 10,000) and adding 700 kg in the window would falsely cross 10,000!
		const t2 = daysBeforeWindow(10);
		await prisma.workout.create({
			data: {
				userId,
				userBodyweight: 80,
				startedAt: t2,
				endedAt: new Date(t2.getTime() + 1200_000),
				workoutExercises: {
					create: [
						{
							exerciseIndex: 0,
							exerciseId: priorStack.id,
							name: priorStack.name,
							targetMuscleGroup: 'Traps',
							weightUnit: 'LEVEL',
							setType: 'Drop',
							repRangeStart: 10,
							repRangeEnd: 20,
							sets: {
								create: [
									{
										setIndex: 0,
										reps: 20,
										load: 20,
										RIR: 0,
										skipped: false,
										miniSets: { create: [{ miniSetIndex: 0, reps: 20, load: 20, RIR: 0 }] }
									}
								]
							}
						}
					]
				}
			}
		});

		// In-window weighted workout: +700 kg (total 9,700 kg < 10,000) and +20 reps (total 1,010 reps >= 1,000)
		const tWin = dayInWindow(2);
		await prisma.workout.create({
			data: {
				userId,
				userBodyweight: 80,
				startedAt: tWin,
				endedAt: new Date(tWin.getTime() + 1200_000),
				workoutExercises: {
					create: [
						{
							exerciseIndex: 0,
							exerciseId: winPress.id,
							name: winPress.name,
							targetMuscleGroup: 'Chest',
							weightUnit: 'KG',
							setType: 'Straight',
							repRangeStart: 10,
							repRangeEnd: 20,
							sets: { create: [{ setIndex: 0, reps: 20, load: 35, RIR: 1, skipped: false }] }
						}
					]
				}
			}
		});

		const actual = await caller.stats.personalRecords(queryInput);
		const expected = await fullHistoryOracle(userId, queryInput);
		expect(actual).toEqual(expected);
		expect(actual.rows.some((r) => r.kind === 'milestone' && r.milestoneType === 'volume')).toBe(false);
		expect(actual.rows.some((r) => r.kind === 'milestone' && r.milestoneType === 'reps')).toBe(true);
	}

	// Case B: counting prior LEVEL load as volume (2,000) would push prior volume above 10,000 (11,000)
	// BEFORE the window and miss a real 9,000 -> 10,500 kg crossing inside the window.
	{
		const { userId, caller } = await makeUser('KG');
		const { now, window, days, daysBeforeWindow, dayInWindow } = makeAnchorWindow();
		const queryInput = { from: window.from, to: window.to, utcOffsetMinutes: now.getTimezoneOffset(), days };

		const [priorRow, priorStack, winPress] = await Promise.all([
			prisma.exercise.create({ data: { userId, name: 'Prior row B', targetMuscleGroup: 'Traps' } }),
			prisma.exercise.create({ data: { userId, name: 'Prior level stack B', targetMuscleGroup: 'Traps' } }),
			prisma.exercise.create({ data: { userId, name: 'Window press B', targetMuscleGroup: 'Chest' } })
		]);

		const t1 = daysBeforeWindow(14);
		await prisma.workout.create({
			data: {
				userId,
				userBodyweight: 80,
				startedAt: t1,
				endedAt: new Date(t1.getTime() + 1200_000),
				workoutExercises: {
					create: [
						{
							exerciseIndex: 0,
							exerciseId: priorRow.id,
							name: priorRow.name,
							targetMuscleGroup: 'Traps',
							weightUnit: 'KG',
							setType: 'Straight',
							repRangeStart: 10,
							repRangeEnd: 100,
							sets: { create: [{ setIndex: 0, reps: 90, load: 100, RIR: 1, skipped: false }] }
						}
					]
				}
			}
		});

		const t2 = daysBeforeWindow(9);
		await prisma.workout.create({
			data: {
				userId,
				userBodyweight: 80,
				startedAt: t2,
				endedAt: new Date(t2.getTime() + 1200_000),
				workoutExercises: {
					create: [
						{
							exerciseIndex: 0,
							exerciseId: priorStack.id,
							name: priorStack.name,
							targetMuscleGroup: 'Traps',
							weightUnit: 'LEVEL',
							setType: 'Straight',
							repRangeStart: 10,
							repRangeEnd: 100,
							sets: { create: [{ setIndex: 0, reps: 100, load: 20, RIR: 0, skipped: false }] }
						}
					]
				}
			}
		});

		const tWin = dayInWindow(3);
		await prisma.workout.create({
			data: {
				userId,
				userBodyweight: 80,
				startedAt: tWin,
				endedAt: new Date(tWin.getTime() + 1200_000),
				workoutExercises: {
					create: [
						{
							exerciseIndex: 0,
							exerciseId: winPress.id,
							name: winPress.name,
							targetMuscleGroup: 'Chest',
							weightUnit: 'KG',
							setType: 'Straight',
							repRangeStart: 10,
							repRangeEnd: 30,
							sets: { create: [{ setIndex: 0, reps: 30, load: 50, RIR: 1, skipped: false }] }
						}
					]
				}
			}
		});

		const actual = await caller.stats.personalRecords(queryInput);
		const expected = await fullHistoryOracle(userId, queryInput);
		expect(actual).toEqual(expected);
		expect(actual.rows.some((r) => r.kind === 'milestone' && r.milestoneType === 'volume')).toBe(true);
	}
});
