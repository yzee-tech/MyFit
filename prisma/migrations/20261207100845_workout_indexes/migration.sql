-- CreateIndex
CREATE INDEX "Workout_userId_startedAt_idx" ON "Workout"("userId", "startedAt");

-- CreateIndex
CREATE INDEX "WorkoutExercise_workoutId_idx" ON "WorkoutExercise"("workoutId");

-- CreateIndex
CREATE INDEX "WorkoutExerciseMiniSet_workoutExerciseSetId_idx" ON "WorkoutExerciseMiniSet"("workoutExerciseSetId");

-- CreateIndex
CREATE INDEX "WorkoutExerciseSet_workoutExerciseId_idx" ON "WorkoutExerciseSet"("workoutExerciseId");
