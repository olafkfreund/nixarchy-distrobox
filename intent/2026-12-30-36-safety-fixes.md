---
status: draft
issue: 36
author: olafkfreund
---

# Intent: act only on the box shown, and never lose the lock or the keyboard

## Problem

Five faults let the plugin do something the user did not ask for, or stop it
from working. None depends on the distrobox version.

1. **Wrong engine's boxes.** Changing the engine while a poll runs shows the
   old engine's boxes under the new one, until the next poll. Deleting one
   deletes the new engine's box of the same name, if there is one.
2. **Delete remembers only a name.** If the box is replaced, or the engine
   changes, while "Delete?" is on screen, saying yes deletes a box the
   question was not about.
3. **Cancel can get stuck.** A restart or an upgrade of all boxes runs several
   commands. Pressing `K` in the short gap between two of them leaves the
   cancel pending. The next failure is then hidden, or the next upgrade of all
   boxes stalls until `K` is pressed again.
4. **Keys go to a hidden form.** With the create form open, click Stop all and
   press Enter on Cancel. The form behind the question is submitted, and a box
   is created. The `?` sheet has the same gap.
5. **Cancel asks only once.** It sends TERM and waits. A command that ignores
   TERM keeps the lock until the shell is restarted.

Faults 1 to 4 were found by reading the code. They have not been reproduced on
a running shell yet.

## Proposed outcome

- **O1.** After the engine setting changes, no box from the old engine is listed, whatever was running at that moment.
- **O2.** Accepting a delete removes only the box the question was about. If that box was replaced or the engine changed, nothing is deleted and the panel says why.
- **O3.** Pressing `K` at any point of a restart or an upgrade of all boxes frees the lock, starts no further step, and does not hide the next failure.
- **O4.** While a question or the `?` sheet is open, every key goes to it, from the list, the filter, the form and the log. Closing it returns the keyboard to where it was, with the form's contents kept.
- **O5.** A cancelled command that ignores TERM is killed after a short wait, together with what it started, and the lock is freed.
- **O6.** No cancel can signal anything outside the command it is cancelling.

## Affected users and systems

Everyone using the bar popup or the menu, on podman or docker. Expected files:
`Model.js`, `DistroboxState.qml`, `DistroboxView.qml`, `tests/model/` and
`docs/usage.md`.

## Constraints

- The lock stays derived from the running processes, never a flag (#20).
- The decisions go in `Model.js` with Node tests; QML only wires them.
- One mutation at a time, and argv arrays only, as `AGENTS.md` says.
- Must work on distrobox 1.8 and 2.0. Supporting 2.0 itself is #37.
- KILL gives a command no chance to clean up, so it must never be the first
  signal.

## Open questions

1. How long should cancel wait before KILL? Suggested: 10 seconds, so that an
   engine has time to stop a pull and clean up.
