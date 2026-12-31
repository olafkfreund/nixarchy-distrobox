# AGENTS.md

Instructions for any AI agent working in this repository: Claude Code, Codex, Copilot,
Gemini or others. `CLAUDE.md` and `.github/copilot-instructions.md` point here. This
file is the single source. When anything disagrees with it, this file wins.

## What this repository is

`nixarchy.distrobox` is an [Omarchy](https://omarchy.org/) shell plugin written in
Quickshell QML. It manages [distrobox](https://distrobox.it/) containers through two
surfaces:

- **a bar widget**, whose popup sits under the glyph (`Panel.qml`);
- **a full-screen keyboard menu** (`Menu.qml`).

It lists boxes and can:

- create a box from a form that covers every `distrobox create` flag;
- enter, start, stop, restart, upgrade or delete a box.

Create and upgrade show their current step in the panel, with the full log on `l`.

`flake.nix` packages the plugin for NixOS and nixarchy. The user guide is
[`docs/usage.md`](docs/usage.md). The design is in `intent/`, `spec/` and `plan/`.

## Installing, configuring and using it

For an agent that sets the plugin up or uses it for somebody. `README.md` and
`docs/usage.md` have the details; the rest of this file is about changing the code.

**Install.** `distrobox` (1.8.2 or 2.0) and `podman` or `docker` must be on `PATH`.
- **NixOS (nixarchy):** add the flake input and set
  `programs.nixarchy.plugins."nixarchy.distrobox".src`, as in `README.md` under
  Installation. The user rebuilds.
- **Without Nix:** `omarchy plugin add https://github.com/olafkfreund/nixarchy-distrobox`.
- **Then, once:** `omarchy plugin enable nixarchy.distrobox`. This puts the glyph in
  the bar.

**Configure.** Settings are inline on the plugin's entry in the bar layout of
`~/.config/omarchy/shell.json`, or in the bar widget's settings (Super+Alt+B). The
table is in `README.md` under Settings. The user's own templates go in
`~/.config/distrobox/boxes.ini`; `docs/usage.md` lists what is refused there.

**Use.**
```bash
omarchy-shell shell toggle nixarchy.distrobox '{}'                # the menu
omarchy-shell shell toggle nixarchy.distrobox '{"create":true}'   # the create form
omarchy shell nixarchy.distrobox.bar open                         # the popup
omarchy shell nixarchy.distrobox.bar start <name>
omarchy shell nixarchy.distrobox.bar status                       # JSON
```
- The `nixarchy.distrobox.bar` target answers only while the glyph is in the bar.
- `start` returns at once, and is refused while another change runs. Read `status`
  first and go on only when `mutating` is false. Afterwards wait until it is false
  again, then check the box itself with
  `podman ps --filter label=manager=distrobox` (or `docker`). `lastError` is shared
  by everything the plugin does, so an empty one proves nothing.
- There is no command for create, delete or upgrade. The user does those in the
  menu, where each value is checked and a delete is confirmed.

**Ask the user first** before `stopAll` or stopping a box (it ends what runs in it)
and before deleting one (it cannot be undone; the home directory is kept unless
**Delete with home** is chosen).

**Check that it works.** `omarchy plugin list` shows it as enabled, and `status`
names the engine, the distrobox version and the boxes. If something is off, see
Troubleshooting in `docs/usage.md`.

## Layout

| Path | Owns |
| --- | --- |
| `Model.js` | All logic: parsing engine output, rows, validation, and every command's argv. Pure `.pragma library` with no QML, tested under Node. |
| `qmldir` | Declares `DistroboxState` a singleton, so the bar and the menu share one instance. |
| `DistroboxState.qml` | Data, polling, the operation lock, the stream log, and every `Process`. |
| `DistroboxView.qml` | Interaction: modes (list / form / log / snippet / export), cursor, filter, confirmations, keys. Shared by both surfaces. |
| `BoxList.qml`, `CreateForm.qml`, `ExportView.qml`, `LogView.qml`, `ShortcutSheet.qml` | Drawing pieces used by the view. |
| `Panel.qml` | The bar widget host: glyph, `KeyboardPanel` popup, and IPC target `nixarchy.distrobox.bar`. |
| `Menu.qml` | The full-screen menu host (manifest kind `menu`). It scales the view 1.45×. |
| `manifest.json` | Plugin id `nixarchy.distrobox`, kinds `menu` + `bar-widget`, settings schema. No `keepLoaded`: the view loads on first open. |
| `flake.nix` | The package (an explicit `files` list, copied as real files) and `checks.<system>.default`. |
| `share/omarchy-menu.jsonc` | The Omarchy menu row users paste in. |
| `tests/` | Node tests for `Model.js` (`tests/run.js`), and `DistroboxState.qml` run headless with fake engines (`tests/state/run.sh`). `tests/fixtures/` is real distrobox output. |
| `intent/`, `spec/`, `plan/` | Design artifacts for each task. See Workflow. |

## Commands

```bash
node tests/run.js                              # Model tests
tests/state/run.sh                             # DistroboxState under headless Quickshell; needs qs
nix flake check                                # tests + manifest, entry points, no symlinks, no pacman/yay, no hex colours
nix flake check --all-systems --no-build       # aarch64 evaluates
nix build                                      # the plugin folder, exactly as nixarchy links it
omarchy plugin validate "$(readlink -f result)"
```

To see the repo the way `omarchy plugin add` would, validate a fresh clone rather than
the working tree. The `result` link that `nix build` leaves behind is a symlink, so
validating `.` fails once you have built:

```bash
d=$(mktemp -d) && git clone -q . "$d/p" && rm -rf "$d/p/.git" && omarchy plugin validate "$d/p"
```

## Verifying live (on a nixarchy desktop)

1. **Install a copy** (a symlinked checkout does not reload on `rescanPlugins`):
   ```bash
   rm -rf ~/.config/omarchy/plugins/nixarchy.distrobox
   cp -rL result ~/.config/omarchy/plugins/nixarchy.distrobox
   chmod -R u+w ~/.config/omarchy/plugins/nixarchy.distrobox
   ```
   Then enable it once: `omarchy plugin enable nixarchy.distrobox`.
2. **Restart the shell** with `omarchy-restart-shell`, then wait until
   `omarchy-shell shell ping` answers.
3. **Check the log for errors.** Get the instance from `qs list --all`, then run
   `qs log -i <instance>`.
4. **Open each surface:**
   - the menu: `omarchy-shell shell toggle nixarchy.distrobox '{}'`, or
     `'{"create":true}'` to open straight into the form;
   - the popup: `omarchy shell nixarchy.distrobox.bar open`.
5. **Confirm what is up** with `hyprctl layers -j`. The menu's namespace is
   `nixarchy-distrobox-menu`.
6. **Before stopping or removing a box**, check that the desktop's main process is
   still its own. This must print `start-hyprland`, not `conmon`:
   ```bash
   ps -o comm= -p "$(systemctl --user show -p MainPID --value omarchy-hyprland.service)"
   ```
7. **Test boxes:** name them `t1`, `t2` and so on, and remove them with
   `distrobox rm` when done.

## Retaking the captures

Real captures only, and never of anything but the plugin, `demo-*` boxes and
the wallpaper:

**Use a disposable desktop**, so that nobody's own desktop is used or shown:
`nixarchy vm create NAME --template nixarchy-clone`, then
`nixarchy vm run --detach --no-ssh-agent --no-gpg-agent NAME`.
- `nixarchy vm exec` sets no-new-privileges, which breaks podman and `sudo`. Run
  everything through `systemd-run --user --pipe --wait` in the guest.
- The guest's disk is 4 GB of memory. Before the first pull, put an ext4 image on
  `/mnt/host` and bind it over `~/.local/share/containers`.
- Install the build you are about to release as in Verifying live, and `diff -r` it
  against `nix build`'s result before the first shot.
- `wl-screenrec` needs a hardware encoder. Put `wf-recorder` on `PATH` instead;
  `capture.sh --tour` uses it when it is there.
- A box started through `systemd-run` stops with it. Start `demo-fedora` again with
  the plugin's `start` after `--setup`.
- Run `omarchy-toggle-idle stay-awake`, or the screensaver covers a long first start.
  Do it before anything slow, or the lock screen comes first, and again after the
  last shell restart. Disable the dock and
  other floating plugins, and take `empty.png` before `--setup`:
  only a machine with no box at all shows the distro buttons.

Then, there or on a real desktop:

1. **Stage.** Run `docs/capture.sh --setup`. It refuses if any `demo-*` box or
   home already exists, and it saves `shell.json` and `omarchy-menu.jsonc`.
   Note the current workspace on each monitor and the do-not-disturb state
   (`omarchy-shell notifications isDnd`), then turn do-not-disturb on
   (`setDnd true`).
2. **Clear the screen.** Put every monitor you capture on an empty workspace
   (`hyprctl dispatch 'hl.dsp.focus({ workspace = "31" })'`). Park the pointer
   (`hyprctl dispatch 'hl.dsp.cursor.move({ x = …, y = … })'`), then *reopen*
   the surface. Moving the pointer by dispatch does not clear a hover
   tooltip.
3. **Drive the surfaces.**
   - Open them with IPC, and send keys with `wtype`, **only while a plugin
     layer is up**. Check `hyprctl layers -j` for `omarchy-keyboard-panel` or
     `nixarchy-distrobox-menu` before every key: `wtype` types into whatever
     has focus.
   - The owner must not be using the desktop. If a workspace changes under
     you, stop.
   - Take stills with `docs/capture.sh --shot NAME X,Y WxH`.
   - Record with `wl-screenrec -g …`. It refuses a region that crosses an
     output edge by even one pixel.
4. **Encode.** WebM (VP9, `-crf 40`) and MP4 (H.264, `-crf 28`). Look at
   every still, and at a frame sheet of every video
   (`ffmpeg -vf fps=1,scale=…,tile=…`), before committing.
   - **The showcase video** (`docs/img/showcase.*`): `docs/capture.sh --setup
     showcase`, move `~/.config/distrobox/boxes.ini` away (the form lists it),
     set the monitor to 1920x1080 at scale 1.6, restart the shell, then
     `docs/showcase.sh take DIR` with `SHOWCASE_LAUNCHER='omarchy-shell
     omarchy.dock apps'` and `SHOWCASE_LAUNCHER_LAYER=omarchy-dock-apps`. The app
     grid belongs to the dock, so leave that on. On the host:
     `docs/showcase.sh edit DIR`, then an animated WebP for the README (1100 wide,
     8 fps, quality 55), because GitHub does not play a video from the repository.
5. **Tear down.** Run `docs/capture.sh --teardown`, restore do-not-disturb and
   the workspaces, and diff the box list and both config files against a
   snapshot taken before step 1. `docs/img/` must stay under 8 MB, and CI
   enforces it: it ships inside every `omarchy plugin add` clone.

## Rules

Each rule records a real failure or a hard constraint:

- **No symlinks anywhere in the repository.** `omarchy plugin add` clones this repo
  *as* the plugin folder, and `omarchy-plugin-validate` refuses any symlink inside
  it. That is why `CLAUDE.md` imports `AGENTS.md` instead of linking to it.
- **No hardcoded colours.** Use `Color.*`, `Style.*` and `Border.*` tokens, so themes
  switch cleanly. `nix flake check` fails on `"#rrggbb"`.
- **No `pacman` or `yay`**, not even in comments. nixarchy fails the rebuild on them.
- **A new runtime file goes in the `files` list in `flake.nix`**, or it is not in
  the package.
- **Run external commands by name from `PATH`.** Never wrap or bundle them. A
  missing command fails silently inside a QML `Process`, so document it as a
  requirement.
- **Argv arrays only, never `sh -c`.** Every command is built in `Model.js` as an
  array and returns `null` on invalid input.
- **Every form field is allowlisted for its host quoting context.**
  `distrobox-create` runs `eval ${cmd}` on the host. Some fields land unquoted,
  some inside `"…"` and some inside `'…'`. So one argv element per field does not
  protect the host. `Model.validateForm` owns the rules. Any new field needs its
  own rule and a hostile-input test row.
- **Every distrobox argv starts with `env -u NOTIFY_SOCKET
  DBX_CONTAINER_MANAGER=<engine> DBX_NON_INTERACTIVE=0`.** The bar inherits
  `NOTIFY_SOCKET` from the desktop's service. A box started with it can become that
  service's main process, and stopping the box then ends the user's session. The
  engine is captured when the operation starts. Without it, a docker user's stop
  or delete can hit a podman box with the same name. An inherited
  `DBX_NON_INTERACTIVE=1` makes `enter` create a missing box.
- **An exit code of 0 is not success.** distrobox 1.8 and 2.0 differ in codes,
  channels and wording; match what they print (`tests/fixtures/` holds the real
  output of both), not the version.
- **A home directory is deleted only through `Model.homeStep`.** It surveys every
  container, its mounts, the real paths and this machine's mount table before the
  question, after the yes and after the box is gone, and refuses on anything unexpected. Never use
  distrobox's `--rm-home`: 1.8 ignores it, and 2.0 deletes a parent of the user's
  home or another box's home. A change there needs a refusal test in
  `tests/model/home.test.js`.
- **One mutation at a time, via the singleton.** Start, stop, restart, remove,
  create and upgrade are refused while another mutation runs, from either
  surface. Listing never locks.
- **Start is `distrobox enter -T -- true`, not `<engine> start`.** A box that
  `ps` reports as running may not have finished its first-run setup yet.
- **Lists read through a QObject `var` property are Qt sequence wrappers, not JS
  arrays.** Check `length`, not `Array.isArray` (see `Model.settingsFor`).
- **The surfaces are keep-loaded.** `open()` resets the view and then focuses
  whatever belongs to the *final* mode, via `Qt.callLater`. It never touches the
  stream or the log.
- **Nothing polls while every surface is closed.** The bar's slow poll for the
  glyph is the only exception.
- **Logic goes in `Model.js`, with a Node test.** Keep QML to drawing and wiring.
- **A user-visible change updates `docs/usage.md` and the README in the same PR.**

## Workflow

Any task that is tracked as an issue, or that touches more than one file, goes
through three artifacts named with the slug `YYYY-MM-DD-<issue>-<slug>`. Typos,
lock bumps and one-line config changes are exempt.

1. `intent/<slug>.md` (why), committed as `status: draft`. Stop for the owner's
   review.
2. After approval, `spec/<slug>.md` (what). Stop.
3. After approval, `plan/<slug>.md` (how, self-contained). Stop.
4. Implement only once the plan is `status: approved`.

- Never approve an artifact yourself.
- Record each approval as its own commit, for example
  `docs(plan): approve <slug> (#N)`.
- Make one commit per plan step, and cite the step.
- If the work deviates from the plan, update `plan/` in the same commit as the
  code.
- The PR links all three artifacts and closes the issue. Review compares the diff
  to `plan/`.

Branches are named `feat|fix|docs/<issue>-<slug>`. Commit subjects use Conventional
Commits (`feat:`, `fix:`, `docs:`, `build:`, `ci:`, `refactor:`), each with the
issue number.

## Known follow-ups

- `--root` boxes.
- Wire p620 and razer to this flake.
