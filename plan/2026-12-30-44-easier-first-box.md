---
status: approved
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

**The home follows the name.** Today a template sets the home once: pick a distro first and type the name after, and the home
stays empty, so the box silently shares yours. The form gets a field `homeAuto` that never reaches the command. Picking a
built-in template sets it; while it is set, every change of the name sets the home again. Editing Home by hand clears it, also
when the edit leaves it empty. *Blank* and the user's own templates clear it and keep the home they give.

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
- `DistroboxState` keeps `streamStep`, `streamStarted` and `streamEnded`, both clock times. `streamEnded` is set once in every
  way a stream can end: the normal exit, the end of an upgrade-all, and a cancel, also between two boxes. The time shown is
  the end, or now while it runs, minus the start. A one-second timer updates it only while a stream runs **and** a surface is
  open, so a job that ends unseen still has the right time.

**The log view.** One view, two faces: the step in large text with the time and the newest output line under it, or the raw
log as today. `l` switches while the view has focus. `LogView` gets a property `steps`, off by default: only the stream's
instance sets it, so the second one, which shows the Nix snippet of `p`, stays plain text that scrolls. A new job starts on
the step. A job that failed shows the log, also when it is opened later with `o`; failed means the result the plugin worked
out (`streamExit` above 0), not the exit code. A cancelled job stays on the step and says "Cancelled". A failure never takes
the user out of the form or the list: the footer reports it, as today. The hint line and `Model.SHORTCUTS` name `l`. `o`, `K`,
Esc and the scroll keys keep their meaning; scroll keys do nothing on the step face. The footer of the list shows the step and
the time in place of the job's title and "…".

**No boxes (O2).** Under the empty text, one button for each entry of `Model.TEMPLATES`, with the logo from `Model.distroOf`.
`Model.offersTemplates(state)` decides, for the buttons and the keys alike: loaded, engine reachable, and no box at all in the
unfiltered list. A filter without a match or a list with only hidden stopped boxes does not count. Keys `1` to `4` pick; the digit is drawn on the button. `openForm(id)`
passes the template on, and the form applies it with the existing `applyTemplate`, after setting the name to the template's
id (`fedora`, `ubuntu`, …). A name that is taken gets no suggestion. The cursor is on Name with the text selected, so typing
replaces it.

**The short form (O3).** `image`, `pull`, `home`, `additionalPackages`, `init` and `nvidia` become `advanced: true`. The order
under Advanced stays, and the Advanced row moves above them. "Start from" is renamed "Distro". The line under it is always
visible, not only on the current row. It comes from `Model.formHint(form, hostHome)`: the image, or "a copy of NAME" for a
clone; then "its own home in …", or "shares your home" when the home is empty, `~` or the host's home path. While the name is
still empty it says "its own home". Create opens Advanced when **any** error is in a hidden field, and lands on the first
error. The Init switch keeps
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
   a real run, and for 1.8.2.6 from a VM → verify by `node tests/run.js`: each line of both captures gets its step, in order
   within one channel; `apt` lines and unknown lines are ignored.
   Deps: none
   Traps: write the failing tests first. Fixtures are real output; remove host paths and ids that name the machine. The
   captures say nothing about the order between stdout and stderr. If 1.8 words a line differently, add its wording to the
   table.
2. `DistroboxState.qml`: the step, the start and end times, the timer; the step resets at each box of an upgrade-all, the time
   does not → verify by `tests/state/run.sh`, with fake output sent in a known order: a create; a create that is refused with
   exit 0; an upgrade-all whose first box fails and last succeeds; a cancel during a box and between two; a job that ends with
   every surface closed. Each asserts the step, the final time and the result; the timer is stopped with no surface open.
   Deps: 1
   Traps: nothing polls while every surface is closed. `appendLog` also gets the plugin's own `──` lines; they are not steps.
3. `LogView.qml`, `DistroboxView.qml`, `Model.js` (`SHORTCUTS`): the two faces, `l`, the failure rule, the footer → verify by
   an offscreen view run at popup and menu size: `l` both ways; a failure while the view is open, and one opened later with
   `o`; a failure while the form is being filled leaves the form alone; the next job starts on the step; `p` during a job shows
   the snippet, it scrolls, and `o` still finds the job.
   Deps: 2
   Traps: `open()` never touches the stream or the log. Colours only from tokens. `l` means "right" in the list, so it belongs
   to the focused `LogView` only.
4. `Model.js`, `CreateForm.qml`: `homeAuto`, the short form, the start on Fedora, "Distro", the line under it → verify by
   `node tests/run.js` and the offscreen view run. Three rows. The `--home` of the command that is run: after typing the name
   last, after replacing a suggested name, after editing Home and then renaming, after clearing Home and then renaming, with
   *Blank*, and with a template from `boxes.ini`. The line under Distro for a clone, an empty home and the host's home, with
   the cursor on Name. An invalid Home together with a missing Name opens Advanced and lands on Name.
   Deps: none
   Traps: `validateForm` does not change, and `homeAuto` never reaches it or the command.
5. `Model.js`, `DistroboxView.qml`: `offersTemplates`, the four buttons and keys `1` to `4` → verify by `node tests/run.js` for
   loading, unreachable, filtered, stopped-only and empty, and by the offscreen view run: buttons and digits work only when
   empty; a digit in the filter stays text; a pick by key and one by pointer; typing replaces the suggested name.
   Deps: 4
   Traps: each button needs a tooltip and a visible label, not the logo alone. The existing focus helper does not select text.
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

- Step 1: the 1.8.2.6 output was captured on p620 with the nixpkgs package run from the store, not in a VM. The box was a
  throwaway and nothing was installed.
- Step 4: a complaint about the templates file has its own line under the one that says whose home the box gets. Sharing one
  line hid the second.

## Evidence

- 1 red: `node tests/run.js` → 5 failed
- 1: `node tests/run.js` → 134 passed
- 2 red: `tests/state/run.sh steps-create steps-refused steps-all steps-cancel steps-gap` → 5 failed
- 2: `tests/state/run.sh` → 32 of 32 pass
- 3: `offscreen view run` → l both ways, failure opens the log, the form is left alone, the snippet stays lines, the next job starts on the step
- 3 red: `offscreen view run of #38` → 2 failed: the step face did not shrink on a tiny screen, and the old check expected the log face
- 3: `offscreen view runs of #36, #38 and #43` → 0 failed after the fix, the #38 run now looks at both faces
- 3: `node tests/run.js` → 135 passed
- 4 red: `node tests/run.js` → 6 failed
- 4: `node tests/run.js` → 140 passed
- 4: `offscreen view run` → the --home of five created boxes is right, the line under Distro shows with the cursor on Name, a bad Home plus a missing Name opens Advanced on Name
- 5 red: `node tests/run.js` → 2 failed
- 5: `node tests/run.js` → 141 passed
- 5: `offscreen view run` → buttons and digits only with no boxes, a digit in the filter stays text, a pick by key and by pointer, typing replaces the suggested name and the home follows
- 6: `nix flake check` → all checks passed
- O1: `tests/state/run.sh` → 33 of 33 pass
- O1: `node tests/run.js` → 141 passed, steps read from real 1.8.2.6 and 2.0.0 output
- O2: `offscreen view run` → buttons only without boxes, key and pointer, Enter runs distrobox create --name web with the Ubuntu image and its own home
- O3: `node tests/run.js` → 141 passed, and the offscreen view run lands on Name with Advanced open for a hidden error

## Review triage

- codex-plan r1: 7 findings
- codex-plan r1 F1 [blocker] the home does not follow a name typed later, so the box can share the host's home => fixed (plan/2026-12-30-44-easier-first-box.md)
- codex-plan r1 F2 [blocker] the second log view shows the Nix snippet and would open on the step => fixed (plan/2026-12-30-44-easier-first-box.md)
- codex-plan r1 F3 [blocker] failure, cancel and reopen are not defined or checked => fixed (plan/2026-12-30-44-easier-first-box.md)
- codex-plan r1 F4 the line under Distro is wrong for a clone and for an explicit shared home => fixed (plan/2026-12-30-44-easier-first-box.md)
- codex-plan r1 F5 a hidden error behind an earlier visible one leaves Advanced closed => fixed (plan/2026-12-30-44-easier-first-box.md)
- codex-plan r1 F6 the captures cannot prove an order across two channels => fixed (plan/2026-12-30-44-easier-first-box.md)
- codex-plan r1 F7 the empty state and the text selection need negative checks => fixed (plan/2026-12-30-44-easier-first-box.md)
- codex-diff r1: 7 findings
- codex-diff r1 F1 the line under Distro is wrong for ~/. and for / => fixed (290f154)
- codex-diff r1 F2 cancel from the log never shows Cancelled => fixed (290f154)
- codex-diff r1 F3 a failed job reopens on the step after l => fixed (290f154)
- codex-diff r1 F4 the box number jumps to the last while cancelling => fixed (290f154)
- codex-diff r1 F5 the setup announcement on stdout is not read => fixed (290f154)
- codex-diff r1 F6 the offscreen view checks are not in the repository => rejected: they need the Omarchy shell's own QML, which this repository has no input for; #36, #38 and #43 were checked the same way
- codex-diff r1 F7 the time checks are exact and can fail on a slow machine => fixed (290f154)
