---
status: approved
issue: 36
intent: intent/2026-12-30-36-safety-fixes.md
---

# Spec: act only on the box shown, and never lose the lock or the keyboard

## What was measured first

`DistroboxState.qml` runs headless under Quickshell with fake `podman`,
`docker` and `distrobox` commands on `PATH`. Three faults were reproduced:

| Fault | Seen |
|---|---|
| Engine switched during a poll | engine `docker`, boxes `pod1,pod2`, which are podman's |
| `K` between two boxes of an upgrade-all | `cancelling` stays true; the next upgrade-all stops after one box with the lock held and nothing running |
| Cancel of a command that ignores TERM | lock still held; `running` stays true and `processId` stays valid until a group KILL ends it |

The two view faults (delete question, keys) were only read in the code.

## Design

### 1. Results belong to the engine that was asked (O1)

`listProcess` and `homesProcess` each remember the engine they were started
for. When either exits and that engine is no longer the current one, its
result is dropped, and a dropped list starts a new one at once. An engine
change also sets `everLoaded` to false, so the list says "Loading…" and not
"No boxes yet".

### 2. A delete is tied to one container (O2)

The question captures the box's name, its container ID and the engine. On yes:

1. If the engine changed, nothing runs and the panel says why.
2. Otherwise the delete becomes two steps under one lock, like a restart:
   `<engine> inspect` for the container ID of that name, then `distrobox rm`.
   The second step runs only if the ID is the one in the question. If not:
   "NAME was replaced since you were asked; nothing was deleted".

`distrobox rm` accepts only names, so the ID has to be checked separately.
Stop all captures the engine too and refuses if it changed.

### 3. Every operation has a number (O3)

Starting an operation and cancelling one both increase a counter. A deferred
"start the next step" callback keeps the number it was made under and does
nothing if the counter has moved on. So it can neither read an emptied queue
nor pick up a step of a later operation.

If `K` finds no process running, there is no exit to wait for, so the cancel
is finished on the spot: `cancelling` and the pending names are cleared and
the list is refreshed. Starting an operation also clears `cancelling`.

The lock itself stays derived from the processes and queues, as in #20.

### 4. One function decides who has the keyboard (O4)

A new `Model.keyOwner()` takes the mode, whether the question or the sheet is
open, and whether the filter had the keyboard. Its order is: question, then
sheet, then the open mode. `focusForMode()` uses it, so the delayed focus
calls that exist today cannot take the keyboard from an open question.

- Opening the question or the sheet moves the keyboard to it. While a question
  is open, every key stops there, including ones it does not use.
- The key catcher works for the sheet in every mode, not only over the list.
- Closing either returns the keyboard to the filter, the current form field,
  the log or the list. The form's contents are not touched.
- Opening the form by IPC closes a question that is open.

### 5. TERM, then KILL after 10 seconds (O5, O6)

A cancel that signals a live process starts a 10 second timer and remembers
that process ID. If the same process is still running when it fires, its group
gets KILL. The timer stops as soon as the process exits, so a reused ID is
never signalled. The panel then says that the command had to be killed.

`Model.killGroupArgv` takes the signal, allows only TERM and KILL, and refuses
any process ID below 2.

### 6. Tests

- Decisions are pure functions in `Model.js` with Node tests.
- New `tests/state/`: the headless run described above, with the fake commands,
  covering faults 1 to 3 and 5. It was tried in the Nix build sandbox and
  works there, so it joins `nix flake check` and therefore CI. It uses the
  `quickshell` package from nixpkgs for the check only. The plugin package
  itself gains no dependency.

## Alternatives rejected

- **Close the question when the list changes under it.** It leaves the time
  between the last poll and the delete open, and a dialog that vanishes is
  confusing.
- **Delete with `<engine> rm ID`.** It skips distrobox's own cleanup of
  exported apps and the menu entry.
- **A flag for "cancel pending".** #20 chose a derived lock because flags get
  stuck. This fault is one.
- **Hide Stop all while the form is open.** It fixes one way in and leaves the
  sheet and the filter.
- **KILL at once.** The engine could not clean up a half-made box.

## Risks

- KILL can leave a partly pulled image or a half-made box. It follows only a
  cancel by the user that was ignored for 10 seconds. `docs/usage.md` will say
  so.
- If the command itself exits on TERM but something it started does not, that
  child is left running, as today. Signalling the group after its leader is
  gone could hit a reused ID, which O6 forbids.
- A few milliseconds remain between the ID check and the delete.
- Focus changes can only be checked on a live desktop, so O4 depends on a
  manual pass as well as its Node test.

## Verification

- O1: `tests/state` switches engine during a slow list; no old box appears, and the new engine's list arrives without waiting for the next poll.
- O2: `tests/state` with a matching ID deletes, with a different ID runs no `rm`; Node test for the engine check; live check on podman and docker that `inspect` prints the ID in the expected form.
- O3: `tests/state` cancels between two steps of an upgrade-all and of a restart; the lock is free, no step follows, and the next upgrade-all reaches its last box and reports a failure.
- O4: Node tests of `keyOwner` for every mode; live, Enter on Cancel over a filled form creates nothing and the text is still there; the same for the sheet over the form, the log and the filter.
- O5: `tests/state` with a command that ignores TERM; the lock is held before the wait ends and free after it. The test shortens the wait.
- O6: Node tests refuse 1, 0, negatives, text and other signals; `tests/state` checks that an exit during the wait means no KILL is sent.
