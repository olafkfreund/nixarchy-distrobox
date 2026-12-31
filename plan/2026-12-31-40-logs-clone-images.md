---
status: approved
issue: 40
tiers:
  1: "light — one pure function and one call, with fixtures of both versions"
  2: "standard — a new read-only query and a key, with a headless test"
  3: "light — one key that opens the form with a field set, with a Node test"
  4: "light — a data list, checked against the registries"
coders: {}   # sequential steps in the same three files: the manager does them
reviewers:
  - codex (plan)   # agent-team is on and step 2 is standard
  - codex (diff)   # another provider than the implementer
files:
  - plan/2026-12-31-40-logs-clone-images.md
  - Model.js
  - DistroboxState.qml
  - DistroboxView.qml
  - CreateForm.qml
  - README.md
  - docs/usage.md
  - tests/model/*
  - tests/state/*
  - tests/fixtures/*
dependencies: []
---

# Plan: box logs, clone from the list, a fresh image list, and the right upgrade step

## Why

- A box that fails to start only says "Stopped with an error (1)". The reason is in the engine's log, which the plugin does not show.
- Cloning means opening the form, opening Advanced and cycling through the stopped boxes, although the box to clone is already selected.
- The image list stops at Ubuntu 24.04, Debian 12 and version 9 of the RHEL family. Newer ones exist.
- During an upgrade the step says "Setting up the box" the whole way. distrobox prints "Installing basic packages..." when the upgrade itself begins, and we read that as setup. Found while recording 1.1.0.

## Proposed outcome

- **O1.** An upgrade shows "Upgrading packages" while it upgrades, on a running box and on one it has to start first.
- **O2.** `l` on a selected box shows the last 400 lines of its engine log, also while another job runs, and never touches that job's log.
- **O3.** `C` on a stopped box opens the create form with it as the clone source; on a running box it says to stop it first.
- **O4.** The image list offers Ubuntu 26.04, Debian 13, Rocky Linux 10, AlmaLinux 10 and CentOS Stream 10, and every entry exists in its registry.

## Design

1. **Step.** The upgrade's own first line is `distrobox: Installing basic packages...`. The setup of a box prints the same words without `distrobox: `, because `distrobox enter` rewrites them. `streamStep` removes that prefix before it looks; it now reads the prefixed line as "Upgrading packages". Both versions print it so (`tests/fixtures/*/upgrade.out`).
2. **Log.** `Model.logsArgv(engine, fullId)` is `[engine, "logs", "--tail", "400", id]`, null unless `isContainerId`. By ID, so a box made again under the same name cannot be mixed up. A `logsProcess` of its own in State, with the engine it was started for: like listing, it never takes the lock. It has no `dbx()` prefix because it runs the engine, not distrobox, and starts nothing. Both streams go line by line through `stripAnsi` and `capLine`; the last 400 lines are kept.
   **Who owns it:** the lines go to the caller, not into the singleton. `readLog(box, done)` calls `done(lines)` once, when the engine exits. The view opens the `snippet` mode at once with "Reading the log…" and gives each request a number; an answer whose number is not the current one is dropped, and leaving the view (back, close, reopen) moves the number on. So a late answer can neither show under another title nor disturb a reopened list. A second request, from either surface, stops the first, whose caller is told "Interrupted by another log; press l again". An engine switch counts as an interruption too. No lines gives "NAME has not logged anything", a failure gives the engine's reason.
   The title is "log of NAME". The stream's log is never touched. A row that failed also gets a log button, before Delete's gap.
3. **Clone.** `Model.cloneForm(box, boxes)`: `startForm()` with `clone` and `cloneId` (the full ID) set; cycling with space sets both as well. `validateForm` runs again at submission against the current engine's list, and now refuses a source whose ID is not `cloneId`: "X was replaced since you chose it". An ID belongs to one engine, so this covers an engine switch too. A template's `clone=` names a box and has no ID, as before. The form opens with Advanced open, so that the source is visible, and the cursor in the empty name. `C` is free: PanelKeyCatcher takes only lowercase `j`, `k` and both `x`/`X`.
4. **Images.** Add the five, drop Ubuntu 22.04. The four distro buttons and templates stay as they are: they say "tested", and the new versions are not.

**Rejected:** following the log live (`logs -f` never ends and needs its own cancel; pressing `l` again reads it afresh); a log for every row as a button (four buttons are already the width of the popup).

**Risks:** a log can hold secrets that a program in the box printed. It is shown on screen only when asked for, and never copied or stored.

## Done when

| Outcome | Proven by | When |
|---|---|---|
| O1 the right step | Node test on the real 1.8.2.6 and 2.0.0 upgrade output (for a running box, the 1.1.0 recording showed the same marker as its only step line) | pre-merge |
| O2 the log | headless State tests: lines, empty, failure, engine switched, a second request, a stream running; and the offscreen view driven by keys: `l` on a healthy row, the button on a failed row while a job runs, a late answer after close and reopen | pre-merge |
| O3 clone | Node tests: the form, a source replaced under the same name, the running box's message; and the offscreen view: `C`, a name, `enter` gives the right create command, and none after a replacement | pre-merge |
| O4 images | a Node test that names the five; each entry's manifest answers 200 and a made-up tag 404 | pre-merge |

## Steps

1. `Model.js` (`streamStep`): the prefixed line → verify by `node tests/run.js`, with a test that fails first
   Deps: none
   Traps: match what distrobox prints, not the version
   Skills: none
2. `Model.js`, `DistroboxState.qml`, `DistroboxView.qml`: the log query, `l`, the button on failed rows, the shortcut entry → verify by `node tests/run.js` and `tests/state/run.sh`
   Deps: 1
   Traps: argv arrays only; listing never locks; glyphs from the font Omarchy uses; a stale engine's answer is dropped
   Skills: none
3. `Model.js`, `CreateForm.qml`, `DistroboxView.qml`: `C` → verify by `node tests/run.js`
   Deps: 2
   Traps: `focusForMode` decides the focus
   Skills: none
4. `Model.js` (`IMAGES`): the list; `README.md` and `docs/usage.md`: the two keys, the log, the images → verify by asking each registry, and `nix flake check`
   Deps: 3
   Traps: user-visible changes update both documents in the same PR
   Skills: none

## Post-merge

None. It ships with the next release.

## Tests

`node tests/run.js`, `tests/state/run.sh`, `nix flake check`, `omarchy plugin validate` on a fresh clone: all pass.

## Rollback

Revert the merge. Nothing is stored.

## Deviations

- Step 2: the key is `L`, not `l`. The shell's PanelKeyCatcher takes `l` as "move right", so the view never sees it. Found by driving the view with keys.
- After the diff review: the log is asked for with `--timestamps` and sorted by them, because stdout and stderr come through two pipes; switching engines also stops the running query; clearing the clone source gives a plain Blank its shared home back.

## Evidence

- 1 red: `node tests/run.js` → 2 failed: the upgrade's own line read as "Setting up the box", on 1.8.2.6 and 2.0.0
- 1: `node tests/run.js` → 141 passed, 0 failed
- O1: `node tests/run.js` → both real upgrade outputs end on "Upgrading packages"
- 2: `tests/state/run.sh logs-lines logs-empty logs-fail logs-second logs-engine logs-stream` → 6 pass
- 2: `node tests/run.js` → 142 passed, 0 failed
- O2: `the offscreen view, driven by keys` → `L` on a healthy row and the button on a failed row during a job both show the log; a late answer after leaving, and after a snippet, is dropped
- 3: `node tests/run.js` → 143 passed, 0 failed
- O3: `the offscreen view, driven by keys` → `C`, a name and Enter ran `distrobox create --yes --name copy2 --clone arch --home …`; a source replaced meanwhile ran nothing and named the reason; a running box says to stop it first
- 4: `nix flake check` → exit 0; `tests/state/run.sh` → 39 pass
- O4: `one manifest request per entry of IMAGES` → 19 of 19 answer 200, `ubuntu-toolbox:99.99` answers 404
- 2 red: `tests/state/run.sh logs-lines logs-second logs-engine logs-no-id` → 4 FAIL before the review fixes
- 2: `tests/state/run.sh` → 40 pass after them

## Review triage

- codex-plan r1: 4 findings
- codex-plan r1 F1 [blocker] a clone can use a replaced box of the same name => fixed (plan/2026-12-31-40-logs-clone-images.md)
- codex-plan r1 F2 [blocker] a delayed log has no owner => fixed (plan/2026-12-31-40-logs-clone-images.md)
- codex-plan r1 F3 the checks do not press the keys => fixed (plan/2026-12-31-40-logs-clone-images.md)
- codex-plan r1 F4 the image check passes without the new images => fixed (plan/2026-12-31-40-logs-clone-images.md)
- codex-diff r1: 5 findings
- codex-diff r1 F1 [blocker] a source replaced since the last list is cloned by name => rejected: the window is one 3-second poll while the form is open, a clone changes nothing in its source, and distrobox names the committed image after what `--clone` is given, so an ID there would name it after the ID
- codex-diff r1 F2 stdout and stderr lines out of order => fixed (Model.js)
- codex-diff r1 F3 no answer for a box without a usable ID => fixed (DistroboxState.qml)
- codex-diff r1 F4 clearing the clone source leaves its own home on a Blank => fixed (Model.js)
- codex-diff r1 F5 the old engine's log query runs on after a switch => fixed (DistroboxState.qml)
