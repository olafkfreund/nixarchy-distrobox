---
status: approved
issue: 48
tiers:
  1: "standard — one shared command prefix, with Node and state tests that fail first"
  2: "light — documentation"
reviewers:
  - "codex (plan) — step 1 changes every distrobox command"
  - "codex (diff) — did not write the code"
files:
  - plan/2026-12-30-48-notify-socket.md
  - Model.js
  - tests/model/*
  - tests/state/*
  - AGENTS.md
  - README.md
  - docs/usage.md
dependencies: []
---

# Plan: a box must not become the desktop's main process

One plan instead of the three artifacts `AGENTS.md` asks for: no step is heavy. The owner chose this form for #38 and
#43; approving this plan accepts it for #48 too.

## Why

A box started from the plugin inherits `NOTIFY_SOCKET` from the desktop's service. podman then makes its
`conmon` that service's main process, and when the box stops, the whole desktop session ends. It happened on p620 on
2026-12-30 at 19:45:20, and it was reproduced in a VM. The cause in the desktop itself is olafkfreund/nixarchy#2474.

`AGENTS.md` tells agents how to work on the plugin and install a test copy, not how to install, configure and use it for
somebody.

## Proposed outcome

- **O1.** No distrobox command from the plugin passes `NOTIFY_SOCKET` on.
- **O2.** Deleting a box started from the plugin leaves the desktop's service running with the same main process.
- **O3.** `AGENTS.md` tells an agent how to install, configure, use and check the plugin for a user.

## Design

- `Model.dbx` starts with `env -u NOTIFY_SOCKET`. Every distrobox command goes through it: version, enter, start, stop,
  delete, upgrade and create. `env -u` works whether or not the variable is set.
- The direct engine calls (`ps`, `inspect`) start no container and stay as they are.
- `AGENTS.md` gets one section, "Installing, configuring and using it", near the top. It holds the commands an agent
  needs and links to `README.md` and `docs/usage.md` for the rest, so the settings table is not kept twice. It says what
  an agent must ask first: a stop ends what runs in the box, and a delete is final. Delete is the `x` key with its
  question; the command interface has `start` and `stopAll` but no delete.

Rejected: clearing the variable once for the whole shell (Quickshell cannot unset its own environment, and other plugins
would still need nixarchy#2474); `podman --sdnotify=ignore` (distrobox gives no way to pass it on `start`).

Risks: a box already started by the old version keeps its hold on the session until the next login. The release note in
the PR says to check the main process first.

## Done when

| Outcome | Proven by | When |
|---|---|---|
| O1 the variable is gone | `node tests/run.js` for every command builder; `tests/state/run.sh basic` with `NOTIFY_SOCKET` set, where the fake distrobox logs it if it sees it | pre-merge |
| O2 the session survives | a VM with a stand-in unit (`Type=notify`, `NotifyAccess=all`, `KillMode=mixed`): for the old and the new argv, a fresh unit and a fresh stopped box. The unit itself runs the exact `Model.startArgv`; `Model.removeArgv` runs outside it. `MainPID` and `InvocationID` are read before the start, with the box seen running, and after the box is seen gone. Old: `MainPID` becomes conmon and the unit fails. New: both values unchanged and the unit active | pre-merge |
| O3 the guide for agents | the section covers install, configure, use and check; each command is run or found in the source, and each action is compared with its entry point (`Panel.qml`, `DistroboxView.qml`) | pre-merge |

## Steps

1. `Model.js` `dbx()`: `["env", "-u", "NOTIFY_SOCKET", …]`, with the reason in a comment. `tests/model/`: the expected
   prefix in `commands.test.js` and `form.test.js`. `tests/state/`: `run.sh` exports a `NOTIFY_SOCKET` that leads
   nowhere, `bin/distrobox` logs `LEAK NOTIFY_SOCKET` when it sees one, and every scenario fails on that line → verify by
   `node tests/run.js` and `tests/state/run.sh`, red first, then the VM run
   Deps: none
   Traps: argv arrays only; `env` options come before the assignments; `omarchy-launch-tui` gets the prefix after its own
   arguments
   Skills: none
2. `AGENTS.md`: the new section, and `-u NOTIFY_SOCKET` with its reason in the rule about the command prefix.
   `docs/usage.md`: a Troubleshooting entry, "The desktop session ended when a box stopped", with the check command.
   `README.md`: the prefix in the `containerManager` row → verify by `nix flake check` and by running the commands that
   change nothing
   Deps: 1
   Traps: the names of other package managers are refused by the flake check, even in text; `CLAUDE.md` imports
   `AGENTS.md`, so the section stays short
   Skills: none

## Post-merge

1. Update the pinned plugin in the NixOS config and deploy it to p620 and razer, through that repository's own issue and
   plan. The owner agreed on 2026-12-30 to release this fix without waiting for #43 and #44.
2. On p620, with the owner's OK: start a box from the plugin and check that the main process is still `start-hyprland`,
   before anything stops that box.

## Tests

`node tests/run.js`; `tests/state/run.sh`; `nix flake check`; `nix flake check --all-systems --no-build`; `nix build` and
`omarchy plugin validate` on the result; the VM run.

## Rollback

Revert the merge commit. Nothing is stored.

## Deviations

None yet.

## Evidence

- 1 red: `node tests/run.js` → 8 failed on the missing `-u NOTIFY_SOCKET`
- 1 red: `tests/state/run.sh basic gap-restart` → both fail on LEAK NOTIFY_SOCKET
- 1: `node tests/run.js` → 126 passed
- 1: `tests/state/run.sh` → 26 of 26 pass with NOTIFY_SOCKET set
- O1: `node tests/run.js` → every command builder has the prefix
- O2: `VM run, old argv` → MainPID 858 bash becomes 976 conmon, unit failed once the box is gone
- O2: `VM run, new argv` → MainPID 857 and InvocationID unchanged, unit active once the box is gone
- 2: `nix flake check` → passes
- 2: `omarchy plugin validate on the built package` → valid
- O3: `actions compared with Panel.qml, DistroboxView.qml and statusJson` → start, stopAll and status exist; create, delete and upgrade have no command that runs them

The VM run for O2: distrobox 2.0.0, podman 6.2.1 with crun, `docker.io/library/alpine:latest`, both cases at the same
time. Each unit was started with `systemd-run --user -p Type=notify -p NotifyAccess=all -p KillMode=mixed` and ran the
start command itself; the delete ran outside it. "Running" was read after the box logged `container_setup_done`, "gone"
after `podman container exists` failed.

```text
old start: setsid env DBX_CONTAINER_MANAGER=podman DBX_NON_INTERACTIVE=0 distrobox enter --name old -T -- true
new start: setsid env -u NOTIFY_SOCKET DBX_CONTAINER_MANAGER=podman DBX_NON_INTERACTIVE=0 distrobox enter --name new -T -- true

case at            unit    InvocationID                      MainPID
new  before        active  dfb2db61e5e949f6802ccacd00e14f29  857 bash
new  box running   active  dfb2db61e5e949f6802ccacd00e14f29  857 sleep (bash replaced itself with exec)
new  box gone      active  dfb2db61e5e949f6802ccacd00e14f29  857 sleep
old  before        active  d2b9124b9c7146819574bbadd0faf49f  858 bash
old  box running   active  d2b9124b9c7146819574bbadd0faf49f  976 conmon
old  box gone      failed  d2b9124b9c7146819574bbadd0faf49f  none
```

## Review triage

- codex-plan r1: 3 findings
- codex-plan r1 F1 an active unit does not prove its main process survived => fixed (plan/2026-12-30-48-notify-socket.md)
- codex-plan r1 F2 delete does exist in the plugin, only not as a command, and the check for O3 would miss that => fixed (plan/2026-12-30-48-notify-socket.md)
- codex-plan r1 F3 podman, not conmon, may send the message => fixed (plan/2026-12-30-48-notify-socket.md)
- codex-diff r1: 2 findings
- codex-diff r1 F1 [blocker] the VM result is only summarised => fixed (plan/2026-12-30-48-notify-socket.md)
- codex-diff r1 F2 an empty lastError does not prove that a start ran => fixed (AGENTS.md)
