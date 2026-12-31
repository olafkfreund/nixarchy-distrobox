---
layout: manual
title: The manual
permalink: /usage/
---

# Using nixarchy.distrobox

A walkthrough, from installing the plugin to fixing the usual problems. The
reference tables (every key, every setting, IPC) are in the
[README](https://github.com/olafkfreund/nixarchy-distrobox/blob/main/README.md).

## What it is

Distrobox runs other Linux distributions in containers that share your home
directory, so you can use an Ubuntu or Arch toolchain on NixOS. This plugin
puts those boxes on the Omarchy bar and behind a key. It lists them, and lets
you create, enter, start, stop, upgrade and delete them without a terminal. The
one exception is entering a box, which opens a terminal by design.

## Requirements

- **`distrobox`** on your `PATH`, version 1.8.2 or 2.0. Nothing needs setting:
  the plugin asks which one it is each time a surface opens.
- **A container engine:** `podman` (the default) or `docker`. The plugin reads
  the list from this engine, and runs every distrobox command with
  `DBX_CONTAINER_MANAGER` set to it, with `DBX_NON_INTERACTIVE=0`, and without
  `NOTIFY_SOCKET`.
- **`omarchy-launch-tui`** opens the terminal for Enter. **`wl-copy`** copies
  names and snippets. Omarchy ships both.
- **`setsid`** (util-linux) and **`kill`** (coreutils), so that cancelling with
  `K` stops the engine the command started, and not just the command.

A command that is missing fails silently inside the shell, so check these first
when nothing happens.

## Install on NixOS (nixarchy)

Add the flake as an input and hand its package to nixarchy:

```nix
inputs.nixarchy-distrobox = {
  url = "github:olafkfreund/nixarchy-distrobox";
  inputs.nixpkgs.follows = "nixpkgs";
};

programs.nixarchy.plugins."nixarchy.distrobox".src =
  inputs.nixarchy-distrobox.packages.${pkgs.stdenv.hostPlatform.system}.default;
```

Rebuild, then enable it once: `omarchy plugin enable nixarchy.distrobox`. The
glyph lands on the right side of the bar.

nixarchy will not replace a real directory at
`~/.config/omarchy/plugins/nixarchy.distrobox`. If you installed it by hand
before, remove that directory first.

## Install without Nix

```bash
omarchy plugin add https://github.com/olafkfreund/nixarchy-distrobox
omarchy plugin enable nixarchy.distrobox
```

## The bar popup

Click the glyph, or run `omarchy shell nixarchy.distrobox.bar open`.

The glyph is:
- accent-coloured while a box runs;
- dim when none do;
- red when a box has failed.

Middle-click refreshes.

The popup lists your boxes, running ones first. Each row shows:
- a state dot: filled when running, hollow when stopped, red when failed;
- the distro's logo, or a plain box when the plugin does not know the image;
- the name;
- the distro and its version, such as *Ubuntu 24.04*, or the image reference when
  the plugin does not know it;
- the home directory, when it is neither your own home nor the usual
  `~/.local/share/distrobox/<name>`;
- the status for a box that is not running. *Stopped with an error (1)* gives the
  exit code.

The selected row, under the pointer or the keyboard cursor, shows its home
directory and image instead (`~` means the box shares your home), and its
buttons: enter, start or stop, restart, upgrade and, set apart, delete. They do the
same as the keys. When a long home or image is cut short, the tooltip has both in
full; without a mouse, `x` asks with the full home and `p` shows the full image.
A failed box always shows its buttons, and its start button says
**Try again**.

## The full-screen menu

The menu has the same list, form and log, drawn larger. It opens over whatever
you were working in and holds the keyboard until you close it:

```bash
omarchy-shell shell toggle nixarchy.distrobox '{}'
omarchy-shell shell toggle nixarchy.distrobox '{"create":true}'   # straight into the form
```

### Add it to the Omarchy menu

Paste the row in [`share/omarchy-menu.jsonc`](https://github.com/olafkfreund/nixarchy-distrobox/blob/main/share/omarchy-menu.jsonc) into
`~/.config/omarchy/extensions/omarchy-menu.jsonc`. After that, searching for
distrobox, boxes or toolbox in the Omarchy menu (Super+Alt+Space) finds it.

### Give it a key

In `~/.config/hypr/bindings.lua`:

```lua
o.bind("SUPER + ALT + D", "Distrobox", "omarchy-shell shell toggle nixarchy.distrobox '{}'")
```

### Bar and menu are one thing

Both surfaces show the same state. A create started in the menu shows up in the
popup's log, and while it runs, a start or delete from the popup is refused.
Closing a surface never stops a job.

## Everyday tasks

### Create a box

1. Press `c`, or click **New box**. With no boxes yet, the list offers Fedora,
   Ubuntu, Debian and Arch: click one, or press `1` to `4`, and the form opens
   on it with a name filled in. Type to replace the name.
2. Type a **Name**.
3. **Distro** starts on Fedora. For another, Tab to it, press ↓ for the list,
   type to filter it, and Enter to pick. The line under it says which image the
   box is made from and whose home directory it gets:
   - a distro gives the box its own home, `~/.local/share/distrobox/<name>`,
     and the home follows the name while you type;
   - **Blank** is the Fedora image with your own home directory, shared.
4. Press Enter, or click **Create**. If something is wrong, the field says what,
   and nothing runs. Otherwise the panel shows what the job is doing and for how
   long: downloading the image, then creating the box. `l` switches to the full
   log and back. If the create fails, the log is shown at once.

**Advanced** (press Space on it) holds everything else, and every field stays
editable:

- **Image**: press ↓ to move into the list of curated images and Enter to pick
  one, or type any full reference (`registry/path:tag`);
- **Home directory**: once you edit it, it no longer follows the name. Leave it
  empty to share your home;
- **Extra packages**: installed on first start;
- **Init**: runs systemd inside the box. With a distro picked, it also adds the
  packages systemd needs there;
- **NVIDIA**: shares your driver;
- hostname;
- clone (Space cycles through your stopped boxes, and `C` on a box in the list
  fills it in);
- volumes (`host:box[:ro]`, space-separated);
- engine flags (`--flag` or `--flag=value`);
- init and pre-init hooks;
- platform;
- the `--unshare-*` switches and `--no-entry`.

The Fedora, Ubuntu 24.04, Debian 12 and Arch templates are marked *tested*: each
was created with Init on and started on nixarchy with systemd as PID 1.

A new box is created but not yet set up. Its first start (`s`, or Enter to
enter it) runs distrobox's setup, which installs its packages and can take a
few minutes.

### Your own templates

Your own boxes can be templates too. Put them in a `distrobox assemble` file at
`~/.config/distrobox/boxes.ini` (the **Your templates** setting changes the
path). Each `[section]` then appears under **Distro**, marked *yours*:

```ini
[dev-ubuntu]
image=quay.io/toolbx/ubuntu-toolbox:24.04
home=~/.local/share/distrobox/dev-ubuntu
additional_packages="git tmux"
init=true

[dev-ubuntu-rust]
include=dev-ubuntu
additional_packages="rustup"
```

![The Distro list: the built-in templates, then dev-ubuntu and dev-ubuntu-rust marked yours, and dev-root greyed out](https://olafkfreund.github.io/nixarchy-distrobox/img/templates.png)

- The section name becomes the box name. `include` pulls in another section,
  and keys that can repeat (`volume` or `volumes`, `additional_packages`,
  `additional_flags`, the hooks) add to what they include.
- With `clone=`, the box it names must exist and be stopped when you create.
  The form says so if it is not.
- Picking one fills the form. Nothing is created until you press Enter, and
  every value is checked exactly as if you had typed it.
- The plugin reads the file itself and never runs `distrobox assemble`,
  because assemble runs the file's values as shell. The same file still works
  with `distrobox assemble create --file …` in a terminal.
- `exported_apps` and `exported_bins` name what to put on the desktop, as words:
  an app by its name or its file name, a program by its full path in the box.
  The form says "After its first start this exports …". On Enter the box is
  created, started and exported from, in one log. What is not found is named, and
  the rest is still exported. `exported_bins_path` can only be `~/.local/bin`.
- **Refused, with the reason shown:** `root=true`, `replace=true`, unknown keys, a single-value key set twice,
  two sections with the same name, an `include` of a section with an error,
  and any value the form would refuse. `start_now` and `name=` are ignored,
  with a note.
- Edits to the file show up the next time you open the list. No restart is
  needed.

### Enter, start, stop

- **Enter** (or `e`) opens a terminal inside the box and closes the panel.
- **`s`** starts a stopped box and waits for its setup to finish (the row says
  "starting…"), or stops a running one.
- **`r`** restarts a running box.
- **`S`** stops every running box, after asking.

### See why a box failed

`L` shows the last 400 lines of the engine's log of the selected box, which is what
the box itself printed. A box that stopped with an error also has a button for it.
Esc goes back, and `L` again reads it afresh. It works while something else is
running, and leaves that job's own log (`o`) alone. The log can hold anything a
program in the box printed, so look at it before you share it.

### Export apps and programs

`E` shows what a box can put on your desktop, starting the box first if it is
stopped. Its apps are listed by name, and what is exported already is marked.

- **Enter** (or Space, or a click) exports the app, or takes its export back.
  An exported app is in the launcher as "Name (on box)".
- **`/`** goes to the field at the bottom. Type a program's full path in the box,
  such as `/usr/bin/htop`, and press Enter. It becomes a command of that name in
  `~/.local/bin`, which must be on your `PATH` to be found.
- **Esc** goes back to the list.

Nothing of yours is written over: if a file with that name is there already and is
not an export of this box, the export is refused. Taking one back deletes only a
file that is still this box's export at that moment.

The files are written by distrobox itself, which has two effects:

- It copies an app's icons to `~/.local/share/icons`. They stay there when the
  export is taken back, and in rare cases one can replace an icon file of the same
  name.
- An exported app or program starts its box without the plugin. On a desktop that
  hands `NOTIFY_SOCKET` to its apps, stopping a box that was started that way can
  end your session. Start the box from the plugin first.

Only apps with a launcher that is meant to be shown are listed, and only paths made
of letters, digits and `. _ + @ -` can be exported. For services and other
options, run `distrobox-export` inside the box.

### Clone

`C` on a stopped box opens the create form with it as the source. Type a name and
press Enter. The copy gets its own home directory unless you change that under
Advanced; the files in the first box's home are not copied. A running box must be
stopped first (`s`).

### Upgrade

`g` upgrades the box under the cursor and `U` upgrades every box. The panel
shows the current step, the elapsed time and the last line printed; for `U` also
which box it is on:
- press `l` for the full log, which follows the package manager's output, and
  `l` again to go back to the step;
- press Esc to go back to the list; the upgrade keeps running, and the footer
  shows the step and the time;
- press `o` at any time to see it again. After a failure, that is the log;
- in the log, `j` and `k` scroll, and `G` jumps back to the end.

`U` upgrades the boxes one at a time, in list order, and starts any that are
stopped. A box that fails does not stop the rest: the last line of the log
says how many were upgraded and names the ones that failed.

### Convert a box to distrobox 2.0

Boxes made by distrobox 1.8 keep working on 2.0, but in the older format. With
distrobox 2 installed, the row under the cursor says "older format, M converts it".
Nothing is wrong with such a box, and you do not have to convert it.

`M` first checks the box, and then asks. On **Convert**, distrobox stops it, saves it
as an image, deletes it, and makes it again from that image. The panel shows the step
and the log. Extra engine flags, such as a memory limit, the platform
and the box's own system journal are not kept.

distrobox 2.0.0 deletes the old box before it makes the new one, and some boxes do not
survive that. These are refused before anything is touched:
- a box with a home directory of its own
  ([distrobox #2304](https://github.com/89luca89/distrobox/issues/2304)). It would be
  deleted and not made again;
- a box with a volume (not a directory of yours), which would be deleted;
- a box with a read-only directory, which would become writable;
- a box with a mount that distrobox 2.0 leaves out or adds twice, such as one from `/tmp`,
  or of a directory that is no longer there;
- a box that is deleted when it stops, or whose hostname would be lost;
- a box on an engine on another machine, or one that cannot be checked.

For those, make a new box and move your things over.

Afterwards the old box is still there as an image, named at the end of the log, for
example `dev:migrate-20261231-104215`. Delete it with `podman rmi` (or `docker rmi`) when
the new box works. If the conversion fails or you cancel it, the panel looks at what is
there and says so: the box is still there, it was made again, or it is gone and you can
make it from the image it names (`c`, then use that name as the image).

### Keep a box you made by hand

`p` copies a Nix snippet for the box under the cursor and shows it:

```nix
programs.nixarchy.services.boxes.machines.work = {
  image = "quay.io/toolbx-images/debian-toolbox:12";
  # Add whatever else this box needs -- additional_packages, init_hooks,
  # exported_apps -- see distrobox-assemble's manual. …
};
```

![The promote snippet for demo-fedora, shown in the panel after p](https://olafkfreund.github.io/nixarchy-distrobox/img/promote.png)

Paste it into your nixarchy flake and the box is declared: a rebuild makes it
again on any machine. A name that is not a plain Nix identifier, such as
`my.box`, is quoted (`machines."my.box"`).

The plugin edits nothing — not your flake, not the box. Until you paste it and
rebuild, the box carries on exactly as before, and the image in the snippet is
the one the engine reports today, so check it if you have retagged since.

Esc goes back to the list. `p` works while a create or upgrade is running, and
leaves that log alone.

### Delete

`x` asks first, and **Cancel** is the default answer. Delete removes the
container but keeps its home directory; the question says which directory that
is, or that it could not be read.

Only the box in the question is deleted. If a new box took its name while the
question was open, or the container engine was switched, nothing is deleted and
the panel says so.

#### Delete its home as well

For a box with a home directory of its own, the question has a third answer,
**Delete with home**. The plugin then looks up which directory that really is and
asks again with its full path. **This cannot be undone**, and Cancel is the default
there too. The box goes first; its home follows only when the engine no longer has
the box.

It refuses, and says why, when the directory:
- is your own home or above it, or holds `.config`, `.ssh`, or where distrobox and
  podman keep their data;
- is used by another container, or lies in another box's home;
- has something mounted in it;
- cannot be checked, changed after the question, or belongs to an engine on another
  machine.

It looks at the containers of the engine you use. If you have both podman and docker,
make sure that no box of the other one shares the directory. Files that root made in
the box may be left over; the message then names the directory.

## Settings

The bar widget's settings are `refreshIntervalSec`, `showStopped`,
`containerManager`, `hideWhenEmpty` and `templatesFile`. What each one does is in the
[README](https://github.com/olafkfreund/nixarchy-distrobox/blob/main/README.md#settings). The menu reads the same settings.

On docker, set **Container engine** to `docker`. The list then comes from
docker, and every distrobox command is told to use docker too, so nothing ever
acts on a podman box with the same name.

## Troubleshooting

**"podman unreachable" (or docker).** The engine did not answer. Run
`podman info` or `docker info` to see why, or switch **Container engine** to
the one your boxes live in.

**An image name is refused, or a pull fails with "short-name did not resolve".**
Podman on nixarchy has no unqualified-search registries, so `alpine` on its own
means nothing. Use a full reference such as
`quay.io/toolbx-images/alpine-toolbox:latest`, or pick one from the image list.

**A pull fails with "no space left on device".** Podman stages image layers in
`/var/tmp`. On a machine where that is a small tmpfs, a large image can fill it.
Check with `df -h /var/tmp`.

**A field says it cannot contain a character.** Every create field is checked
before anything runs, because distrobox runs the create command through the
host shell. The limits are:
- paths (home, volumes) cannot contain spaces or quotes;
- pre-init hooks cannot contain `" \ $` or backticks, so no `$VAR` there;
- init hooks cannot contain `'`;
- engine flags must be `--flag` or `--flag=value`, with no spaces inside a
  value;
- on distrobox 2.0.0 only, volumes and engine flags cannot contain a comma
  (`/a:/b:ro,z`). That release splits them there, and the create would fail.

**"NAME no longer exists".** The box was deleted outside the plugin just before
you started or upgraded it. distrobox then offers to create a new one; the
plugin always says no. One exception: on distrobox 1.8, a
`DBX_NON_INTERACTIVE=1` line in `~/.distroboxrc` answers yes before the plugin
can. Remove that line if you have it.

**A box made with Init fails its first start: "no init found".** `--init`
needs an image that ships an init system, and the toolbox images do not.
Recreate it from a built-in distro with Init on, which adds the right
packages for that distro, or choose an image that includes systemd.

**One of your templates is listed but greyed out ("can't use").** Pick it to
see why. The reason names the key or value the plugin refuses (see
[Your own templates](#your-own-templates)). Fix that section in the file; the
list updates when the file is saved. A problem with the file as a whole, such
as a line above the first section, is shown under **Distro**. A file larger than 64 KB lists nothing, and
a section longer than 256 lines once its includes are added is greyed out.

**An error shows as soon as you open the plugin.** It arrived while the popup and
the menu were closed. Closing the one you read it in clears it, and so does the
next action.

**The whole desktop session ended when a box stopped.** Versions without the fix for
issue 48 could cause this for a box started from the plugin. Update the
plugin, save your work, then log out and in once: a box started by the old version
keeps its hold until then. This must print `start-hyprland`, not `conmon`:

```bash
ps -o comm= -p "$(systemctl --user show -p MainPID --value omarchy-hyprland.service)"
```

**"Busy: … — press o to watch, K to cancel".** Only one change runs at a time,
across the popup and the menu. Wait for it to finish, press `o` to watch it, or
press `K` to cancel it and get the panel back.

**Nothing works and every key says "Busy".** A command that never finishes —
a container engine that has stopped responding, or a first image pull that has
stalled — used to hold the panel until you restarted the shell. Press `K`, in
the list or in the log. It stops whatever is running — including the engine
that command started, so a half-finished download stops too — and frees the
panel. A command that ignores this is killed after 10 seconds, and the panel
says so. If the command stops but something it started does not, that part keeps
running.

`K` stops the work; it does not tidy up after it. A cancelled `create` can
leave a half-made box behind, and a cancelled `U` leaves the boxes it had not
reached alone. Both show up in the list as they really are, and a half-made
box is an ordinary box you delete with `x`.

**A running create or upgrade stopped.** Restarting or reloading the shell ends
it, along with the `distrobox` process it was running. Start it again. A box
that was half-created is an ordinary box: delete it with `x`.

**`--root` boxes are not listed.** Rootful boxes need sudo, which the panel
cannot provide without a terminal. Manage them from a terminal with
`distrobox --root`.

## Removal

```bash
omarchy plugin disable nixarchy.distrobox
```

Then remove the `programs.nixarchy.plugins."nixarchy.distrobox"` line and
rebuild. Without Nix, delete `~/.config/omarchy/plugins/nixarchy.distrobox`
instead. Your boxes are not touched.
