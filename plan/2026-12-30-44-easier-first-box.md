---
status: draft
issue: 44
tiers:
  1: "standard — new rules that read distrobox's output, with Node tests on real output"
  2: "standard — new state beside the stream, with headless scenarios"
  3: "standard — the log view gets a second face"
  4: "standard — which fields show, and what the form starts with"
  5: "standard — buttons that open the form filled in"
  6: "light — documentation"
reviewers:
  - "codex (plan) — five steps are standard"
  - "codex (diff) — did not write the code"
files:
  - plan/2026-12-30-44-easier-first-box.md
  - Model.js
  - DistroboxState.qml
  - DistroboxView.qml
  - LogView.qml
  - CreateForm.qml
  - ShortcutSheet.qml
  - tests/model/*
  - tests/state/*
  - tests/fixtures/*
  - docs/usage.md
  - docs/index.md
  - README.md
dependencies: []
---

# Plan: an easier first box

One plan instead of the three artifacts `AGENTS.md` asks for: no step is heavy and no command changes. The owner chose
this form for #38 and #43; approving this plan accepts it here too.

## Why

- While a box is created or upgraded, the panel shows raw output. Nobody can tell from it how far the job is.
- With no boxes yet, the panel says "press c to create one", and `c` opens a form with nine rows.
- Most people need two answers from that form: a name and a distro.

## Proposed outcome

- **O1.** While a create or an upgrade runs, the panel shows the current step in plain words and the elapsed time. `l` shows
  the raw log and hides it again. A job that fails shows the log by itself.
- **O2.** With no boxes, the panel offers Fedora, Ubuntu, Debian and Arch. Picking one opens the form with the distro and a
  name filled in, so Enter creates the box.
- **O3.** The form shows Name, Distro and Advanced. Everything else is under Advanced, and a line under Distro says which
  image and which home the box gets. An error in a hidden field opens Advanced.

## Design

**Decision for the owner: what the form starts with.** Today it starts on *Blank*: the Fedora image, sharing your own home
directory. With the home field hidden, that would be easy to miss. The form will start on the tested **Fedora** template,
which gives the box its own home under `~/.local/share/distrobox/<name>`. *Blank* stays in the list and still means "share my
home". Nothing changes for boxes that exist.

**Steps (O1).** `Model.streamStep(line)` returns a label or `""`; an unknown line keeps the step that was showing, so new
wording in a later distrobox loses a step and breaks nothing.

| Line (colours removed) | Step |
|---|---|
| `Trying to pull …`, `…: Pulling from …` | Downloading the image |
| `Creating '…' using image …` | Creating the box |
| `Upgrading NAME...`, `Container Setup Complete!` | Upgrading packages |
| `Starting container...` | Starting the box |
| `Installing basic packages...`, `Setting up …...`, `Integrating host's …...`, `Ensuring user's access...` | Setting up the box |

- The setup lines end in `...` padded with spaces, then `[ OK ]` or the end of the line. The match needs that and refuses
  parentheses: `apt` prints `Setting up libc6 (2.41-1) ...` in the middle of an upgrade.
- Until the first known line, the step is "Starting…".
- The text is matched, not the version: both versions print these lines, one on stdout and one on stderr.
- `Model.elapsedText(seconds)` gives `0:42`, `3:05`, `1:02:03`.
- An upgrade of all boxes adds the place in the queue: `2 of 5 · fedora · Upgrading packages`.
- `DistroboxState` keeps `streamStep`, `streamStarted` and `streamSeconds`. A one-second timer runs only while a stream runs
  **and** a surface is open; the time is computed from the clock, so it is right again after a reopen. After the end it holds
  the final time.

**The log view.** One view, two faces: the step in large text with the time and the newest output line under it, or the raw
log as today. `l` switches. It starts on the step; a failure switches to the log; a new job starts on the step again. The
hint line names `l`. `o`, `K`, Esc and the scroll keys keep their meaning; scroll keys do nothing on the step face. The footer
of the list shows the step and the time in place of the job's title and "…".

**No boxes (O2).** Under the empty text, one button for each entry of `Model.TEMPLATES`, with the logo from `Model.distroOf`.
They show only when the list is empty because there are no boxes: not while loading, not when the engine cannot be reached,
not for a filter and not for hidden stopped boxes. Keys `1` to `4` pick; the digit is drawn on the button. `openForm(id)`
passes the template on, and the form applies it with the existing `applyTemplate`, after setting the name to the template's
id (`fedora`, `ubuntu`, …). A name that is taken gets no suggestion. The cursor is on Name with the text selected, so typing
replaces it.

**The short form (O3).** `image`, `pull`, `home`, `additionalPackages`, `init` and `nvidia` become `advanced: true`. The order
under Advanced stays. "Start from" is renamed "Distro". The line under it comes from `Model.formHint(form)`: the image, then
"its own home in …" or "shares your home". While the name is still empty it says "its own home". The Init switch keeps
filling a template's init packages. A box from the user's own `boxes.ini` works as before.

Rejected:

- A progress bar: distrobox gives no totals, so it would be made up.
- Creating a box straight from an empty-list button: one slip would start a large download. The form shows what will happen
  first.
- A separate progress view next to the log: two views to focus and close for one job.

Risks: people who relied on the shared home get a separate one if they do not read the line under Distro. The line, the
usage guide and the news post say so.

## Done when

| Outcome | Proven by | When |
|---|---|---|
| O1 step and time | `node tests/run.js` on captured output, `tests/state/run.sh` with a fake create and upgrade, offscreen view run | pre-merge |
| O2 pick a distro | offscreen view run: buttons only without boxes, key and pointer, Enter then runs the expected create command | pre-merge |
| O3 short form | `node tests/run.js` for the fields and the hint, offscreen view run for a hidden error | pre-merge |

## Steps

1. `Model.js`: `streamStep`, `elapsedText`, `progressText`; fixtures `create.{out,err}` and `upgrade.{out,err}` for 2.0.0 from
   a real run, and for 1.8.2.6 from a VM → verify by `node tests/run.js`: the steps of both captures in order, `apt` lines
   ignored, unknown lines ignored.
   Deps: none
   Traps: write the failing tests first. Fixtures are real output; remove host paths and ids that name the machine.
2. `DistroboxState.qml`: the step, the start time and the timer; the step resets at each box of an upgrade-all, the time does
   not → verify by `tests/state/run.sh`: new scenarios for a create, an upgrade-all and a cancel; the timer is stopped with no
   surface open.
   Deps: 1
   Traps: nothing polls while every surface is closed. `appendLog` also gets the plugin's own `──` lines; they are not steps.
3. `LogView.qml`, `DistroboxView.qml`, `ShortcutSheet.qml`: the two faces, `l`, the switch on failure, the footer → verify by
   an offscreen view run at popup and menu size.
   Deps: 2
   Traps: `open()` never touches the stream or the log. Colours only from tokens. Read shifted keys from `event.text`.
4. `Model.js`, `CreateForm.qml`: the short form, the start on Fedora, "Distro", the hint line → verify by
   `node tests/run.js` and the offscreen view run: three rows, a bad volume opens Advanced and lands on it.
   Deps: none
   Traps: `validateForm` does not change. The template's home follows the name while the user has not edited it.
5. `DistroboxView.qml`: the four buttons and keys `1` to `4` → verify by the offscreen view run.
   Deps: 4
   Traps: digits typed in the filter stay text. Each button needs a tooltip and a visible label, not the logo alone.
6. `docs/usage.md`, `README.md`, `docs/index.md`: the new flow, the keys, the changed start → verify by `nix flake check`.
   Deps: 1 to 5
   Traps: pictures are retaken in the showcase task, not here.

## Tests

- `node tests/run.js`, `tests/state/run.sh`, `nix flake check`, `nix flake check --all-systems --no-build`,
  `omarchy plugin validate` on the built package: all pass.
- The offscreen view runs of #36, #38 and #43 still pass, apart from checks that name the old field order.

## Rollback

Revert the merge. No stored data or setting changes.

## Deviations

None yet.

## Evidence

## Review triage
