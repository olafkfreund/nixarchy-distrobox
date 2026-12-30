---
status: approved
issue: 38
tiers:
  1: "standard — template rules in Model.js with Node tests"
  2: "standard — form rules in Model.js with Node tests, and their wiring"
  3: "standard — how homes are read and named; the delete itself does not change"
  4: "standard — when an error is cleared, and what the bar and popup show"
  5: "light — documentation"
reviewers:
  - "codex (plan) — four steps are standard"
  - "codex (diff) — did not write the code"
files:
  - plan/2026-12-30-38-correctness-fixes.md
  - Model.js
  - DistroboxState.qml
  - DistroboxView.qml
  - CreateForm.qml
  - LogView.qml
  - Panel.qml
  - tests/model/*
  - tests/state/*
  - docs/usage.md
  - README.md
dependencies: []
---

# Plan: correctness fixes from the full review

`AGENTS.md` asks for an intent, a spec and a plan. The owner chose one plan for this issue on 2026-12-30, because it is
a list of small fixes. All steps are done by the manager, in order, in one session.

## Why

The review of the whole plugin found eleven small faults. None can destroy a box, but they hide errors, name the wrong
home directory in the delete question, or make a feature unusable.

## Proposed outcome

- **O1.** A template with `clone=` can be picked, and the form says so if its source box is missing or running.
- **O2.** Two sections with the same name are both refused with a reason, and so is a section that includes a broken one.
- **O3.** The delete question names the home of exactly that container, or says that it could not be read.
- **O4.** An error that arrives while no surface is open is still there at the next opening.
- **O5.** With `hideWhenEmpty`, the bar icon stays visible while the engine cannot be reached.
- **O6.** The form refuses a `~` path when the expanded path has characters distrobox cannot take, and package names that
  start with `-`.
- **O7.** `p` works for image names up to 255 characters, and says why when it cannot make a snippet.
- **O8.** Parse errors of the templates file as a whole are shown on the **Start from** row.
- **O9.** The bar popup keeps its content inside the screen.
- **O10.** The disabled Image field cannot be selected while cloning, by key or by mouse.

## Design

- **Clone (O1).** `fileTemplates` runs `validateForm` with an empty list of boxes, so every clone fails. The source box
  is judged by the form, against the real list, as a taken name already is. In `fileTemplates` only the name's shape is
  checked (`isBoxName`). `revealTemplateErrors` also opens Advanced for a clone error.
- **Same name twice (O2).** 1.8 creates both, 2.0 merges them, so there is no right answer: refuse both, and refuse an
  include of such a name. `resolveSection` also returns the errors of a section it includes, with that section's name.
- **Homes (O3).** The cache key becomes the list of container IDs, and `homes` maps a full ID to a home. `HOME_FORMAT`
  prints `{{.Id}}` where it printed the name; list and inspect print the same 64 characters on podman and docker
  (tried on both). The inspect still takes names: a box replaced meanwhile answers with its new ID and its new home. When the inspect
  exits non-zero the key is forgotten, so the next poll asks again. Without a known home the question says: "Its home
  directory could not be read; it is kept."
- **Errors (O4).** `reset()` clears the error when a surface opens. `dismiss()` does it instead, when the surface
  closes: what was on screen has been seen, what came later has not. `Menu.close()` also calls it when the menu is
  already closed, so the view remembers that `reset()` ran and a second `dismiss()` clears nothing. No new key.
- **Bar (O5).** `Model.barShown(hideWhenEmpty, total, reachable)`.
- **Paths (O6).** `validateForm` gets `hostHome` as a fourth argument and checks each `~` path again after
  `expandHome`. Without a `hostHome` nothing changes. `createArgv` passes it, so the command is refused too.
- **Images (O7).** `normalizeBox` keeps 255 characters, the limit of `isImageRef`, instead of 160.
  `promoteSnippet` returns null for an image known only by its digest: `sha256:` and 64 characters look like a name and
  a tag to `isImageRef`, and no other machine can pull it. `promote` puts a reason in the error line when it gets null.
- **Popup (O9).** `Panel.qml` passes `availableHeight` from `panel.availableCardHeight - panel.verticalContentInset`,
  which depend on the screen only, so no binding loop. Today's limit of `Style.space(520)` for the popup's list, form
  and log stays as the upper bound; the menu keeps using all it is given. `LogView` and `CreateForm` add their own title
  and hint on top of `maxHeight` today, so both would still be too tall: `maxHeight` becomes the limit for the whole
  component, and each takes its fixed parts off. This makes the menu exact too.
- **Focus (O10).** `Model.inertField(field, form)` replaces the two separate rules in `CreateForm.qml`, and
  the row's `MouseArea` asks it too.

Rejected: clearing the error with Esc (an extra key press to close, for every error); keeping the first of two sections
with the same name (it silently ignores the second); a retry timer for homes (the list is already polled).

Risks: a failing inspect now runs again at every poll until it succeeds, which is one more engine call per poll. An
error seen in the popup is gone when the popup closes, also if the menu is opened next.

## Done when

| Outcome | Proven by | When |
|---|---|---|
| O1 a clone template can be picked | Node tests on `fileTemplates` and `validateForm`; offscreen form run | pre-merge |
| O2 same-name and broken includes are refused | Node tests | pre-merge |
| O3 the delete question names the right home | Node tests; state scenarios `home-recreated` and `home-retry` | pre-merge |
| O4 a late error survives until the next opening | offscreen view run: open, close, error, close again, open | pre-merge |
| O5 the icon stays while the engine is down | Node test on `barShown` | pre-merge |
| O6 expanded paths and `-` packages are refused | Node tests with hostile input | pre-merge |
| O7 `p` works with long image names | Node test with a 255-character name; offscreen view run for the reason | pre-merge |
| O8 file errors are shown | offscreen form run | pre-merge |
| O9 the popup fits the screen | offscreen view run with 400 pixels: list, long log and full form stay inside, and the last form field can be reached | pre-merge |
| O10 the Image field cannot be selected | Node test on `inertField`; offscreen form run with keys and a click | pre-merge |

## Steps

Every step starts with its tests, run once to see them fail.

1. `Model.js` 1369-1405 (`assembleSection`, `resolveSection`) and 1470-1493 (`fileTemplates`), `CreateForm.qml` 171-176
   (`revealTemplateErrors`): clone sources, same-name sections, errors of included sections. Verify by
   `node tests/run.js` with new cases in `tests/model/assemble.test.js`: a clone template is usable; a clone name that
   is no box name is not; both of two `[a]` are refused; `include=a` of a doubled `[a]` is refused; a broken line in a
   section two includes deep is reported.
   Deps: none
   Traps: an entry's `reasons[0]` is what the form shows, so the most useful reason comes first
   Skills: none
2. `Model.js` 969-971 (`isPackageList`), 1058-1129 (`validateForm`, `createArgv`) and a new `inertField`;
   `CreateForm.qml` 68 (`check` gets `hostHome`), 118-141, 335-337 and 353-358; `hostHome` and `fileErrors` passed in from `DistroboxView.qml` 516-535; the
   notice at `CreateForm.qml` 510-515 shows `templateNotice`, else the first file error. Verify by `node tests/run.js`
   with rows for `~/x` under homes with a space, a colon, a quote and `$(id)`, in **Home** and in both halves of a
   volume; `-y` and `--root` as packages while `@group`, `g++` and `a-b` pass; and `inertField` for image, unshare and
   an ordinary field.
   Deps: 1
   Traps: every form field needs its hostile-input row (AGENTS.md); `applyTemplate`'s own packages must still pass
   Skills: none
3. `Model.js` 215 (`HOME_FORMAT`), 231-242 (`parseHomes`), 281-304 (`normalizeBox`: home by full ID, image up to 255)
   807-808 (`promoteSnippet`) and 850-856 (`removeMessage`); `DistroboxState.qml` 172-182, 511-517 and 521-531. Verify by `node tests/run.js`, and
   `tests/state/run.sh home-recreated home-retry`: a box deleted and made again with the same name shows its new home;
   an inspect that fails once is asked again, and the home then appears. `stale-homes` still passes. Both scenarios are
   in the default list of `run.sh`, and the fake `tests/state/bin/podman` prints IDs and plays the replacement and the
   failure. `delete-engine-changed` forbids any inspect with `{{.Id}}`: narrow it to the detached one a delete starts.
   Node rows for `p`: a 255-character name, a bare `sha256:` digest (refused) and `name@sha256:` (accepted).
   Deps: 2
   Traps: the list and inspect must print the same full ID (true on podman 6 and docker, tried)
   Skills: none
4. `DistroboxView.qml` 82-84 (`availableContent`), 156-169 (`reset`), 222-229 (`promote`), 232-235 (`dismiss`);
   `LogView.qml` 33, 42, 119 and `CreateForm.qml` 39, 306 (heights);
   `Panel.qml` 89 (`visible`) and 111-118 (`availableHeight`); `Model.js` new `barShown`. Verify by `node tests/run.js`,
   and offscreen: an error set while closed survives a second `dismiss()`, is there after `reset()` and gone after the
   next `dismiss()`; the heights of O9; `p` on a box with a
   `sha256:` image shows a reason.
   Deps: 3
   Traps: bindings flow downwards only (`DistroboxView.qml` 51-78); no hardcoded colours
   Skills: none
5. `docs/usage.md` (templates, delete question, errors) and `README.md` 158 (`hideWhenEmpty`). Verify by
   `nix flake check` and reading the changed lines against the behaviour.
   Deps: 4
   Traps: a user-visible change updates both files in the same PR
   Skills: none

## Post-merge

1. On p620, once the config repo pins the new plugin or a copy is installed as in AGENTS.md: open the popup with a long
   log and with the form's Advanced part open. It stays on the screen and the shell log has no binding loop.

## Tests

```bash
node tests/run.js
tests/state/run.sh
nix flake check
nix flake check --all-systems --no-build
nix build && omarchy plugin validate "$(readlink -f result)"
```

All pass. The offscreen form and view runs use the installed Omarchy `Ui` and `Commons` modules and a scratch shell
file; they are not added to the repository, as for #36 and #37.

## Rollback

Revert the merge. Nothing is stored on disk and no command that changes a box is different.

## Deviations

- Step 4: the old floor of `Style.space(120)` for the variable part of the view is gone. On a very short screen it made
  the popup and the menu taller than their budget. Found in the diff review.

## Evidence

- 1 red: `node tests/run.js` → 3 failed: clone template, same name twice, broken include
- 1: `node tests/run.js` → 121 passed
- 2 red: `node tests/run.js` → 3 failed: expanded paths, option-like packages, inertField
- 2: `node tests/run.js` → 124 passed
- 3 red: `node tests/run.js` → 4 failed; `tests/state/run.sh home-recreated home-retry` → both fail, the old home stays
- 3: `node tests/run.js` → 125 passed
- 3: `tests/state/run.sh home-recreated home-retry stale-homes delete-engine-changed` → all pass
- 3: `podman and docker: list ID compared with inspect .Id` → the same 64 characters
- 4 red: `offscreen view run on the code of step 3` → 4 failed: late error, reason for p, log and form 442 pixels high of 400
- 4: `offscreen view run` → all pass; log and form exactly 400 pixels high; no binding loop
- 4: `node tests/run.js` → 126 passed
- 4: `tests/state/run.sh` → 26 of 26 pass
- O1: `offscreen view run` → a clone template is picked and its missing source is shown at once
- O2: `node tests/run.js` → same name twice and broken includes refused
- O3: `tests/state/run.sh home-recreated home-retry` → both pass
- O4: `offscreen view run` → open, close, error, close again, open: the error is there
- O5: `node tests/run.js` → barShown passes
- O6: `node tests/run.js` → six hostile home directories refused
- O7: `node tests/run.js` → a 255-character name gives a snippet, a bare digest does not
- O8: `offscreen view run` → the error of a stray line is on the Start from row
- O9: `offscreen view run` → view 400 of 400 pixels, last form field inside
- O10: `offscreen view run` → Down, Up and a click do not select Image while cloning
- 5: `nix flake check` → passes
- 5: `nix flake check --all-systems --no-build` → passes
- 5: `omarchy plugin validate on the built package` → valid
- 4: `node tests/run.js after the diff review` → 126 passed, with a home ending in a space and a registry called sha256
- 4: `tests/state/run.sh after the diff review` → 26 of 26 pass
- 4: `offscreen view run, 170 pixels and a wrapped error` → only the fixed parts remain, no overflow from the log

## Review triage

- codex-plan r1: 6 findings
- codex-plan r1 F1 a bare sha256 digest still gives a snippet => fixed (plan/2026-12-30-38-correctness-fixes.md)
- codex-plan r1 F2 title and hint of the log and the form are outside the height budget => fixed (plan/2026-12-30-38-correctness-fixes.md)
- codex-plan r1 F3 what the home inspect takes is unclear, and a state check forbids its format => fixed (plan/2026-12-30-38-correctness-fixes.md)
- codex-plan r1 F4 closing the menu twice loses an unseen error => fixed (plan/2026-12-30-38-correctness-fixes.md)
- codex-plan r1 F5 a click still selects the disabled Image row => fixed (plan/2026-12-30-38-correctness-fixes.md)
- codex-plan r1 F6 two line references are wrong or missing => fixed (plan/2026-12-30-38-correctness-fixes.md)
- codex-diff r1: 4 findings
- codex-diff r1 F1 a home directory ending in a space passes the path check without its space => fixed (Model.js)
- codex-diff r1 F2 an image from a registry host called sha256 is taken for a bare digest => fixed (Model.js)
- codex-diff r1 F3 the floor of 120 makes the view taller than a very short screen => fixed (DistroboxView.qml)
- codex-diff r1 F4 each section lookup collects every match, slow in a huge file => fixed (Model.js)
