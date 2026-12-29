# Changelog

What changed in MyFit, newest first.

## 2026-12-21: Live personal record medals and alerts during workouts

### Added

- While logging a new workout, beating a personal record shows a crisp gold medal next to the winning set (for **1RM**, **Weight**, **Set Volume**, **Distance**, and **Duration**) or on the exercise header (for **Session Volume** and **Session Reps**), along with a compact **New PR** pill next to the exercise name once per record type per workout.
- Tap any medal to peek at the new record and previous best, and on the **Overview** screen before saving, tap **Show** on the compact new-records summary to review what would count on **Profile** and **Dashboard** once saved (with a non-blocking retry notice when offline or paused while an earlier queued workout for the same exercise is waiting or needs action).

### Changed

- If you log the same exercise again later on the very first day you ever did it and beat your earlier workout, that later improvement now counts as a personal record on the **Dashboard**, **Profile**, and live during workouts. Earlier workouts saved today count toward the live baseline as well, distance records compare and display with matching precision (down to single metres in `km` / `mi`), and editing a past workout stays quiet with no live medals or alerts.
- Set loads are now capped at `10,000 kg` (`22,046 lb`, or level `10,000` for level machines) on entry and save (including edits of past workouts), with a clear message naming the set and unit. **1RM** personal records are capped at `50` effective reps (`reps + RIR`), leaving warm-ups and training suggestions unchanged, and Profile milestones and personal-record calculations are guarded so extreme historical totals or rep counts stay fast and never show `∞`.

## 2026-12-18: Profile now shows lifetime totals, milestones, and personal records

### Added

- Below the activity graph, Profile now shows a compact **Milestones** card with the latest earned medal and next target for **Workouts**, **Total volume**, and **Total reps**, plus **Personal records** grouped into collapsible muscle categories (open by default) with archived badges and links to each exercise's **Stats** page.

### Changed

- Profile summary cards now show **Workouts**, **Total volume** (in your home unit), and **Total reps** from the same records calculation as your milestones, and future-dated workouts no longer appear on the activity graph.

## 2026-12-17: the two test jobs rebalanced again

### Tests

- No change you can see in the app. The workout tests got faster (they now set up their routines without clicking
  through the wizard), so the second test job finished minutes before the first. The test files starting with o move
  back to the second job, which evens the two out again.

## 2026-12-17: workout tests no longer fail around midnight or a clock change

### Tests

- No change you can see in the app. Several workout tests checked the right thing at the wrong time: one counted 10
  days as 240 hours, which is 9 or 11 calendar days around a daylight-saving change, and others looked for a
  just-saved workout under the clock's date, or expected its routine to say "Done today", which is the next day if the
  run passes midnight in between. They now use the workout's own date and count calendar days, as the app does.

## 2026-12-17: faster setup in more tests

### Tests

- No change you can see in the app. Tests in six more files (dashboard, stats, exercises, My routines, app updates and
  block weeks) that need the usual routines and a started block now create them through the server instead of
  clicking through the block wizard, as the workout tests already do. The wizard is still tested, and so is the check
  that both ways give the same setup.

## 2026-12-17: faster setup in the workout tests

### Tests

- No change you can see in the app. 29 workout tests that need the usual routines and a started block now create them
  through the server instead of clicking through the block wizard, which other tests still cover. That saves about
  1.5 seconds per test. A check that both ways give the same setup was already in place.

## 2026-12-17: the two test jobs take about the same time again

### Tests

- No change you can see in the app. The browser tests run as two parallel jobs, and a run waits for the slower one.
  Recent tests had made the second job take 6.7 to 9.3 minutes against the first's 4.8 to 5.0. The test files
  starting with o and p now run in the first job, so both take about 6 minutes (measured on two runs), and a full run
  is about 2 minutes faster on average.
- A Workouts-list test no longer fails in the first 10 minutes after midnight: its workout, done "a few minutes ago",
  now stays on today's date.

## 2026-12-16: the "Saved on this phone" screen says when a kept workout was refused or waits for sign-in

### Changed

- If a workout kept on your phone is refused by the server when it's sent (for example, its date is more than an hour
  ahead), its screen now says **Couldn't be sent**, with the server's reason. For a date problem, it says to fix the
  date and time from your Workouts list. It no longer says the workout will be sent when you're back online, and it
  no longer offers Send now, which would be refused again.
- A workout kept because your sign-in expired now says **Waiting for sign-in**, with a Sign in button that brings you
  back to the screen, where MyFit retries it. It's no longer told it will be sent when you're back online, or to be
  fixed or discarded. While nothing is ready to send, neither the screen nor the bar at the bottom offers Send now.
- Reloaded or reopened, that screen no longer knows which workout it was, so it shows what is waiting on the phone for
  your account: how many will be sent by themselves (with Send now), how many wait for sign-in (with Sign in), and how
  many need fixing or discarding on the Workouts list. It follows the list as it changes.

## 2026-12-16: the "Saved on this phone" screen no longer says "sent" for a discarded workout

### Changed

- After a workout is kept on your phone, its screen says **Workout sent** only when the server confirmed it: from this
  tab's own send, or, if it was sent or removed elsewhere (another tab, signing out), by checking your account.
  Otherwise it says **No longer on this phone** and to check your Workouts list: a workout not found yet may still be
  on its way from another tab, so the screen never says it wasn't sent.

## 2026-12-15: honest length preview and send message when fixing a workout's time

### Changed

- After a new workout's start time is fixed, its summary now says **Tracked duration**, with a note: Save uses the
  server's clock, so the saved duration may be shorter, and a start still ahead of the server's clock saves as 0 minutes.
  Once you change the time, the refusal shown above it is marked as the last save's error, not as still applying.
- After **Fix date and time** on a workout kept on your phone, **Workout sent** only shows when the server confirmed
  that workout. If the correction is kept but the workout couldn't be sent yet, it says **Saved on this phone. Not sent
  yet.** If the workout left the phone's list without being confirmed (for example, discarded in another tab), it says
  so instead of claiming either.

## 2026-12-15: workouts can't be saved with a time in the future

### Changed

- A workout can no longer be saved with a start time more than an hour from now, or, when you edit a past workout,
  an end time more than an hour from now. This catches a wrong date or a phone clock set hours ahead; a clock a little
  fast still saves. Workouts already saved are not changed.
- When **Save** is refused for this, the message says which time to fix, and the date and start time open right there
  to correct before you save again. The date panel now says so as soon as you pick such a time.
- A workout saved with no connection and later refused for its time stays on your phone with the reason, and a new
  **Fix date and time** button lets you correct it and send it again. Its length stays exactly as it was unless you
  change it. **Retry** alone would send the same time.

## 2026-12-15: a steadier automated check of the New exercise form

### Changed

- No change you can see in the app. An automated check of the **New exercise** form, which measures where the note
  sits while the form slides open, now reads all its positions at one moment, so it no longer fails now and then on a
  slow test machine.

## 2026-12-15: compact muscle lists on Start workout routine cards

### Changed

- Routine cards on **Start workout** now list their muscle groups on a single muted line until selected, then expand to
  show the full list when picked (wrapping long custom muscle names without widening the card on a phone).

## 2026-12-15: groundwork for your records on the Profile

### Added

- A new server query that collects every exercise's current personal records, grouped by muscle group, with your lifetime
  totals and milestones. Nothing changes on screen yet: the Profile page will show them in a following update.

## 2026-12-13: inline workout start controls, Blank workout at the top, and clearer overdue block labels

### Changed

- On the **Start workout** screen (renamed from **Start**), **Blank workout** now sits at the top of the routine list,
  and picking **Blank workout** or any routine opens **Counts toward progression** and **Next** right inside that card
  (along with **This gym uses** and **Weights here** for **Blank workout** and `"Ask each time"` routines, with
  **Weights here** always shown).
- When **Next** is disabled because bodyweight hasn't been entered yet, a line under the button now says **Add your
  bodyweight to continue**.
- Blocks that have run past their planned length now say **Block past its planned schedule** (instead of **Past its
  planned weeks**) on **Start workout**, the Dashboard, and the mesocycle's **Basics** tab.

## 2026-12-09: the activity graph opens on your latest weeks

### Changed

- The activity graph on your Profile now opens on your latest weeks on a phone, instead of on the oldest ones. Scroll or
  swipe, or tap **Earlier weeks** and **Later weeks**, to see the rest of the last year. The page itself no longer
  needs to scroll sideways.
- Days without a workout in the activity graph are now easier to see, especially in dark mode.

## 2026-12-07: faster personal records query for long workout histories

### Changed

- On the dashboard, **Personal records · past 7 days** now loads older exercise history only for the exercises you
  trained in the past 7 days and sums earlier lifetime workout, volume, and rep totals in the database instead of
  transferring every past workout row, reducing load time and data transfer on long workout histories for people who
  rotate across many exercises.
- Cumulative lifetime volume is now rounded to 2 decimal places in your home weight unit before checking volume
  milestones, so pound totals converted from kilograms never land a tiny fraction below an exact threshold.

## 2026-12-07: database indexes on workouts and sets

### Changed

- Added database indexes linking each person's workouts, exercises, sets, and mini-sets so loading a small workout
  history or deleting workouts no longer scans everyone else's rows.

## 2026-12-06: dashboard card with no mesocycle running

### Changed

- On the dashboard card shown when no mesocycle is running, **Go to mesocycles** and **Start workout** now sit side by
  side in one row, which makes the card shorter. On a very narrow phone they stack again instead of cutting the labels.
- The card's text is clearer: it now reads "N routines available in "My routines"", and "Choose a routine or start a
  blank workout. All target recommendations follow your past workouts. A mesocycle adds a weekly effort plan and
  deloads."

## 2026-12-05: personal records card on the dashboard

### Added

- A new **Personal records · past 7 days** card appears right under **This week** on the dashboard whenever you set a
  new personal best or cross a lifetime milestone in the rolling past 7 days (and stays completely hidden when there are
  none).
- Tracks 8 record types across existing workout history with no database changes: **PR 1RM**, **PR Weight**, **PR Set
  Volume**, **PR Session Volume**, **PR Session Reps** (including reps-only, machine-level, and assisted exercises),
  **PR Distance** (single interval), **PR Duration** (single interval on time-only exercises), and **Workout / Total
  Volume / Total Reps Milestones**.
- Records set on the same exercise on the same day combine into a single row, while beating a record again later in the
  same week adds a new row against your running best. Shows the 3 newest rows by default with a **Show all N records**
  toggle, caches the last result on the phone for instant display with a quiet background refresh, and links exercise
  rows to **Stats** and milestone rows to the workout that crossed the threshold.
- The date shown for a previous best is worked out on your phone from the exact time of that workout, so it
  always matches your local day.

### Fixed

- If two of the card's background refreshes overlap, only the newest answer is shown and saved, so the card can't
  briefly flip back to older records.

## 2026-12-03: exercise forms keep Save in view and stay open until you close them

### Changed

- On every exercise form sheet (Duplicate, Edit, New exercise on the Exercises page, New exercise in Quick add, and
  New exercise in the routine editor), both Save / Create and Discard / Cancel stay pinned at the bottom on phone and
  desktop so you don't have to scroll the whole form to reach them.
- Swiping down, tapping outside, or pressing Escape no longer closes those exercise forms by accident and drops what
  you typed; use Discard / Cancel (or Close on desktop) to leave.
- Non-dismissible dialogs (including Terms of Service) now also stay open on desktop when you press Escape or click
  outside, matching phone.
- Duplicate exercise now shows `<original name> (2)` as the grey placeholder hint in the empty Name box.

### Fixed

- On touchscreens, tapping **Create exercise** inside **Add exercises → + New exercise** during a workout now saves
  the exercise reliably instead of being cancelled by the sheet behind it.

## 2026-12-03: duplicate an exercise

### Added

- An exercise's menu has a new "Duplicate" item, between Edit and Merge into. It opens the exercise form with every
  setting copied (muscle group, secondary muscles, how it's measured, machine weights or levels, reps only,
  bodyweight share and note) and the name blank. Type a new name and tap Save to get the copy; Discard closes the
  form and makes nothing. The history and routines stay with the original, so the copy starts clean, and, having no
  workouts yet, can be measured differently from the original.

## 2026-12-03: long exercise names wrap instead of clipping

### Changed

- Long exercise names now wrap cleanly instead of being cut off with an ellipsis on the Exercise detail page
  (slightly smaller heading so multi-line names stay compact), the Stats progression chart header, live workout
  exercise cards, the Quick add sheet, past workout / History cards, and routine / block editor cards.
- On the live workout page, a long routine name no longer squeezes the reorder, compare and add buttons off the
  edge of the screen: they move to their own row under the title.

## 2026-11-30: your custom muscle groups are suggested

### Added

- Picking Custom as an exercise's muscle group now shows the custom group names you already use as buttons under
  the "Custom muscle group" box. Tap one to fill the box instead of typing it again. They're listed most used
  first, then alphabetically, at most 8, and they narrow as you type ("tva" still offers "TVA"; once the box holds
  exactly a name, that name isn't offered again). It works the same on the Exercises page, in an exercise's own
  Edit dialog, in Quick add's New exercise and in a routine's New exercise.
- Every spelling you've used is offered as you entered it: "TVA" and "Tva" are two groups in the stats, so both
  show. Nothing is merged or renamed, and what you type is never changed. Names that only a removed exercise
  uses aren't offered.

## 2026-11-29: the week strip no longer guards against blocked storage

### Removed

- The dashboard's week strip reads the phone's storage directly again, without the extra check for a phone that
  blocks storage, and the test for that check is gone. Nothing changes on a phone where storage works.

## 2026-11-29: the dashboard's week checks show at once

### Changed

- The dashboard's "This week" strip keeps the week's checkmarks on the phone and shows them as soon as the
  dashboard opens, instead of opening with empty circles every time. It still asks the server as early as the
  strip appears and corrects the checks when the answer arrives, so they can be a moment out of date first. A
  database that was asleep can still take a few seconds to answer; the saved checks simply show meanwhile. The
  save is per account and per week, so another account's or last week's checks never show, and an app update
  clears it, which means one ordinary load.
- A check never shows on a day after today: a remembered or wrongly dated workout later in the week shows the
  dimmed date instead of a check until the day comes.

## 2026-11-28: a lighter first launch, and more time for a sleeping database

### Changed

- Opening the app while signed in goes to the dashboard without first loading the start page's data: the visit now
  costs only the sign-in lookup (2 database reads instead of 5). Opening "/" with `?forceView`, signed out, or any
  other page works as before.
- The installed app now starts on the dashboard.
- The app waits up to 8 seconds (it was 5) for the database to connect, which gives a database that was asleep time to
  wake. The sign-in lookup shares the app's one database client, so it waits the same.
- The service worker gives a slow page load 10 seconds (it was 5) before it shows the offline page. It reaches people
  after they accept the update prompt.

This lowers the risk of an error page on the first launch on a slow connection. It does not wake a sleeping database
faster, and the cause of the error someone saw has not been confirmed.

## 2026-11-28: fixes from the Gemini bug audit

### Fixed

- Routines: a file the app exported can be imported again (it failed with "Unrecognized key(s) in object:
  'exerciseId'"). A file that isn't a list of routines now says so. An exercise that appears twice in a routine (an
  import, Save as routine, or a saved list) is renamed "Name (2)", "(3)"... instead of crashing the routine editor.
- Save as routine: sets skipped in the workout aren't counted, an exercise done in the other unit than most of the
  workout keeps its unit, a weight set deleted since the workout isn't linked, and an exercise that was in the workout twice
  is kept as two exercises ("Name (2)"), so renaming one doesn't rename the other.
- Profile: the workout graph puts each workout on its own day (late evening workouts moved to the next day west of
  UTC), reaches its first week, and its cells are single buttons. The Sets count leaves out skipped sets.
- Workouts: a workout sent from "Saved on this phone" while the list is open shows in the list and the calendar at
  once, without a reload.
- Mini-sets added, typed in or removed during a workout are kept on the phone: a reload no longer loses them or brings
  back a removed one. A drop set of a reps-only exercise has no load box in its mini-sets.
- Swapping an exercise for a reps-only one (⋯ → Edit), or adding one with no connection, no longer leaves a load box;
  replacing an exercise in a past workout with a machine in pounds moves the loads to pounds, and replacing a reps-only
  or levels exercise with one shows the machine's unit instead of the session's.
- Compare, the reps hint and the stats' relative overload no longer show -46,009% or Infinity% (0 kg against a weight,
  help counted without bodyweight): they show nothing. Loads in pounds go through the formula in kg. The stats chart
  starts each set at the first session that had it, and skipped sets leave a gap.
- The workout comparison chart doesn't count skipped sets.
- Block stats: muscles are named as elsewhere ("Front delts", a custom group as typed, e.g. "TVA"), and a muscle with no
  set done isn't "the fewest sets". The Stats page keeps "TVA" as typed too.
- Warm up isn't offered for assisted machines (their weights are help).
- A chart with no sessions says "No sessions to chart" instead of "Fetching performances" for ever.
- Exercises, My routines and one exercise's page say so, with Retry, when they can't load (they stayed grey).
- The install button is used once instead of failing on a second tap.

## 2026-11-28: clearer reorder and Compare buttons

### Changed

- The reorder button now shows up/down arrows (it was two crossing arrows), and the Compare button shows a rising
  line (it was a pair of scales). The same reorder button is used when editing a routine.
- While reordering or comparing, the button turns into a tick in a blue ring instead of a pencil: tap the tick to
  leave the mode. Nothing else about reordering or comparing changed.
- Screen readers now hear whether reordering and Compare are on or off on the workout screen.

## 2026-11-28: the browser tests run in two parallel jobs

### Tests

- The Playwright suite now runs as two parallel CI shards (about half the test time each, on separate runners with
  separate databases), so a full run is faster. Which test files each shard runs is in `tests/diagnostics/shards.txt`. The check pull requests must pass is still called
  `playwright_tests`: it passes only when both shards pass.
- Before the long run, each shard checks that the shards together run every test exactly once, so a split that
  drops or doubles a test (for example a new test folder in no shard) fails within about a minute.
- Each shard uploads its own evidence (`playwright-safe-evidence-1`, `-2`) and lists its retried tests in its own
  job summary. No test, timeout, retry rule or fail-on-flaky setting changed.

## 2026-11-27: offline fallback, progression, outbox and routine fixes

### Fixed

- The offline page now shows only for page navigations, and requests to other sites are no longer intercepted or cached by the service worker.
- Skipped sets in past workouts no longer stall rep progression or skew average drop-off calculations.
- A discarded offline workout can no longer reappear in the outbox when another tab saves.
- Archived exercises are restored automatically when added to a routine or when a routine is created from a workout.
- Unreadable routine draft backups are kept on the device across app updates.

## 2026-11-27: "Whole body" is now "Full body"

### Changed

- The Whole body muscle group reads "Full body" everywhere it shows: pickers, exercise pages, badges,
  the Stats page and the charts. Nothing stored changed - past workouts, stats and exports keep their
  data; only the shown name is new.
- A custom muscle group may not be called "Full body" either, in any capitals or spacing, since it
  would read the same as the built-in one. "Whole body" stays refused too.
- A custom muscle typed "Whole body" before names were checked now shows as its own Stats line
  instead of sharing the built-in one's.

## 2026-11-22: updating the app can no longer lose a workout in progress

### Fixed

- "Update app" no longer clears all of the phone's storage and rewrites the kept entries one by one: a
  failed write midway through used to lose the workout in progress, the routine being edited and the
  workouts still waiting to be sent. It now removes only what isn't kept and never touches the kept keys.
- If the cleanup itself fails, the update aborts with a message saying nothing was lost, instead of leaving
  the dialog stuck on its spinner.

## 2026-11-21: return to the exercise list without the keyboard

### Changed

- Returning from New exercise in a workout focuses the exercise list instead of the search box,
  without changing the search, filters or ticked exercises. Search controls cannot receive even brief
  focus while returning from the form. The new exercise stays ticked.
- The exercise selector ignores outside interactions from the nested New exercise form and its menus,
  so choosing a muscle group on a phone does not close the selector behind the form.

### Tests

- The routine-edit test derives its done-status label from the saved workout date in the browser's timezone,
  with the display clock fixed during the check, so a run crossing midnight does not assume "today".

- The interrupted-workout-start test disables service workers only for its own browser context and
  holds only the exercises page's navigation-data request, rather than all navigation/API requests. It checks
  that no service worker controls the page, preserving the incomplete-load and restart assertions
  without a race with the PWA network handler. CI's fail-on-flaky policy is unchanged.

- Combined the failed-save/retry and successful-return focus checks at each viewport width, and
  combined filter ordering with restarted-block selection. The suite now collects 637 tests instead of 640.
- Shortened the active-block blank-workout test to its opt-out checks, kept panel navigation and
  resume-start checks in one journey, and seeded the routine-edit test's prior workout through the save API.
  Generic workout-save details, all panel screens, clock/nudge/last-tick checks and filter assertions remain covered.
- Added phone-width and desktop coverage for creating, cancelling, picking an existing exercise,
  keeping earlier ticks and search, clearing search, and retrying a failed save.

## 2026-11-14: steadier workout tests

### Tests

- Quick add retries each checkbox click until the tick lands (checking first so a landed tick isn't
  toggled back off), and afterwards checks that only the requested exercises are ticked, naming any
  stray row. The exact Add count check is unchanged.
- The 390px layout check waits for the resize to take effect, then retries the whole measurement,
  re-querying every tick box and remove button on each attempt and naming the element in any failure.
  The width, overflow and required-element assertions are unchanged.
- The nine places that tapped "Pick an exercise" directly now use the retry-hardened picker helpers:
  pickExercise where the test simply picks an exercise, and the new openExercisePicker where the test
  goes on to check search, the clear button or the keyboard itself. What each test checks is unchanged.
- The quick-add sheet test waits for the sheet's open focus before pressing Escape: the dialog acts on
  Escape only once it lands inside it, so a press during the open could be ignored.
- The workout-panel test waits for the switched routine's exercises to load before leaving the workout:
  leaving earlier catches the workout before it has begun, when the panel is deliberately hidden.
- The warm-up sheet tests wait for the sheet's open focus before pressing Escape: the same timing hole
  as the quick-add sheet had, where a press during the open could be ignored.
- A drift guard test builds the template and block through the real wizard and through the seed helper
  and checks the saved settings match, so the helper can't quietly drift from the wizard's defaults.
- The two slowest workout tests (the ask-each-time units test and the add-and-remove-sets test) seed
  their routines and block through the same server calls the screens make, instead of spending their
  time budget clicking through the template and block setup. What each test checks is unchanged.
- No app behavior, timeout limit or retry policy changed; fail-on-flaky stays on. The only CI change is
  a run summary listing the tests that needed a retry, so flakes are visible without opening logs; it
  collects nothing new. It runs only when the failure-evidence privacy validation succeeded, and every
  record is re-validated with the same strict validator before anything is rendered.

## 2026-11-13: a workout saved with no signal is sent when you're back online

### Added

- **Saving a workout with no signal no longer fails.** If the workout can't be sent (no connection, a slow or
  failing server, or a sign-in that has lapsed), it is kept on the phone and the finish page says "Saved on this
  phone". It is sent by itself while MyFit is open: when the app opens, when the connection returns, when you
  come back to the app, every minute, and before you start your next workout (if it still can't be sent, you are
  told and can start anyway, but today's suggestions won't include it).
- **Each workout is saved once.** A workout sent twice (for instance when the answer got lost on the way back)
  is saved once. Its length is the one it had when you pressed Save, not the time it was finally sent.
- **The Workouts list shows what is waiting.** A workout not yet sent is at the top with "Not sent yet" and
  Send now; a bar at the bottom of other screens says how many are waiting. One the server refuses is marked
  "Couldn't be sent" with the reason and **Retry**, **Discard** (asks first) and **Copy details** (a readable
  summary to retype by hand).
- If the block a waiting workout belonged to was deleted meanwhile, it is saved as an ordinary workout and you
  are told. Signing out with workouts waiting asks first, because signing out clears what is stored on the phone.

### Changed

- A save made while you are signed out (or after the sign-in lapsed) now answers "not signed in" instead of a
  server error.

### Fixed

- **"Update app" no longer deletes workouts waiting to be sent.** Updating clears what is stored on the phone but
  now keeps the waiting workouts (and their backups).
- **Reloading the "Saved on this phone" page no longer shows a blank screen.** It says the workout is kept on the
  phone (or, with nothing waiting, that there is no workout here, with a button back to the Workouts page).
- **Copy details shows each exercise's own unit**: kg, lb, or "level 8" for a machine's level (it printed every
  load as kg).

### Limits

- A waiting workout lives only on that phone: clearing the browser's data or removing the app before it is sent
  loses it. Nothing is sent while MyFit is closed. Starting a workout, or reopening the app, with no signal
  still needs a connection.

## 2026-11-13: a locked measure shows just its fixed type

### Changed

- On an exercise's form, once the exercise has workouts, "How it's measured" shows just its fixed type
  ("Reps", "Time" or "Distance") instead of the greyed-out choices, and the explanation under it runs the
  full width, under the whole row, in every state. The distance unit can still be changed, as before.

## 2026-11-12: secondary muscles and a Whole body muscle group

### Added

- **An exercise can have up to two secondary muscle groups.** On the exercise's form, "Muscle group" is now
  "Primary muscle group", and under it "Secondary muscle group(s)" takes up to two other muscles (bench press:
  chest, with triceps and front delts). Each set counts as a full set for the primary muscle group and half a
  set for each secondary one, on Stats (per muscle and on the radar), in a block's most and least trained
  muscles, and in the sets-per-muscle charts. Changing them on an exercise recounts its past workouts. Exercises
  have none until you add them, the built-in ones included.
- **Whole body is a muscle group**, for exercises like burpees that are no one muscle. Its sets show on their
  own "Whole body" line, and count half a set for each of the six body areas on the Stats radar; no single
  muscle's count changes. A block's best, worst, most and least trained muscles leave it out.
- The CSV export has a new last column, `secondaryMuscleGroups` (e.g. `Triceps|FrontDelts`); the JSON export
  lists them on each exercise.

### Changed

- Counts of sets per muscle can end in a half (7.5). The Sets total on Stats still counts whole sets done, so
  the radar's areas can add up to more than it.
- A custom muscle group can no longer be named like one to pick from ("Whole body", "chest"): pick that one
  instead.

### Fixed

- Leaving a workout in the moment after starting it, before its exercises had loaded, made the app say "A
  workout saved on this device couldn't be opened" and set it aside as a backup. Nothing was damaged: the
  workout had no exercises yet. It is no longer reported, and Log workout starts it again.

## 2026-11-11: fixes from a second code review

### Fixed

- **A sign-in link could send someone to another website.** The page to go to after signing in is only ever a
  page of MyFit, but an address with a tab or a line break hidden in it got past the check and was read by the
  browser as another site. Such addresses go to the dashboard now.
- Straight and myo-rep sets go up in weight together, and only set 1 past the top of its rep range raises them:
  a later set doing more reps than set 1 no longer goes up by itself (60, 62.5, 62.5 kg). A set skipped in an
  old workout no longer stops the others going up.
- A block's most and least trained muscles count the sets done: an old workout's skipped sets are left out, as
  on Stats.
- Saving a workout with no connection says "Couldn't save the workout, check your connection and try again"
  (it showed the browser's "Failed to fetch", or nothing for other failures). The workout stays to save again.

## 2026-11-10: easier sessions that are really easier, and fixes from a full code review

### Changed

- **Suggestions never turn spare reps into a set to failure.** A set at the bottom of its rep range that still
  had reps in reserve was suggested with more reps at 0 in reserve, in a welcome back session as in a normal
  week (10 × 60 kg with 2 in reserve became 12 × 60 kg to failure). The reserve is kept now.
- **Welcome back can lower the weight.** When taking a rep off would leave the rep range, the weight comes down
  a step instead and the reps stay in the range (10 × 60 kg with 2 in reserve becomes 10 × 57.5 kg with 4).
  With no lighter weight (bodyweight only, the gym's lightest), the reps go under the range. The welcome back
  cards say "easier than last time" rather than "repeat your last numbers".
- **A normal week after falling short of the range gets a lighter weight** at the week's planned effort, not
  the same weight to failure (8 × 60 kg with 3 in reserve becomes 11 × 57.5 kg with 3). Straight and myo-rep
  sets move together, and only set 1 falling short lowers them: later sets fading under the range keep the
  weight. Independent, down, drop and top/back-off sets each go by their own reps.
- **A deload never suggests zero or negative reps.** It still keeps the weight and takes reps off; a set already
  out of reps keeps them at a lighter weight (3 × 140 kg to failure becomes 3 × 127.5 kg with 4 in reserve,
  where it was -1 reps).
- A session lowers a weight by a tenth at most (always by one step at least), and never suggests more than
  could be done last time.
- Workout cards show the date as "Oct 16", with the year for another year ("Oct 16, 2025").
- The list of mesocycles is in order: blocks not started yet, then the latest started first (it was in no order).

### Fixed

- Picking a day (or filters) on Workouts while the list was still loading mixed the two lists. The same in the
  mesocycle search and when another exercise's History was opened. A late answer is dropped now.
- Text typed in the mesocycle search box but not submitted filtered the rest of the list as it loaded.
- Compare (and the volume chart after a workout) used one earlier bodyweight for every exercise: each exercise
  now uses the bodyweight of the day it was last done.
- A down set's suggested weight was rounded down to 5 kg steps; it uses the exercise's step, 2.5 kg or 5 lb
  without one.
- A list or the Stats overview whose request failed kept loading for ever: it says so, with Retry.
- Routine edits saved on the phone that can't be read are set aside with a note instead of breaking the editor,
  and a Workouts link with a broken block filter shows every workout instead of an error.
- Deleting a workout or a block that is already gone says "not found" instead of a server error, and a workout
  whose exercises, sets and mini-sets don't line up is refused instead of saved wrongly.
- The docs no longer say deload is coming soon.

## 2026-11-07: Quick add test guards, safe failure evidence and database-only previews

### Tests

- Quick add checks each requested checkbox, the exact Add count, and each resulting exercise menu. A missed
  selection now fails in the helper instead of allowing a later missing-exercise failure. No app behavior or
  timeout changed; the earlier intermittent cardio failure's cause is still unconfirmed.
- A browser-backed helper contract covers normal Run/Bike selection and a deliberately ignored Run click.
- CI saves a small validated record for every test attempt (about one per test, kept 7 days) and the
  original failed attempt's full evidence: an action-only Trace Viewer timeline and fixed selection/picker
  state, including step timings. Only validated records are uploaded, never raw traces, DOM, network,
  login/session data, screenshots or videos. A runner failure/retry smoke checks retention and the
  fail-on-flaky exit.

### Deployment

- Automatic previews are limited to database schema or migration changes. Ordinary app, test and docs changes
  skip previews; production deployments and the existing CI jobs are unchanged. The trusted preview workflow
  needs its approved Vercel deployment secret and post-merge activation checks before it is operational.

## 2026-11-06: one editor for a block's weeks, and a block pauses itself when its plan is over

### Changed

- **Edit and Extend are one page.** Edit on a block (or Extend, when it has run all its weeks) opens one page: the
  name, a row for each week, and the progression settings, with Cancel and Save. There are no Basics and Progression
  steps, no duration box and no "Use suggested" when you edit a block. **+ Add week** adds one week like the last one
  (a Deload copies as a Deload) and never touches the others; the bin removes a week that is still ahead (never the
  last one left). A block can have up to 52 weeks; a new block still starts at 20 at the most, and a block longer than
  20 is never cut short. New and Clone work as before.
- **Save goes back to the list of mesocycles.** On a block past its planned weeks the button that ends it reads
  **Finish block** (it said Stop).
- **Your changes wait for Save.** Cancel throws all of them away: nothing is saved, and they are not there when you
  open the block again, in New, or in another block. If Save fails (no connection, a refusal, an error) you stay on the
  page with everything you changed and can try again.
- **Weeks that are done or in progress are locked.** On a running block the weeks up to and including the current one
  can't be changed or removed; the weeks ahead can. If the week turns while you are editing, Save says which weeks are
  locked now and keeps your changes; **Restore** puts a locked week back. A finished block can't be edited (Clone
  still works).

### Added

- **A block pauses itself when its plan is over.** Once a block has run all its planned weeks it is paused at the
  moment its plan ended, not when you next open the app, and it is never finished for you. A block left for weeks does
  not count weeks that are not in its plan: it stays at "Past its planned weeks", with Extend and Finish block.
- **Extend, then Resume.** Adding weeks and saving does not resume the block: Resume is its own step, and it waits
  until the block has another week to go on into. Finish block ends it and closes the pause.
- A workout that is saved is written together with its place in the block in one step, so a block can't be finished
  or changed between the two.
- A workout you start after the plan ended is an ordinary workout, not part of the block. One you started before it
  and save later keeps its place.

### Fixed

- **"Force RIR matching" now toggles its own switch.** Its label pointed at "Take last set to failure", so tapping
  the label changed the other one.
- **A screen that is out of date can no longer start or finish a block again.** Start and Finish now check the block
  itself, not what the screen showed: a Start from a screen that saw the block unused, after it was started or even
  finished on another device, and a repeated or old Finish, are refused with "changed on another device". A finished
  block keeps its dates and no longer takes back My routines.
- **A workout belongs to a block only if it began inside it.** One that began before the block started, at or after it
  was finished, or (for a block finished before it was paused where its plan ended) after the place its plan ended, is
  an ordinary workout. One that began before the block was finished and is saved later still belongs to it. Editing the
  start of a workout that is already in a block keeps its place in the block, as before.
- **Finish is offered only once the page knows the block's real state.** A block past its plan is paused by a request
  the page sends when it opens. Until the answer was on the screen, Finish was already on offer, and a quick tap named
  "no pause" while one existed and was refused as "changed on another device". On the start page and on the block
  page, Finish now waits for that answer to be read and shown (also when another request had already made the pause),
  and if it can't be read the page says so and offers **Try again** instead of looking ready.
- **A workout started after the automatic pause is not counted toward progression by default.** The start page's
  "Counts toward progression" switch now follows the block when the page learns it has been paused (it stayed on); a
  workout in progress keeps its own choice, and a switch you have turned yourself is left alone.
- **Nothing you change in the editor is lost while Save is on its way.** The name, the weeks, Add week, the bins and
  the progression settings are switched off until the answer comes, so what is saved is what was on the screen when
  you pressed Save; if Save fails they all come back, with everything you changed.

### Known limits

- A pause made by hand on the first day of a week leaves that week open to editing while the block is paused; it locks
  when you resume.
- The block's days are counted in the timezone of the phone that notices the plan has ended. Travelling between
  timezones in that moment can move the end by a day, and the weeks locked while paused with it.
- Workouts that were already saved in a week after the plan ended keep their link to the block. The week they show
  now counts from where the plan ended (for example "Week 6" where it said "Week 7").

---

## 2026-11-05: scrolling with an exercise ⋯ menu open leaves the list where you scrolled it

### Fixed

- **The exercise ⋯ menu no longer pulls the list back up.** The menu already closed when its button scrolled out of
  view, but closing it gave the focus back to the button, and the browser scrolled the list back up to show it,
  undoing your scroll. Closing the menu by scrolling now leaves the list where you scrolled it. Closing it any other
  way (Escape, picking an item, tapping outside) still puts the focus back on the button.
- The test for this now checks that the list stays where it was scrolled. The old test only passed when it happened
  to look during the few milliseconds before the list jumped back, so it failed about 3 runs in 55.

---

## 2026-11-04: lists in order, cardio wording, timer-style time box, block routines like My routines

### Changed

- **Lists are in alphabetical order.** The muscle group list when you make an exercise (Custom last), the muscle
  group filter buttons in Add exercises and the routine exercise picker, the exercise list on Stats › Exercises
  (its muscle group headings now read "Front delts", not "FrontDelts"), the mesocycle lists in the Workouts filter
  and on Stats › Exercises (blocks with the same name: newest first), and the routine list on a block's workouts
  chart. On that chart a running block follows your My routines order; a finished block is A to Z. Lists with an
  order of their own (set type, weekly effort, the gym's unit) stay as they are.
- **Cardio exercises in Add exercises say how they are measured** ("Time", "Distance & time in km") instead of
  "Independent, 8-15 reps", which never applied to them.
- **Time boxes (cardio) work like a timer.** Type the digits and the colons appear: the last two digits are the
  seconds. 45 gives 0:45, 1500 gives 15:00, 9045 gives 90:45 (shown as 1:30:45 once you leave the box), 10530 gives
  1:05:30. Up to 6 digits. This changes one habit: **15 now means 15 seconds** (15 minutes is 1500), and three or
  more digits are read as minutes and seconds ("900" is 9:00, not 900 minutes). Times you already logged are
  unchanged.
- **A block's Routines tab looks like My routines.** One card for each routine, in your My routines order, all
  closed to start: its name, how many exercises and the unit, and its muscle groups. Tap a name to open its
  exercises (several can be open); an opened routine has an Edit button that opens it in My routines. The row of
  routine tabs and the "Edit ›" link are gone.

## 2026-11-03: faster test runs

### Changed

- **Behind the scenes:** GitHub now runs the tests two at a time, which cut a full test run from about 15 minutes to
  about 10, and retries a failing test twice instead of three times so a persistent failure shows up sooner. Nine
  tests that repeated a neighbour were folded into it (same checks), about 25 seconds less per run. Nothing in the
  app changes.

## 2026-11-01: pause a mesocycle, and choose whether a workout counts toward progression

### Added

- **Pause a mesocycle** (compact Pause / Resume and Stop buttons on its page, all the same size, with icons, e.g. for a holiday). Its week count stands
  still while it is paused, and resuming carries on in the same week. The dashboard, start page and mesocycle page
  read "Week N - paused". Stopping a paused mesocycle asks first and closes the pause. Past workouts keep the week
  they were done in. Workouts started while it is paused are ordinary workouts, not part of the mesocycle. A paused
  mesocycle that is past its planned weeks reads "Week N - paused" (not "Block finished"), and a paused block shows
  no effort chip on the dashboard. Pause, Resume and Stop wait for each other, so a Pause at the same moment as a Stop
  can't leave a pause open on a finished mesocycle.
- **"Counts toward progression" switch** on the Start workout page (for a routine or a blank workout) and on a
  workout's page. Off means the workout is saved in your history, stats and charts, but isn't used to calculate your
  weights and reps progression (or the Previous column); a workout with the switch off shows a "Not counted" tag.
  It starts on, and off while the mesocycle is paused (you can turn it on). Editing a workout keeps its choice.
- The data export includes pauses and a countsForProgression column (CSV, after isDeload).

### Changed

- **Extend opens the block in the mesocycle editor.** On the Start workout page, when a block has used up its planned
  weeks, Extend now opens the mesocycle editor with that block's name, weeks and settings loaded as saved, instead of
  linking to the block's page. If the block can't be loaded (e.g. you're offline), it says so and you stay put.

## 2026-10-31: small fixes (calendar spacing, gym weights on the start page)

### Fixed

- **"Weights here" on the start page** listed each machine's own weights (e.g. "Leg press (AMHK)") next to the gym's
  weight sets. It now lists only the gym's weights; a machine always uses its own.

### Changed

- **Workouts calendar**: the month name is larger and there is less space between the heading and the calendar, so
  more of the workouts below show. The calendar itself is the same size. The mesocycle's calendar is the same
  calendar, so it matches.

### Added

- **A clear "x" in the exercise search boxes** (the Add exercises sheet, the Exercises page, the exercise picker in
  routines and mesocycles, the Mesocycles page and the exercise search on Stats). It shows when there is text and
  empties the box with one tap, keeping the cursor there. On Mesocycles it also removes the search from the link; on
  Stats it keeps the exercise and its chart.

## 2026-10-30: cardio exercises (PR #56)

### Added

- **How it's measured** on the exercise (Exercises page): **Reps** (reps and a weight, everything until now),
  **Time** (a plank, a stair climber, bike intervals) or **Distance** (a run, a row, a ride). Distance exercises pick
  a unit: km, mi, m or ft. Distances are kept in metres, so the unit can change later without changing past runs;
  how an exercise is measured is fixed once it has workouts (make a new exercise for a change).
- **Cardio set rows** in a workout: a time box (m:ss, or minutes), a distance box in the exercise's unit with the
  pace worked out under it (per km or mile; per 500 m for metres; per 100 ft), and a level box on a machine with
  levels. No reps, weight or RIR. "Previous" and tap-to-copy work as for lifts; sets are **intervals**: a steady run
  is 1, 8 × 30 s sprints are 8.
- Suggestions for cardio repeat last time's intervals, never progress them, and a deload week doesn't cut a run
  short. First time, the boxes start empty.
- A **Cardio** muscle group, with built-in Running, Treadmill, Rowing machine, Stationary bike, Stair climber and
  Elliptical to start from.
- Cardio charts on Stats: **Total time**, and for distances **Total distance** and **Pace**, one point per workout.
  Past workouts and History show a cardio row's level, distance, time and pace.

### Changed

- The routine editor shows **Intervals** for a cardio exercise instead of sets, a set type, a rep range, weights and
  progression overrides.
- Cardio stays out of the sets-per-muscle charts (the Cardio group isn't a muscle), 1RM, Warm up, volume and the
  workout comparison; its intervals still count in the total sets done. A Time exercise in a muscle group (a plank in
  Abs) still counts its sets under that muscle.
- Saving a workout checks each cardio interval has its time (and distance); an app version from before cardio is
  asked to reopen the app, as its save can't carry them.
- The CSV export has two new columns at the end, `timeSeconds` and `distanceMeters`, filled for cardio sets (the
  JSON export carries them on every set).

### Fixed

- Sets that follow set 1 (copies of its numbers) keep following it after the exercise is edited in its
  drawer (a note, a picked weight set, the routine settings), not only after a kg/lb switch.

## 2026-10-28: clean-up after the weeks and hints work (PR #58)

### Fixed

- Switching an exercise between kg and lb now converts the number a cleared weight box would
  restore, so emptying the box brings back the right weight in the new unit.
- Continuing or resuming a workout whose suggestions failed to load, from the start page or the
  workout panel, tries the load again instead of leaving an empty workout.
- The suggestions and the welcome-back card now use the phone's clock for the week and the days
  since the last workout, so they agree with the week label around midnight and week changes.
  A missing or invalid time falls back to the server's clock.
- Starting a new workout clears a failed-load flag or reps-only settings left by the one before;
  a late answer from an earlier workout, including the reps-only lookup of a past workout that was
  discarded, no longer lands in the new one.
- Sets that follow set 1 (copies of its numbers) keep following it after switching an exercise between kg
  and lb.
- Editing a past workout no longer creates a reps hint, and emptying a reps box there leaves it empty.
- Editing a workout started in the repeated hour when clocks go back keeps its start time exactly.

### Changed

- The welcome-back card counts calendar days on the phone: Monday evening to the next Monday
  morning is 7 days.

## 2026-10-27: workout weeks and reps hints (PR #57)

### Fixed

- Weeks are now counted by local calendar day in the phone's timezone: day 8 is Week 2,
  even when fewer than 168 hours have passed. This applies to week labels and deload suggestions.
  A missing or invalid timezone falls back to UTC. Saved deload flags are not rewritten; editing
  a workout keeps its flag unless its start changes. A displayed week can differ from the
  week an earlier in-progress label showed; a workout already in progress keeps its starting week.
- The reps hint stays put while reps or RIR are typed or cleared. Use and Previous start a new
  baseline. The hint now says "1 rep".
- Editing only a workout's length keeps the original start time, including seconds and milliseconds.
- A failed request for workout suggestions shows a message with a Retry button; reloading the page loads them.

### Changed

- A block's weekly effort marks its current week. The deload badge is no longer filled by default.
- A past workout shows its block week under the block name, without capping it: Week 9 can appear
  in a 6-week block when that workout was done after the planned end.
- The routine chip opens that routine in My routines when it still exists. The block name stays
  a link without an underline.

## 2026-10-26: export follow-ups (PR #55)

### Changed

- **Export downloads use gzip when the client accepts it**, so the 4 MB download limit applies to the
  compressed file. Other clients receive plain UTF-8 with the same byte limit; the download itself is unchanged.

- If a JSON export is still too large, the message suggests trying the smaller CSV format. A refused CSV
  no longer suggests trying CSV again, and neither message points to unsupported contact options.

- The JSON export's `appVersion` is now the deployed commit instead of a build timestamp, so it identifies
  the exact app version that produced the file.

## 2026-10-26: export all your data (PR #54)

### Added

- **Settings > Your data**: Download JSON (everything MyFit stores about you) or Download CSV (one row per set,
  with `setIndex` from 0 and `setNumber` from 1). Exports are read-only and can't be imported back. The buttons show
  a spinner while the file is prepared, and a message if the export is refused (too large, or a second download
  within a minute).

- A refused or failed export doesn't use up the one-per-minute limit.

- If your sign-in has expired while Settings is open, Download now shows "Your session has expired" instead of saving the login page as the export file.

## 2026-10-24: removed unused 'Update routine' server code (PR #53)

### Removed

- The server code behind the old "Update routine?" prompt after saving a workout: its preview
  endpoint and the routine-rewrite transaction, which were no longer used. No visible change.

## 2026-10-24: machines on the exercise, assisted machines (PR #52)

### Added

- **Machine** on the exercise (Exercises page): one switch, then **It shows: Weights or Levels**. A machine's weights
  are its own, the same at every gym: its unit (fixed: its sets always show in it, with no kg/lb switch), a range
  plus single weights for uneven stacks, and **Copy from a weight set**. Levels work as before.
- **Assisted machine**, for both kinds. Weights are help (typed as −20 for 20 kg of help); turning it on also counts
  bodyweight at 100%, with a warning if that's switched off. With levels, a higher level is more help, so suggestions
  go **down** a level once every set reaches the top of the rep range.

### Changed

- Assisted weight sets moved onto their exercise automatically, when the exercise used exactly one of them (not for
  reps-only or levels exercises). Its other weight-set links in routines were cleared, and the set deleted once
  nothing else used it. Bodyweight settings weren't changed.
- New weight sets are for dumbbells and plates: no Assisted switch. An assisted set that's left says to move it
  onto its exercise.
- A routine's exercise editor shows a machine's own weights instead of the weight set box.
- **"Ask each time" routines:** no weight set box for exercises that aren't machines ("Weights come from the gym you
  pick when you start the workout"). The gym picked at the start ("Weights here") now always decides, even over an
  exercise's own weight set in that unit.
- "Weights here" never changes a machine.

### Fixed

- Assisted exercises without a bodyweight share got backwards suggestions (more reps for less help): now the help
  stays the same and reps go up. With a bodyweight share they already worked.
- The exercise ⋯ menu in a workout (live or past) stuck to the top of the screen when its exercise was scrolled
  away: it now closes.
- Long forms in a dialog (e.g. an exercise with a machine) scroll, so Save stays reachable.

## 2026-10-23: estimated 1RM, exercise charts, Warm up (PR #51)

### Added

- **Estimated 1RM chart**, now the first chart for a weighted exercise in Stats and History: one point per
  workout, from its best set, counting reps in reserve (80 kg × 8 with 2 in reserve ≈ 101.27 kg). Bodyweight
  exercises include the bodyweight share. Above the chart: the latest estimate and the change since the first one
  shown. Shown in your home unit, to 2 decimals.
- **Set volume** (a line per set) and **Session volume** (the workout's total) charts, counted like the Workouts list.

### Changed

- **Warm up** starts from the best estimate of your last 3 times doing the exercise (one light day doesn't lower
  it), and says which set it's from. With no history, or offline, it uses today's set 1. The 1-RM calculator has a
  reps in reserve box and uses the same formula as the chart.
- Warm up is no longer offered for bodyweight or reps-only exercises (as for levels).
- "Show sets" is greyed out, with why, for the one-line charts.
- An old skipped set reads "uncompleted" in a saved workout and when editing it.

### Fixed

- Warm up with 1 set showed "NaN": it's now 50% × 8 reps.
- Warm up's % column showed long decimals (53.333333333333336): now to 0.1 (53.3).
- Opening Warm up again for the same exercise starts afresh, and closes the exercise menu.
- The 1-RM calculator with no weight or no reps says so and stays open, instead of keeping the old number as if
  it had worked.

## 2026-10-23: charts, finishing a workout, editing a past one (PR #50)

### Fixed

- **Charts follow light and dark mode** straight away (also System following the phone), without a reload:
  the dashboard, Stats, exercise, block and workout charts.

### Changed

- **Finishing with sets not ticked** removes them (and an exercise left with none): "Remove them and
  finish?". Nothing ticked at all offers Keep going or Discard. Sets are no longer saved as skipped; old
  workouts keep theirs.
- **A workout never changes its routine**: no more "Update routine?" when saving. Change routines in My
  routines (Save as routine on a finished workout stays).
- **Exercise menu in a workout:** Edit, Warm up, History, Delete ("Skip sets left" is gone). When editing a
  past workout: **Replace** (swap a wrongly logged exercise, keeping its sets), History, Delete.
- **Compare:** a set not done last time reads "uncompleted last time".

## 2026-10-23: Workouts page and menu (PR #49)

### Changed

- **Workouts:** a Hide calendar button (remembered on this phone) for more room for the list, bigger month
  arrows (also on a block's Workouts tab), and Filters and Start workout side by side.
- **Calendar hints:** no line under the calendar any more. Holding a day picks it straight away; the Showing box
  then says what to do next ("From Oct 5: now tap the last day"), or for one day, how to pick a range. A block's
  Workouts tab has the same Showing box, with Show all.
- **Menu:** Dashboard and Stats first, then Exercises, My routines, Mesocycles and Workouts.
- **Changelog:** this page shows these notes (it used to look for GitHub releases, of which there are none); the
  unused "What's new?" pop-up is gone.

## 2026-10-23: cleanup (PR #48)

### Removed

- **Blocks' own copy of the routines** (the `MesocycleExerciseSplitDay` and `MesocycleExerciseTemplate` tables), and
  each block workout's position in that copy (`WorkoutOfMesocycle.splitDayIndex`). Blocks and their workouts have used
  My routines and each workout's routine name since PR #28.
- **Skipped and rest days** (`WorkoutOfMesocycle.workoutStatus` and the `WorkoutStatus` type): a day skipped is just a
  day with no workout.
- **Rest-day routines** (`ExerciseSplitDay.isRestDay`), and the rest day in the Pull Push Legs template.

There was nothing to lose: the database had no rows in the copy, no positions set, no skipped or rest days and no
rest-day routines when this was done.

Still works:

- Routines files exported before this import as before; any rest days in them are left out.
- Older app versions that still send a position or a status when saving a workout save normally (both are ignored).
  One that starts a workout by position is asked to reopen the app, as before.
- Old links with a skipped or rest day filter open the Workouts list without it.

## Earlier

PRs #1 to #47: see the [merged pull requests](https://github.com/yzee-tech/MyFit/pulls?q=is%3Apr+is%3Amerged).
