---
status: approved
issue: 36
spec: spec/2026-12-30-36-safety-fixes.md
tiers:
  1: "standard — new headless test harness and a flake check"
  2: "heavy — concurrency: decides which engine's boxes can be acted on"
  3: "heavy — concurrency: the operation lock"
  4: "heavy — sends KILL to a process group"
  5: "heavy — guards a delete"
  6: "standard — local focus logic with a Node test and a manual pass"
  7: "light — documentation"
reviewers:
  - "codex (plan) — the plan's steps are mostly heavy"
  - "codex (diff) — did not write the code"
files:
  - plan/2026-12-30-36-safety-fixes.md
  - Model.js
  - DistroboxState.qml
  - DistroboxView.qml
  - CreateForm.qml
  - flake.nix
  - tests/model/*
  - tests/state/*
  - docs/usage.md
  - README.md
  - AGENTS.md
dependencies: []
---

# Plan: act only on the box shown, and never lose the lock or the keyboard

Fixes five faults: a poll of the old engine filling the new engine's list; a
delete that only remembers a name; a cancel that gets stuck between two steps;
keys that reach a form hidden behind a question; and a cancel that never goes
beyond TERM. No `coders:`: the steps edit the same two files in sequence, so
the manager does them all.

Decisions carried from the spec:

- The lock stays derived from processes and queues, never a flag.
- Cancel sends TERM, then KILL 10 seconds later, only if the same process is
  still running.
- A delete checks the container ID under the lock, right before `distrobox rm`.
- Decisions are pure functions in `Model.js`; QML wires them.

Limits, which the outcomes below are read with:

- O2: another program can still replace the box in the milliseconds between the
  ID check and `distrobox rm`, which accepts only names.
- O5: if the command exits on TERM but something it started does not, that
  child keeps running, as today.
- O6: the process is checked, then a separate `kill` command signals it. It
  could exit in the milliseconds between, and only a process group that reused
  the ID in that time could be hit. Today's TERM has the same limit.

## Done when

| Outcome | Proven by | When |
|---|---|---|
| O1 no box from the old engine is listed after a switch | `tests/state` scenarios engine-switch, stale-homes | pre-merge |
| O2 a delete removes only the box in the question | `tests/state` scenarios delete-same, delete-replaced, delete-engine-changed | pre-merge |
| O3 `K` at any point frees the lock, starts no further step, hides no later failure | `tests/state` scenarios gap-upgrade, gap-restart | pre-merge |
| O4 keys go to the open question or sheet, then back | Node tests of `keyOwner`, and the manual pass below | pre-merge |
| O5 a command that ignores TERM is killed and the lock is freed | `tests/state` scenario stubborn | pre-merge |
| O6 a cancel signals nothing outside its own command | Node tests of `killGroupArgv`, `tests/state` scenario no-late-kill | pre-merge |

## Steps

Line numbers are those of commit 4307ba4.

1. New `tests/state/run.sh`, `tests/state/shell.qml` and fake `podman`,
   `docker`, `distrobox` and `kill` in `tests/state/bin/`; `flake.nix`: a
   second check, `state`. `run.sh` copies `Model.js`, `DistroboxState.qml`,
   `qmldir` and `shell.qml` to a temporary folder, puts the fakes first on
   `PATH`, runs `qs -p` with `QT_QPA_PLATFORM=offscreen` under `timeout 60`,
   and fails unless every scenario printed PASS. First scenario: a plain list,
   start and stop. Each fake logs its arguments and picks its behaviour from
   the box name (`stubborn` ignores TERM, `bad` exits 3, `swapped` has another
   ID). The fake `kill` logs, then runs the real one.
   → verify by `tests/state/run.sh` and `nix flake check`
   Deps: none
   Traps: no symlinks in the repo; scripts need `patchShebangs` in the
   sandbox; `qs` needs `XDG_RUNTIME_DIR` and `HOME` set; the package `files`
   list does not change; the check must also evaluate on aarch64.
   Skills: none
2. `DistroboxState.qml:95-140, 372-404`: `listProcess` and `homesProcess` get
   an `engine` property, set where their command is set. Each exit handler
   starts by comparing it with `root.engine`. A stale result, success or
   failure, is dropped, `homesKey` is cleared, and `refresh` runs through
   `Qt.callLater`. `onEngineChanged` also sets `everLoaded` to false.
   → verify by scenario engine-switch, which fails before the change and
   watches every change of `boxes`, so an old row shown for a moment fails it;
   and by stale-homes: the same box name on both engines with different homes,
   the old inspect ending last. The old home is never published and the new
   one arrives before the next poll.
   Deps: 1
   Traps: never start a process from inside its own exit handler.
   Skills: none
3. `DistroboxState.qml:184-205, 232-242, 262-318, 406-465`: add `opId`.
   `run()`, `startStream()` and `cancel()` increase it; `run()` and
   `startStream()` also clear `cancelling`. Both `Qt.callLater` callbacks keep
   the `opId` they were made under and return if it changed. `cancel()` with
   no live process finishes at once (clears `cancelling`, the pending names
   and `expectId`, sets `streamExit` to -1 for a stream, refreshes). A second
   `cancel()` while one is waiting changes nothing, so it cannot postpone the
   KILL of step 4. A read-only `processRunning` property says whether either
   process is live; `cancel()` uses it and the tests watch it.
   → verify by scenarios gap-upgrade and gap-restart, which fail before the
   change. The gap is reached by order, not by timing: when `processRunning`
   turns false with a step still queued, the test calls `cancel()` through its
   own `Qt.callLater`, which is queued before the plugin's. Afterwards the fake
   command log must show no further step. Then an upgrade-all whose first box
   fails must reach its last box, report the failure and free the lock.
   Deps: 1
   Traps: clear the queues before stopping a process, as the comment at
   line 158 explains.
   Skills: none
4. `Model.js:509-523`: `killGroupArgv(pid, signal)` accepts only `TERM` and
   `KILL` and refuses a pid below 2. `DistroboxState.qml`: a single-shot timer
   with `killDelayMs` (10000; the test sets 500) started by `cancel()` with
   the process and its pid. On firing, KILL goes to the group only if that
   process is still running with the same pid, and `lastError` says it did not
   stop and was killed. Both exit handlers stop the timer.
   → verify by Node tests, and scenarios stubborn (lock held before the delay,
   free after it, child gone too) and no-late-kill (an exit during the wait
   leaves no KILL in the log)
   Deps: 3
   Traps: Quickshell keeps `running` true and `processId` valid until the exit
   (measured on 0.3.2); use a separate process object from the TERM one.
   Skills: none
5. `Model.js:660-665`: add `inspectIdArgv(engine, name)`, wrapped in
   `detached()`, and `sameContainer(output, id)`,
   which compares full IDs and refuses an empty one. `normalizeBox`
   (`Model.js:247`) also keeps the untruncated `fullId`.
   `DistroboxState.qml:246, 254-260, 406-433`: `remove(name, id, engine)`
   refuses with a reason if the engine changed, then runs the inspect and the
   `rm` under one lock with `expectId` set. `actionProcess` collects stdout;
   when `expectId` is set and the step succeeded, a different ID empties the
   queue and sets "NAME was replaced since you were asked; nothing was
   deleted". `stopAll(engine)` refuses if an engine was given and changed; the
   IPC call gives none. `DistroboxView.qml:256-267`: capture `fullId` and the
   engine when asking.
   → verify by Node tests (two IDs with the same first 12 characters, an
   empty ID) and scenarios delete-same, delete-replaced and
   delete-engine-changed; then on real podman and docker, that `inspect`
   prints the ID that `ps` lists
   Deps: 3
   Traps: the inspect must be detached too, because cancel signals its group;
   the row's `id` is cut to 12 characters, so use `fullId`; `expectId` applies to one
   step only.
   Skills: none
6. `Model.js`: `keyOwner(mode, confirmOpen, helpOpen, filterHeld)` returns
   `confirm`, `sheet`, `form`, `log`, `snippet`, `filter` or `list`.
   `DistroboxView.qml:141-190, 243-278, 344-378`: `focusForMode()` follows it.
   Changes of `confirmOpen` and `helpOpen` remember whether the filter had the
   keyboard. Opening moves the keyboard at once, not on the next tick; closing
   returns it through `Qt.callLater`. `CreateForm.focusCurrent()`, where every
   delayed focus request of the form ends, does nothing while a new
   `keyboardHeld` property is true; the view sets it while a question or the
   sheet is open. `keyRoot` takes focus for a
   question and accepts every key while it is open. `keyCatcher.blocked` is
   false while the sheet is open, and its focus handler sends the keyboard on
   only when the owner is neither the list nor the sheet. Tab and Shift+Tab do
   nothing over the sheet, or the popup would switch to another panel. `reset()` forgets
   the filter; `openForm()` closes a question. `CreateForm.qml:215`: ignore
   Enter when `event.isAutoRepeat`, or a held Enter would close the question
   and then submit the form.
   → verify by Node tests for every mode and the manual pass
   Deps: 5
   Traps: `forceActiveFocus()` on a FocusScope returns to the child that had
   it last; KeyboardPanel focuses `keyTarget` on its own schedule.
   Skills: none
7. `README.md:77` and `docs/usage.md:234, 283-300`: the ID check, the 10 second KILL and what it
   can leave behind. `AGENTS.md`: `tests/state/run.sh` under Commands and
   Layout.
   → verify by reading them against the behaviour
   Deps: 2, 3, 4, 5, 6
   Traps: none
   Skills: none

## Post-merge

None.

## Tests

`node tests/run.js`, `tests/state/run.sh`, `nix flake check`,
`nix flake check --all-systems --no-build`, `nix build`, and
`omarchy plugin validate` on a fresh clone. All must pass.

Manual pass on the live desktop, with boxes `t1` and `t2`, in the popup and in
the menu:

- Form filled in, click Stop all, Enter on Cancel: no box is created and the
  text is still there. Repeat holding Enter down.
- The same from the filter, with Left, Right and Esc.
- `?` clicked over the form, the log and the filter: `j`, `k` and Esc act on
  the sheet, and the keyboard then returns.
- Tab and Shift+Tab over the sheet in the popup: it stays open.
- Click Stop all over the log, and `?` over the copied snippet: closing either
  returns the keyboard to what was open.
- In the form, click a field and at once Stop all: keys go to the question.
- Delete `t1` on podman and on docker.

It needs the owner's desktop, so it is arranged with the owner first.

## Rollback

Revert the PR. Nothing is stored on disk and no box is changed by it.

## Deviations

- Step 3: the gap scenarios call `cancel()` directly when `processRunning`
  turns false, not through `Qt.callLater`. Quickshell reports the exit before
  `running` drops, so the plugin's callback is already queued by then and a
  queued cancel came after it.
- Step 3: `cancel()` asks the two processes whether they run, not
  `processRunning`: Quickshell announces a start one event-loop turn late.
  An extra scenario, cancel-at-start, covers it.
- Step 5: a delete without an ID is refused, with its own scenario,
  delete-no-id; an empty ID would have skipped the check.
- Step 4: the panel says "was killed" only after the exit. Until then it says
  it is killing the command, and another `K` sends KILL again. Scenario
  kill-fails covers it (diff review F4).
- The branch started from a `main` five commits old. `origin/main` was merged
  in (b29d5ea) and every check run again; without it the colours were wrong on
  Qt 6.12, which #33 had already fixed.

## Evidence

"red" lines ran the scenarios on commit 4307ba4, with only the properties the
tests watch added.

- 1: `tests/state/run.sh basic` → pass basic
- 1: `nix flake check` → all checks passed
- 2 red: `tests/state/run.sh engine-switch stale-homes` → both FAIL; docker showed pod-only and shared
- 2: `tests/state/run.sh engine-switch stale-homes` → both pass, three runs in a row
- 3 red: `tests/state/run.sh gap-upgrade gap-restart` → both FAIL; TypeError in the next step, still busy after the cancel
- 3: `tests/state/run.sh gap-upgrade gap-restart cancel-at-start` → all pass, three runs in a row
- 4 red: `tests/state/run.sh stubborn` → FAIL; lock still held after the cancel, its child survived
- 4: `node tests/run.js` → 103 passed, 0 failed
- 4: `tests/state/run.sh stubborn no-late-kill` → both pass, three runs in a row
- 5 red: `tests/state/run.sh delete-replaced delete-engine-changed` → both FAIL, not refused
- 5: `node tests/run.js` → 104 passed, 0 failed
- 5: `tests/state/run.sh delete-same delete-replaced delete-no-id delete-engine-changed` → all pass, three runs
- 5: `podman inspect` and `docker inspect` with `{{.Id}}` on a real container → the same 64 characters as `ps`
- 6 red: the view run offscreen with the real shell components and sent key events, on 12cdd39 → 12 of 23 checks fail; Enter on Cancel ran `distrobox create`
- 6: the same run on the new code → 23 of 23 pass (a scratch script: it needs the nixarchy shell tree, which this flake does not have)
- 6: `node tests/run.js` → 107 passed, 0 failed
- 7: README.md
- 7: docs/usage.md
- O1: `tests/state/run.sh engine-switch stale-homes` → pass
- O2: `tests/state/run.sh delete-same delete-replaced delete-no-id delete-engine-changed` → pass
- O3: `tests/state/run.sh gap-upgrade gap-restart cancel-at-start` → pass
- O4: offscreen view run → 23 of 23 pass; the manual pass on the desktop, below, too
- O5: `tests/state/run.sh stubborn` → pass
- O6: `tests/state/run.sh no-late-kill` and `node tests/run.js` → pass

Manual pass on p620, 2026-12-30, boxes `t1` and `t2`:

- Menu and popup, on b29d5ea: Enter on Cancel over a filled form, held for a
  second, creates nothing and typing goes on in the same field; the sheet takes
  `j` and Esc over the form, and Tab does not leave it in the popup; a delete in
  the popup removes only `t1` (podman).
- Before the merge, same state code: the same from the filter and the log; Left,
  Right and Esc on the question; a delete on docker; and a `t2` replaced while
  its question was open: "t2 was replaced since you were asked; nothing was
  deleted".
- Not done live: the sheet over the copied snippet, because it overwrites the
  owner's clipboard. The offscreen run covers it.

## Review triage

- codex-plan r1: 7 findings
- codex-plan r1 F1 [blocker] O2 leaves a gap after the ID check, and compares a cut ID => fixed (plan/2026-12-30-36-safety-fixes.md)
- codex-plan r1 F2 [blocker] O6 checks the process before a separate kill runs => rejected: no shell-side signal can close it; the limit is now stated for the owner to accept
- codex-plan r1 F3 the form can take focus back from an overlay => fixed (plan/2026-12-30-36-safety-fixes.md)
- codex-plan r1 F4 Tab leaves the sheet in the popup => fixed (plan/2026-12-30-36-safety-fixes.md)
- codex-plan r1 F5 the O3 check needs a sure way into the gap => fixed (plan/2026-12-30-36-safety-fixes.md)
- codex-plan r1 F6 a late homes result is untested => fixed (plan/2026-12-30-36-safety-fixes.md)
- codex-plan r1 F7 the README is missing => fixed (plan/2026-12-30-36-safety-fixes.md)

- codex-diff r1: 4 findings
- codex-diff r1 F1 [blocker] the state harness goes on without a temporary folder => fixed (2d790c1)
- codex-diff r1 F2 [blocker] the keyboard pass on the live popup and menu is not done => fixed (plan/2026-12-30-36-safety-fixes.md)
- codex-diff r1 F3 the state harness ignores how qs exits => fixed (2d790c1)
- codex-diff r1 F4 "was killed" is said before the kill is known to work, and K cannot retry => fixed (2d790c1)
