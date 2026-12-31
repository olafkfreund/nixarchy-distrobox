---
status: draft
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
2. **Log.** `Model.logsArgv(engine, fullId)` is `[engine, "logs", "--tail", "400", id]`, null unless `isContainerId`. By ID, so a box made again under the same name cannot be mixed up. A `logsProcess` of its own in State, with the engine it was started for: like listing, it never takes the lock. It has no `dbx()` prefix because it runs the engine, not distrobox, and starts nothing. Both streams go line by line through `stripAnsi` and `capLine` into `boxLog`; at most 400 lines are kept. When it ends: no lines gives "This box has not logged anything", a failure gives the engine's reason. Pressing `l` for another box while one is still being read stops the first; a late line from the old one is dropped.
   The view reuses the `snippet` mode and its LogView, with the title "log of NAME". It never uses the stream's log.
   A row that failed also gets a log button, before Delete's gap.
3. **Clone.** `Model.cloneForm(box, boxes)`: `startForm()` with `clone` set. The form opens with Advanced open, so that the source is visible, and the cursor in the empty name. `C` is free: PanelKeyCatcher takes only lowercase `j`, `k` and both `x`/`X`.
4. **Images.** Add the five, drop Ubuntu 22.04. The four distro buttons and templates stay as they are: they say "tested", and the new versions are not.

**Rejected:** following the log live (`logs -f` never ends and needs its own cancel; pressing `l` again reads it afresh); a log for every row as a button (four buttons are already the width of the popup).

**Risks:** a log can hold secrets that a program in the box printed. It is shown on screen only when asked for, and never copied or stored.

## Done when

| Outcome | Proven by | When |
|---|---|---|
| O1 the right step | Node test on the real 1.8.2.6 and 2.0.0 upgrade output (the output of a running box is the same without the setup lines) | pre-merge |
| O2 the log | headless tests: lines shown, empty, failure, engine switched, second box pressed, a stream running | pre-merge |
| O3 clone | Node test of the form, and of the running box's message | pre-merge |
| O4 images | each entry's manifest answers 200 and a made-up tag 404 | pre-merge |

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

None yet.

## Evidence

## Review triage
