.pragma library

// All of the plugin's logic. No QML in here: this file runs under plain Node
// in tests/, and the QML side only draws and wires.

var Glyph = {
  box: String.fromCodePoint(0xF01A7),
  play: String.fromCodePoint(0xF040A),
  stop: String.fromCodePoint(0xF04DB),
  restart: String.fromCodePoint(0xF0709),
  enter: String.fromCodePoint(0xF018D),
  upgrade: String.fromCodePoint(0xF06B0),
  logs: String.fromCodePoint(0xF0219),
  copy: String.fromCodePoint(0xF018F),
  refresh: String.fromCodePoint(0xF0450),
  search: String.fromCodePoint(0xF0349),
  remove: String.fromCodePoint(0xF0A7A),
  plus: String.fromCodePoint(0xF0415),
  alert: String.fromCodePoint(0xF002A),
  close: String.fromCodePoint(0xF0156),
  keyboard: String.fromCodePoint(0xF030C)
}

var MAX_FIELD = 64

// ---------------------------------------------------------------- keys
//
// The one list of what the keyboard does. The `?` sheet renders it and the
// docs quote it, so the two cannot drift apart.

var SHORTCUTS = [
  { group: "Move", keys: "j  k  ↑ ↓", text: "Move the cursor down / up" },
  { group: "Move", keys: "/", text: "Jump into the filter box" },
  { group: "Move", keys: "k  ↑", text: "From the first row, step back up into the filter" },
  { group: "Move", keys: "esc", text: "Leave the filter, then close the panel" },

  { group: "Box", keys: "enter  e", text: "Enter the box in a terminal" },
  { group: "Box", keys: "s", text: "Start it (waits for its setup) or stop it" },
  { group: "Box", keys: "r", text: "Restart it" },
  { group: "Box", keys: "g", text: "Upgrade its packages, with the log in the panel" },
  { group: "Box", keys: "L", text: "Show the engine's log of it, for a box that will not start" },
  { group: "Box", keys: "x", text: "Delete it (its home directory is kept, unless you choose otherwise)" },
  { group: "Box", keys: "y", text: "Copy its name" },
  { group: "Box", keys: "p", text: "Copy a Nix snippet that declares it in nixarchy" },
  { group: "Box", keys: "C", text: "Clone it, when it is stopped: opens the form with it filled in" },
  { group: "Box", keys: "E", text: "Put its apps and programs on the desktop, or take them back" },
  { group: "Box", keys: "M", text: "Convert a box in the older format to distrobox 2.0" },

  { group: "All boxes", keys: "c", text: "Create a new box" },
  { group: "All boxes", keys: "1  2  3  4", text: "With no boxes yet: start from that distro" },
  { group: "All boxes", keys: "U", text: "Upgrade every box" },
  { group: "All boxes", keys: "S", text: "Stop every running box" },

  { group: "Panel", keys: "K", text: "Cancel the running operation and free the lock" },
  { group: "Panel", keys: "o", text: "Show the progress and log of a create / upgrade" },
  { group: "Panel", keys: "u", text: "Refresh now" },
  { group: "Panel", keys: "?", text: "Show this list" },

  { group: "Create form", keys: "tab  ↓ / shift+tab  ↑", text: "Next / previous field" },
  { group: "Create form", keys: "space", text: "Flip a switch, open Advanced, cycle the clone source" },
  { group: "Create form", keys: "enter", text: "Create the box" },
  { group: "Create form", keys: "esc", text: "Cancel" },

  { group: "Log", keys: "l", text: "Switch between the current step and the full log" },
  { group: "Log", keys: "j  k", text: "Scroll (stops following)" },
  { group: "Log", keys: "G  end", text: "Jump to the end and follow" },
  { group: "Log", keys: "esc", text: "Back to the list; the job keeps running" }
]

function shortcutGroups() {
  var order = []
  var byGroup = {}
  for (var i = 0; i < SHORTCUTS.length; i++) {
    var entry = SHORTCUTS[i]
    if (!byGroup[entry.group]) {
      byGroup[entry.group] = []
      order.push(entry.group)
    }
    byGroup[entry.group].push({ keys: entry.keys, text: entry.text })
  }
  var out = []
  for (var g = 0; g < order.length; g++) {
    out.push({ title: order[g], entries: byGroup[order[g]] })
  }
  return out
}

// ---------------------------------------------------------------- text

function sanitize(value, maxLength) {
  var text = String(value === undefined || value === null ? "" : value)
  var limit = maxLength > 0 ? maxLength : MAX_FIELD
  var out = ""
  for (var i = 0; i < text.length; i++) {
    var code = text.charCodeAt(i)
    if (code < 0x20 || code === 0x7F || (code >= 0x80 && code <= 0x9F)) continue
    out += text.charAt(i)
  }
  out = out.replace(/^\s+|\s+$/g, "")
  if (out.length > limit) out = out.substring(0, limit - 1) + "…"
  return out
}

function trim(value) {
  return String(value === undefined || value === null ? "" : value).replace(/^\s+|\s+$/g, "")
}

function join(parts, separator) {
  var out = []
  for (var i = 0; i < parts.length; i++) {
    if (parts[i] !== undefined && parts[i] !== null && String(parts[i]) !== "") out.push(String(parts[i]))
  }
  return out.join(separator === undefined ? " · " : separator)
}

function plural(count, noun) {
  return count + " " + noun + (count === 1 ? "" : "es")
}

// Terminal output from a package manager: colour codes, cursor moves, and
// progress bars that redraw themselves with \r. Keep what the last redraw
// left on the line, drop every escape sequence.
function stripAnsi(line) {
  var text = String(line === undefined || line === null ? "" : line)
  var cr = text.lastIndexOf("\r", text.length - 2)
  if (cr !== -1) text = text.substring(cr + 1)
  return text
    .replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, "")
    .replace(/\x1b[@-Z\\-_]/g, "")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "")
}

var LINE_CAP = 2048

// ponytail: a line longer than 2 KB is a progress bar or a binary blob, not
// something to read; cut it rather than let one line grow the log unbounded.
// distrobox create exits 0 when the name is already taken, after printing
// "Distrobox named 'x' already exists." A create that says so did not create
// anything, so the panel must not report it as done.
function createRefusal(lines) {
  var list = lines || []
  for (var i = 0; i < list.length; i++) {
    var line = trim(stripAnsi(String(list[i])))
    if (/^Distrobox named '.*' already exists/.test(line)) return line
  }
  return ""
}

// One clean line per line of output. stripAnsi keeps what follows the last
// carriage return, so it must never see more than one line at a time.
function cleanLines(text) {
  return String(text || "").split(/\r?\n/).map(function(line) { return trim(stripAnsi(line)) })
}

function firstMatch(text, pattern) {
  var lines = cleanLines(text)
  for (var i = 0; i < lines.length; i++) {
    var match = pattern.exec(lines[i])
    if (match) return match
  }
  return null
}

// The number from `distrobox --version`: "distrobox: 1.8.2.5" from 1.8,
// "distrobox version 2.0.0" from 2.0. Anything else ("dev") is unknown.
function parseVersion(text) {
  var match = firstMatch(text, /^distrobox(?::| version) v?(\d\S*)$/)
  return match ? match[1] : ""
}

// The box was not there: distrobox asked whether to create it. It got "n" and
// exits 0, as if all went well.
function goneBox(text) {
  return firstMatch(text, /^Create it now, out of image \S+\? \[Y\/n\]:?(?: Ok\. For creating it, run this command:)?$/) !== null
}

// distrobox 2.0 prints a failed delete on stdout and exits 0. The reason, or "".
function deleteRefusal(text) {
  var match = firstMatch(text, /^error deleting \S+: .*$/)
  return match ? errorText(/\bError\b/.test(match[0]) ? match[0] : unwrapped(match[0])) : ""
}

// What a create or upgrade is doing, from one line it printed, or "" for a
// line that says nothing about it. 1.8 and 2.0 word these the same. distrobox
// pads its setup lines and ends them with [ OK ]; apt's "Setting up libc6
// (2.41-1) ..." is not one of them.
function streamStep(line) {
  // An upgrade starts with the setup's words and this prefix, which the setup never has.
  if (/^distrobox: Installing basic packages\.\.\.$/.test(trim(line))) return "Upgrading packages"
  var text = trim(line).replace(/^distrobox: /, "")
  if (/^Trying to pull /.test(text) || /^\S+: Pulling from /.test(text)) return "Downloading the image"
  if (/^Creating '.*' using image /.test(text)) return "Creating the box"
  if (/^Stopping '.*'\.\.\.$/.test(text)) return "Stopping the box"
  if (/^Committing container '.*' to image /.test(text)) return "Saving it as an image"
  if (/^Removing old container '/.test(text)) return "Removing the old box"
  if (/^Recreating container '/.test(text)) return "Making it again"
  if (/^Upgrading [A-Za-z0-9_.-]+\.\.\.$/.test(text) || /^Container Setup Complete!$/.test(text)) return "Upgrading packages"
  var setup = text.match(/^([^().]+)\.\.\.(?:\s*\[ OK \])?$/)
  if (!setup) return ""
  if (setup[1] === "Starting container") return "Starting the box"
  return /^(Installing basic packages$|Setting up |Integrating host's |Ensuring user's access$)/.test(setup[1])
    ? "Setting up the box" : ""
}

// The newest line worth showing on its own: not empty, not one of our rulers.
function lastLine(lines) {
  for (var i = (lines ? lines.length : 0) - 1; i >= 0; i--) {
    if (trim(lines[i]) && String(lines[i]).indexOf("──") !== 0) return trim(lines[i])
  }
  return ""
}

function elapsedText(seconds) {
  var s = Math.max(0, Math.floor(Number(seconds) || 0))
  var two = function(n) { return (n < 10 ? "0" : "") + n }
  var h = Math.floor(s / 3600)
  var m = Math.floor(s / 60) % 60
  return (h > 0 ? h + ":" + two(m) : m) + ":" + two(s % 60)
}

// state: {step, done, total, name}; done and total count the boxes of an
// upgrade-all.
function progressText(state) {
  var step = state.step || "Starting…"
  return state.total > 1 ? join([(state.done + 1) + " of " + state.total, state.name, step]) : step
}

function capLine(line) {
  var text = String(line === undefined || line === null ? "" : line)
  return text.length > LINE_CAP ? text.substring(0, LINE_CAP - 1) + "…" : text
}

// ---------------------------------------------------------------- identifiers

function isContainerId(value) {
  return /^[A-Za-z0-9]{1,128}$/.test(String(value || ""))
}

// distrobox passes the name straight to the engine, and podman and docker
// both accept [a-zA-Z0-9][a-zA-Z0-9_.-]*. 63 keeps it usable as a hostname.
function isBoxName(value) {
  return /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/.test(String(value === undefined || value === null ? "" : value))
}

// Docker reports "/name" from inspect, and `ps` can list legacy link aliases
// as "name,other/alias". The first entry, without its slash, is the box.
function normalizeName(value) {
  var first = trim(String(value === undefined || value === null ? "" : value).split(",")[0])
  return first.replace(/^\//, "")
}

function shortId(value) {
  var text = trim(value).replace(/^sha256:/, "")
  return text.length > 12 ? text.substring(0, 12) : text
}

// ---------------------------------------------------------------- parsing

// What the list asks the engine for. Podman and docker both render these five
// fields as plain JSON strings, one object per line.
var BOX_FORMAT = '{"ID":{{json .ID}},"Names":{{json .Names}},"Image":{{json .Image}},"State":{{json .State}},"Status":{{json .Status}}}'

// One line per box: its full ID, a tab, and the HOME distrobox gave it. Read the
// same way distrobox-rm reads it, from the container's environment.
var HOME_FORMAT = '{{.Id}}\t{{range .Config.Env}}{{if and (ge (len .) 5) (eq (slice . 0 5) "HOME=")}}{{slice . 5}}{{end}}{{end}}\t{{index .Config.Labels "distrobox.version"}}'

function parseJsonLines(raw) {
  var lines = String(raw || "").split("\n")
  var out = []
  for (var i = 0; i < lines.length; i++) {
    var line = trim(lines[i])
    if (line.charAt(0) !== "{") continue
    try {
      out.push(JSON.parse(line))
    } catch (e) {
    }
  }
  return out
}

function parseHomes(raw) {
  return parseHomeColumn(raw, 1)
}

// The distrobox.version label by ID; "" when the box has none.
function parseFormats(raw) {
  return parseHomeColumn(raw, 2)
}

function parseHomeColumn(raw, column) {
  var out = {}
  String(raw || "").split("\n").forEach(function(line) {
    var cells = line.split("\t")
    var id = trim(cells[0])
    if (cells.length !== 3 || !isContainerId(id)) return
    var value = trim(cells[column])
    if (value || column === 2) out[id] = value
  })
  return out
}

// distrobox's own rule: a missing label, or one below 2, is the older format.
function isOldFormat(label) {
  return !(/^\d+$/.test(label) && Number(label) >= 2)
}

function canConvert(version) {
  var major = /^(\d+)\./.exec(version || "")
  return !!major && major[1] === "2"
}

function homeLabel(home, hostHome) {
  var value = trim(home)
  var host = trim(hostHome).replace(/\/+$/, "")
  if (!value) return ""
  if (host && value === host) return "~"
  if (host && value.indexOf(host + "/") === 0) return "~" + value.substring(host.length)
  return value
}

function shortImage(image) {
  var value = trim(image)
  if (!value) return ""
  if (value.indexOf("sha256:") === 0) return value.substring(0, 19)
  var slash = value.indexOf("/")
  if (slash > 0) {
    var host = value.substring(0, slash)
    if (host.indexOf(".") !== -1 || host.indexOf(":") !== -1 || host === "localhost") {
      value = value.substring(slash + 1)
    }
  }
  return value
}

// Distros by the last part of the image name, without "-toolbox"; the ones
// whose last part says nothing on its own, by the last two.
var DISTROS = {
  "alpine": ["Alpine", 0xF300],
  "arch": ["Arch", 0xF303],
  "archlinux": ["Arch", 0xF303],
  "centos": ["CentOS", 0xF304],
  "debian": ["Debian", 0xF306],
  "fedora": ["Fedora", 0xF30A],
  "gentoo": ["Gentoo", 0xF30D],
  "gentoo/stage3": ["Gentoo", 0xF30D],
  "opensuse": ["openSUSE", 0xF314],
  "opensuse/distrobox": ["openSUSE Tumbleweed", 0xF314],
  "opensuse/tumbleweed": ["openSUSE Tumbleweed", 0xF314],
  "opensuse/leap": ["openSUSE Leap", 0xF314],
  "ubuntu": ["Ubuntu", 0xF31B],
  "almalinux": ["AlmaLinux", 0xF31D],
  "kali-rolling": ["Kali Linux", 0xF327],
  "rockylinux": ["Rocky Linux", 0xF32B],
  "void": ["Void", 0xF32E],
  "void-glibc-full": ["Void", 0xF32E],
  "void-musl-full": ["Void", 0xF32E]
}

// {label, glyph}. An exact name or nothing: "ubuntu-dev:1.0" is somebody's own
// image, not Ubuntu 1.0, so it keeps its reference and the plain box glyph.
function distroOf(image) {
  var reference = shortImage(image)
  var parts = reference.replace(/@.*$/, "").split("/")
  var last = parts.pop().split(":")
  var name = last[0].replace(/-toolbox$/, "")
  var pair = parts.pop() + "/" + name
  var known = DISTROS.hasOwnProperty(name) ? DISTROS[name]
    : DISTROS.hasOwnProperty(pair) ? DISTROS[pair] : null
  if (!known) return { label: reference, glyph: Glyph.box }
  var tag = last[1] === "latest" ? "" : String(last[1] || "").replace(/^stream(\d+)$/, "Stream $1")
  return { label: join([known[0], tag], " "), glyph: String.fromCodePoint(known[1]) }
}

function exitCode(status) {
  var match = String(status || "").match(/^Exited \((\d+)\)/)
  return match ? parseInt(match[1], 10) : -1
}

// 128 + the signal that ended the box's init. `distrobox stop` sends TERM
// (143), and a stop that times out escalates to KILL (137): that is a box
// being stopped, not one that failed.
var STOP_CODES = [129, 130, 137, 143]

function isStopCode(code) {
  return STOP_CODES.indexOf(code) !== -1
}

// formats: only on a distrobox that can convert; see parseFormats.
function normalizeBox(raw, homes, hostHome, formats) {
  var name = normalizeName(raw && raw.Names)
  var state = trim(raw && raw.State).toLowerCase()
  var status = sanitize(raw && raw.Status, 64)
  var code = exitCode(status)
  var fullId = trim(raw && raw.ID)
  var home = homes && homes[fullId] ? homes[fullId] : ""
  // As long as isImageRef accepts, or p could not name the image.
  var image = sanitize(raw && raw.Image, 255)
  return {
    id: shortId(raw && raw.ID),
    // Untruncated: what a delete compares, so it only removes this container.
    fullId: fullId,
    name: name,
    image: image,
    shortImage: shortImage(image),
    state: state,
    status: status,
    up: state === "running",
    exitCode: code,
    failing: state !== "running" && code > 0 && !isStopCode(code),
    home: home,
    homeLabel: homeLabel(home, hostHome),
    old: !!formats && formats[fullId] !== undefined && isOldFormat(formats[fullId]),
    search: (name + " " + image).toLowerCase()
  }
}

// A row whose id or name would not survive an argv slot is not a box we can
// act on, so it never reaches the list.
function normalizeBoxes(rawList, homes, hostHome, formats) {
  var out = []
  var list = rawList || []
  for (var i = 0; i < list.length; i++) {
    var box = normalizeBox(list[i], homes, hostHome, formats)
    if (isContainerId(box.id) && isBoxName(box.name)) out.push(box)
  }
  return out
}

function boxNames(boxes) {
  var out = []
  for (var i = 0; i < (boxes || []).length; i++) out.push(boxes[i].name)
  return out
}

function boxByName(boxes, name) {
  for (var i = 0; i < (boxes || []).length; i++) {
    if (boxes[i].name === name) return boxes[i]
  }
  return null
}

// ---------------------------------------------------------------- list

function compareBoxes(a, b) {
  if (a.up !== b.up) return a.up ? -1 : 1
  if (a.failing !== b.failing) return a.failing ? -1 : 1
  // Case-insensitive, so "demo-x" sits between "Debian" and "Fedora"; the
  // exact name breaks ties so the order is stable.
  var al = a.name.toLowerCase(), bl = b.name.toLowerCase()
  if (al !== bl) return al < bl ? -1 : 1
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0
}

function sortBoxes(boxes) {
  return (boxes || []).slice().sort(compareBoxes)
}

// What the list shows: stopped boxes hidden when showStopped is off, then the
// filter. Everything else (counts, validation, IPC) reads the full list.
function visibleBoxes(boxes, showStopped, query) {
  var list = boxes || []
  if (showStopped === false) list = list.filter(function(b) { return b.up })
  return filterBoxes(list, query)
}

function filterBoxes(boxes, query) {
  var q = trim(query).toLowerCase()
  if (!q) return (boxes || []).slice()
  var out = []
  for (var i = 0; i < (boxes || []).length; i++) {
    if (boxes[i].search.indexOf(q) !== -1) out.push(boxes[i])
  }
  return out
}

var ROW_FIELDS = ["name", "subtitle", "status", "image", "home", "glyph", "detail", "up", "failing"]

var ROW_BOOLEANS = ["up", "failing"]

// A ListModel takes its role types from the first object it is handed and
// drops any field it cannot type, so hand it a fresh plain object with every
// field present and explicitly typed.
function rowRecord(row) {
  var out = { key: String(row.key), id: String(row.id) }
  for (var i = 0; i < ROW_FIELDS.length; i++) {
    var field = ROW_FIELDS[i]
    var value = row[field]
    out[field] = ROW_BOOLEANS.indexOf(field) !== -1
      ? value === true
      : String(value === undefined || value === null ? "" : value)
  }
  return out
}

function statusText(box) {
  if (!box) return ""
  if (box.up) return box.status
  if (isStopCode(box.exitCode)) return "Stopped"
  if (box.exitCode > 0) return "Stopped with an error (" + box.exitCode + ")"
  if (box.exitCode === 0) return "Stopped"
  return box.status || box.state
}

function rowsFor(boxes) {
  var out = []
  var sorted = sortBoxes(boxes)
  for (var i = 0; i < sorted.length; i++) {
    var box = sorted[i]
    var distro = distroOf(box.image)
    var usual = box.homeLabel === "~" || box.homeLabel === "~/.local/share/distrobox/" + box.name
    out.push({
      key: box.name,
      id: box.id,
      name: box.name,
      glyph: distro.glyph,
      subtitle: join([distro.label, usual ? "" : box.homeLabel]),
      // The home first: a narrow popup cuts the end off.
      detail: join([box.old ? "older format, M converts it" : "", box.homeLabel || "home unknown", box.shortImage]),
      status: statusText(box),
      image: box.image,
      home: box.home,
      up: box.up,
      failing: box.failing
    })
  }
  return out
}

function clampCursor(cursorIndex, total) {
  if (total <= 0) return 0
  if (cursorIndex < 0) return 0
  if (cursorIndex > total - 1) return total - 1
  return cursorIndex
}

// One j/k step. An inactive cursor (just opened, or back from the filter)
// lands on the row it already points at instead of moving past it, so the
// first j highlights the first row.
function stepCursor(active, index, delta, total) {
  if (total <= 0) return 0
  return clampCursor(active ? index + delta : index, total)
}

// Where the cursor belongs after the rows changed: on the same box if it is
// still listed, otherwise on the same row number, clamped to the new list. The
// list re-sorts (running boxes first) on every refresh, so a bare index would
// silently point at a different box after a start or stop.
function cursorAfter(prevKey, rows, prevIndex) {
  var next = rows || []
  if (prevKey) {
    for (var i = 0; i < next.length; i++) {
      if (next[i].key === prevKey) return i
    }
  }
  return clampCursor(prevIndex, next.length)
}

// The smallest list of ListModel operations that turns currentKeys into the
// keys of nextRows, so rows the cursor is on are moved rather than rebuilt.
function reconcilePlan(currentKeys, nextRows) {
  var keys = (currentKeys || []).slice()
  var next = nextRows || []
  var ops = []

  var wanted = {}
  for (var i = 0; i < next.length; i++) wanted[next[i].key] = true

  for (var r = keys.length - 1; r >= 0; r--) {
    if (wanted[keys[r]]) continue
    ops.push({ op: "remove", index: r })
    keys.splice(r, 1)
  }

  for (var n = 0; n < next.length; n++) {
    if (keys[n] === next[n].key) continue
    var found = keys.indexOf(next[n].key, n)
    if (found > n) {
      ops.push({ op: "move", from: found, to: n })
      keys.splice(n, 0, keys.splice(found, 1)[0])
    } else {
      ops.push({ op: "insert", index: n, row: next[n] })
      keys.splice(n, 0, next[n].key)
    }
  }
  return ops
}

// ---------------------------------------------------------------- summaries

function counts(boxes) {
  var list = boxes || []
  var out = { total: list.length, running: 0, stopped: 0, failing: 0 }
  for (var i = 0; i < list.length; i++) {
    if (list[i].up) out.running++
    else out.stopped++
    if (list[i].failing) out.failing++
  }
  return out
}

function summaryText(boxes, reachable, engine) {
  if (!reachable) return (engine || "podman") + " unreachable"
  var c = counts(boxes)
  if (c.total === 0) return "No boxes"
  return c.running + " of " + c.total + " running"
}

// The keys on the right of the footer. Only the list needs them: the form,
// the log and the snippet each draw their own, and "esc close" is wrong there.
function footerKeys(mode, mutating) {
  if (mode !== "list") return ""
  return mutating ? "working…" : "? keys   c create   esc close"
}

// The log's own key hint. Scrolling and following only mean something when
// the text is taller than the view.
function logHint(follow, overflows, running, steps, lines) {
  if (steps) return (lines ? logHint(follow, overflows, running).replace("esc back", "l step   esc back")
    : "l log   esc back" + (running ? " (keeps running)" : ""))
  var keys = overflows || running ? (follow ? "following   " : "G follow   ") + "j k scroll   esc back" : "esc back"
  return keys + (running ? " (keeps running)" : "")
}

function footerText(boxes) {
  var c = counts(boxes)
  return plural(c.total, "box") + " · " + c.running + " running"
}

// hideWhenEmpty is about having no boxes. An engine that does not answer may
// have some, and is worth seeing.
function barShown(hideWhenEmpty, total, reachable) {
  return !hideWhenEmpty || total > 0 || !reachable
}

// The one line shown when there is nothing to list. Says why.
// No box at all, running or not: the moment to offer the distros. A filter or
// hidden stopped boxes can empty the list too, and those are not it.
function offersTemplates(state) {
  return state.everLoaded === true && state.reachable === true && state.total === 0
}

function emptyText(state) {
  if (!state.everLoaded) return "Loading…"
  if (!state.reachable) return (state.engine || "podman") + " unreachable"
  if (offersTemplates(state)) return "No boxes yet. Pick a distro, or press c."
  return state.filtered ? "Nothing matches that filter" : "No running boxes"
}

var GO_TIMESTAMP = /^\d{4}\/\d\d\/\d\d \d\d:\d\d:\d\d /

// distrobox 2's reason without the timestamp and the wrappers in front of it.
// Something always stays: a wrapper only goes when text follows it.
function unwrapped(line) {
  var text = line.replace(GO_TIMESTAMP, "")
  var wrapper = /^(?:failed (?:to|while) [^:]*|error [a-z]+ing [^:]*|[a-z ]*command (?:failed|execution failed)|err): +(?=\S)/
  while (wrapper.test(text)) text = text.replace(wrapper, "")
  return text
}

// The engine's or distrobox's own error text, cut to the one line that says
// something. distrobox prints its progress ("Starting container... [ OK ]")
// on stderr before the failure, so the last "Error" line wins; the first
// meaningful line is only the fallback.
//
// distrobox 2 logs through Go: "2026/12/30 17:21:41 failed to …: failed to …:
// the reason". Without an "Error", such a line beats the first one.
function errorText(raw) {
  var lines = cleanLines(raw)
  var first = ""
  var logged = ""
  var lastError = ""
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i]
    if (!line || /^\+ /.test(line)) continue
    if (!first) first = line
    if (GO_TIMESTAMP.test(line)) logged = line
    // distrobox puts it at the end of a progress line
    // ("Firing up init system...  Error: could not …"), so look anywhere in
    // the line. "An error occurred" is its generic sign-off, not the reason.
    var at = line.search(/(^|\s)Error\b/)
    if (at !== -1) {
      var message = trim(line.substring(at))
      if (!/^Error: An error occurred$/i.test(message)) lastError = message
    }
  }
  var chosen = lastError || unwrapped(logged) || first
  return chosen ? sanitize(chosen.replace(/^Error(?: response from daemon)?:\s*/i, ""), 160) : ""
}

// Signal the whole process group a cancelled command is running in.
//
// The leading "-" on the pid is what makes this a GROUP signal, and "--"
// keeps it from being read as an option. Safe only because the command was
// spawned through detached() below, which gives it a group of its own: every
// process Quickshell spawns otherwise shares the SHELL's group, and signalling
// that would kill the shell and every other plugin's helpers.
//
// Null unless the pid is an integer above 1 -- `kill -- -0` would signal the
// caller's own group and `-1` every process of the user, which is exactly the
// accident this prevents. TERM asks; KILL is for a command that ignored it.
function killGroupArgv(pid, signal) {
  var n = Number(pid)
  if (!isFinite(n) || Math.floor(n) !== n || n < 2) return null
  if (signal !== "TERM" && signal !== "KILL") return null
  return ["kill", "-" + signal, "--", "-" + String(n)]
}

// Run a command in its own session, so cancelling it can reach everything it
// started. `distrobox` is a chain of bash scripts -- measured four levels deep
// before the engine -- so signalling only the process we spawned leaves the
// engine pulling. A session of its own turns that into one group signal.
//
// NOT for `enter`: that runs through omarchy-launch-tui and needs a
// controlling terminal, which a new session takes away.
function detached(argv) {
  return argv ? ["setsid"].concat(argv) : null
}

// The refusal shown when a second mutation is asked for. It names the key that
// gets the lock back: without that, a wedged command looks unrecoverable and
// the only way out is restarting the shell.
function busyText(streaming, streamTitle, pendingVerb, pendingName) {
  var target = cancelTarget(true, streaming, streamTitle, pendingVerb, pendingName)
  if (!target) return ""
  return "Busy: " + target.label
    + (target.process === "stream" ? " — press o to watch, K to cancel" : " — K to cancel")
}

// What a cancel should stop right now, or null when nothing is cancellable.
//
// The lock is derived from the processes (`mutating`, `streaming`), never from
// a flag, so cancelling means stopping whichever process holds it and letting
// the existing `onExited` path release the lock. The caller must clear the
// queues in the same step, or that exit handler starts the next command and
// the lock never drops.
function cancelTarget(mutating, streaming, streamTitle, pendingVerb, pendingName) {
  if (streaming) return { process: "stream", label: trim(streamTitle) }
  if (!mutating) return null
  var verb = trim(pendingVerb)
  var name = trim(pendingName)
  return { process: "action", label: name ? verb + " " + name : verb }
}

// ---------------------------------------------------------------- keyboard

// Who gets the keys. A question covers everything and the shortcut sheet
// covers the screen, so neither may let a key through to what it hides: Enter
// on "Cancel" once submitted the form behind it. filterHeld says the filter
// had the keyboard before one of them opened.
function keyOwner(mode, confirmOpen, helpOpen, filterHeld) {
  if (confirmOpen) return "confirm"
  if (helpOpen) return "sheet"
  if (mode !== "list") return mode
  return filterHeld ? "filter" : "list"
}

// ---------------------------------------------------------------- settings

// The menu entry point is not a bar widget, so it has no setting(). It reads
// the widget's entry out of the bar layout instead: `bar.layout.<region>[]`,
// where an entry is either a bare id or {id, ...settings}. Only keys the
// defaults know about, carrying the same type, get through.
function settingsFor(barConfig, id, defaults) {
  var result = {}
  for (var key in defaults) result[key] = defaults[key]
  if (!barConfig || typeof barConfig !== "object") return result
  var layout = barConfig.layout && typeof barConfig.layout === "object" ? barConfig.layout : barConfig
  var regions = ["left", "center", "right"]
  for (var r = 0; r < regions.length; r++) {
    // Not Array.isArray: read through a QObject property, the layout's lists
    // are Qt sequence wrappers, which have a length but are not JS arrays.
    var list = layout[regions[r]]
    var entries = list && typeof list === "object" && typeof list.length === "number" ? list : []
    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i]
      if (!entry || typeof entry !== "object" || entry.id !== id) continue
      for (var k in result) {
        if (k in entry && typeof entry[k] === typeof result[k]) result[k] = entry[k]
      }
      return result
    }
  }
  return result
}

// ---------------------------------------------------------------- engine

var ENGINES = ["podman", "docker"]

// The engine never comes from anything a user typed into a field: anything
// but exactly "docker" is podman, the distrobox default on this desktop.
function engineFor(value) {
  return value === "docker" ? "docker" : "podman"
}

// Every distrobox call starts here. distrobox honours DBX_CONTAINER_MANAGER in
// enter, stop, rm, create and upgrade; without it, autodetection prefers
// podman, and a docker user's `x` could delete a podman box of the same name.
// DBX_NON_INTERACTIVE=0 overrides an inherited 1, with which enter and upgrade
// create a missing box without asking.
// NOTIFY_SOCKET is the desktop service's, inherited through the bar. podman
// would use it to make the box's conmon that service's main process, and
// stopping the box would then end the whole session.
function dbx(engine) {
  return ["env", "-u", "NOTIFY_SOCKET", "DBX_CONTAINER_MANAGER=" + engineFor(engine), "DBX_NON_INTERACTIVE=0"]
}

function versionArgv(engine) {
  return dbx(engine).concat(["distrobox", "--version"])
}

// ---------------------------------------------------------------- commands
//
// Argv arrays only. Each returns null when an input would not be safe in its
// slot, and the caller does nothing.

// Always -a: a stopped box still exists, so it still counts, its name is still
// taken, and IPC can still start it. showStopped only hides it in the view
// (visibleBoxes).
function listArgv(engine) {
  return [engineFor(engine), "ps", "-a"].concat(["--no-trunc", "--filter", "label=manager=distrobox", "--format", BOX_FORMAT])
}

function allNames(names) {
  var list = names || []
  if (list.length === 0) return false
  for (var i = 0; i < list.length; i++) {
    if (!isBoxName(list[i])) return false
  }
  return true
}

function inspectHomesArgv(engine, names) {
  if (!allNames(names)) return null
  return [engineFor(engine), "inspect", "--type", "container", "--format", HOME_FORMAT].concat(names)
}

// By ID: a box made again under the same name has another log.
function logsArgv(engine, id) {
  return isContainerId(id) ? [engineFor(engine), "logs", "--timestamps", "--tail", "400", id] : null
}

// What `l` shows once the engine has answered.
function logResult(lines, code, name) {
  if (code !== 0) return ["Could not read the log: " + (errorText((lines || []).join("\n")) || "exit " + code)]
  return lines && lines.length > 0 ? logInOrder(lines) : [name + " has not logged anything"]
}

// stdout and stderr arrive through two pipes, each in order but not with each
// other. Sorts by the engine's time stamps and takes them off.
function logInOrder(lines) {
  var at = ""
  return lines.map(function(line, i) {
    var m = /^(\d{4}-\d\d-\d\dT[\d:]+)\.?(\d*)(?:Z|[+-][\d:]+)(?: (.*))?$/.exec(line)
    if (m) at = m[1] + "." + (m[2] + "000000000").substring(0, 9)
    return { at: at, i: i, text: m ? m[3] || "" : line }
  }).sort(function(a, b) {
    return a.at < b.at ? -1 : a.at > b.at ? 1 : a.i - b.i
  }).map(function(entry) { return entry.text })
}

// Runs inside a terminal. distrobox enter waits for the box's first-run setup
// itself, so a freshly created box can be entered straight away.
function enterArgv(engine, name) {
  if (!isBoxName(name)) return null
  return ["omarchy-launch-tui", "--app-id=org.omarchy.distrobox-enter"]
    .concat(dbx(engine), ["distrobox", "enter", name])
}

// Not `<engine> start`: that returns while distrobox-init is still setting the
// box up, and `ps` already says running. `enter -T -- true` starts the box the
// way distrobox does, waits for the setup to finish, then exits.
function startArgv(engine, name) {
  if (!isBoxName(name)) return null
  return detached(dbx(engine).concat(["distrobox", "enter", "--name", name, "-T", "--", "true"]))
}

function stopArgv(engine, names) {
  if (!allNames(names)) return null
  return detached(dbx(engine).concat(["distrobox", "stop", "--yes"], names))
}

// Two commands, run back to back under one lock.
function restartArgvs(engine, name) {
  if (!isBoxName(name)) return null
  return [stopArgv(engine, [name]), startArgv(engine, name)]
}

// A name can come to mean another container while a delete question is open, so
// a delete first asks which container has the name now. Detached like the
// delete itself: it runs under the same lock and a cancel signals its group.
function inspectIdArgv(engine, name) {
  if (!isBoxName(name)) return null
  return detached([engineFor(engine), "inspect", "--type", "container", "--format", "{{.Id}}", name])
}

function sameContainer(output, id) {
  return trim(id) !== "" && trim(output) === trim(id)
}

// --force already makes distrobox rm non-interactive. No --rm-home: 1.8 ignores
// it, and 2.0 checks too little before it deletes. See homeStep.
function removeArgv(engine, name) {
  if (!isBoxName(name)) return null
  return detached(dbx(engine).concat(["distrobox", "rm", "--force", name]))
}

// No DBX_NON_INTERACTIVE: an upgrade of a box that exists asks nothing, and
// for one that vanished, "non-interactive" means answering yes to "create
// it now?". State answers every prompt with "n" instead.
function upgradeArgv(engine, name) {
  if (!isBoxName(name)) return null
  return detached(dbx(engine).concat(["distrobox", "upgrade", name]))
}

// U: one upgrade per box, not `distrobox upgrade --all`, which gives up at the
// first box whose container will not start and leaves the rest untouched.
function upgradeAllArgvs(engine, names) {
  var list = names || []
  if (list.length === 0) return null
  var out = []
  for (var i = 0; i < list.length; i++) {
    var argv = upgradeArgv(engine, list[i])
    if (!argv) return null
    out.push(argv)
  }
  return out
}

// The last line of an upgrade-all, from [{name, code}], and who failed.
function upgradeSummary(results) {
  var list = results || []
  var failed = []
  for (var i = 0; i < list.length; i++) if (list[i].code !== 0) failed.push(list[i].name)
  var text = "── upgraded " + (list.length - failed.length) + " of " + list.length
  if (failed.length > 0) text += " · failed: " + failed.join(", ")
  return { text: text, failed: failed }
}

function copyTextArgv(text) {
  if (typeof text !== "string" || text === "") return null
  return ["wl-copy", "--trim-newline", text]
}

function copyArgv(name) {
  return isBoxName(name) ? copyTextArgv(name) : null
}

// What `nixarchy box promote <name>` prints, byte for byte (nixarchy
// pkgs/box.nix). The user pastes it into their flake; nothing here writes it.
// The name and the image are the only values interpolated, and both regexes
// exclude every character that could close the Nix string or the comment.
var NIX_KEYWORDS = ["assert", "else", "if", "in", "inherit", "let", "or", "rec", "then", "with"]

// A box name as a Nix attribute: bare when it is a plain identifier, quoted
// otherwise ("my.box" would nest, "2box" would not parse). isBoxName already
// keeps quotes, backslashes and $ out, so the quoted form needs no escaping.
function nixAttrName(name) {
  var bare = /^[A-Za-z_][A-Za-z0-9_'-]*$/.test(name) && NIX_KEYWORDS.indexOf(name) === -1
  return bare ? name : "\"" + name + "\""
}

// null for an image known only by its digest too: isImageRef reads "sha256:…" as
// a name and a tag, and nothing can pull that.
function promoteSnippet(name, image, engine) {
  if (!isBoxName(name) || !isImageRef(image) || /^sha256:[a-f0-9]{64}$/.test(image)) return null
  return "programs.nixarchy.services.boxes.machines." + nixAttrName(name) + " = {\n" +
    "  image = \"" + image + "\";\n" +
    "  # Add whatever else this box needs -- additional_packages, init_hooks,\n" +
    "  # exported_apps -- see distrobox-assemble's manual. This snippet only\n" +
    "  # knows what " + engineFor(engine) + " recorded for the image; nothing else about how\n" +
    "  # '" + name + "' was set up by hand is knowable after the fact -- that is the\n" +
    "  # whole point of promoting it: from here on it is declared instead.\n" +
    "};"
}

// ---------------------------------------------------------------- row actions

function action(verb, glyph, tooltip, danger, enabled) {
  return { verb: verb, glyph: glyph, tooltip: tooltip, danger: danger === true, enabled: enabled !== false }
}

// `lock` is {mutating}. While anything mutates, only entering stays open:
// entering never changes the box, and it waits for any setup on its own.
function actionsFor(row, lock) {
  if (!row) return []
  var free = !(lock && lock.mutating)
  var out = [action("enter", Glyph.enter, "Enter in a terminal  (enter)", false, true)]
  if (row.up) {
    out.push(action("restart", Glyph.restart, "Restart  (r)", false, free))
    out.push(action("stop", Glyph.stop, "Stop  (s)", true, free))
  } else {
    out.push(action("start", Glyph.play, row.failing ? "Try again  (s)" : "Start  (s)", false, free))
  }
  out.push(action("upgrade", Glyph.upgrade, "Upgrade packages  (g)", false, free))
  // Read-only, so the lock does not matter.
  if (row.failing) out.push(action("log", Glyph.logs, "Why it failed: its log  (L)", false, true))
  // apart: drawn away from the rest, so a slip does not land on it.
  out.push(Object.assign(action("remove", Glyph.remove, "Delete  (x)", true, free), { apart: true }))
  return out
}

function allowsVerb(row, verb, lock) {
  var actions = actionsFor(row, lock)
  for (var i = 0; i < actions.length; i++) {
    if (actions[i].verb === verb) return actions[i].enabled
  }
  return false
}

// ------------------------------------------- deleting a box with its home
//
// A pure sequence: homeStart gives the first command, and homeStep takes what
// it printed and gives the next one, an error, or the end. Nothing here trusts
// the list on screen. A survey of every container of the engine, their mounts,
// the real paths and this machine's own mounts runs before the question, after the
// yes, and once more when the box is gone. Anything unexpected ends it.
//
// job: {id, name, engine, hostHome}, and from the first survey also {path,
// ident}: the directory the user was asked about, by name and by device and
// inode. `phase` is ask, delete or gone.

var HOME_PROTECTED = ["", "/.config", "/.ssh", "/.local/share/distrobox", "/.local/share/containers"]

// HOME only: the rest of the environment can hold secrets. {{.Id}} bare: podman
// does not know it inside json.
var SURVEY_FORMAT = '{"id":"{{.Id}}","name":{{json .Name}},"home":[{{range .Config.Env}}{{if and (ge (len .) 5) (eq (slice . 0 5) "HOME=")}}{{json .}},{{end}}{{end}}""],"mounts":{{json .Mounts}}}'

function isPlainPath(value) {
  return typeof value === "string" && /^\/[^\x00-\x1f\x7f]*$/.test(value)
}

// a is b, or above it.
function holds(a, b) {
  return a === b || a === "/" || b.indexOf(a + "/") === 0
}

function unique(list) {
  return list.filter(function(item, i) { return list.indexOf(item) === i })
}

// /proc/self/mountinfo: [{disk, root, point}], or null when it cannot be read.
function parseMounts(text) {
  var out = String(text || "").split("\n").filter(function(l) { return l !== "" }).map(function(line) {
    var f = line.split(" ").map(function(v) {
      return v.replace(/\\([0-7]{3})/g, function(_, o) { return String.fromCharCode(parseInt(o, 8)) })
    })
    return { disk: f[2], root: f[3], point: f[4] }
  })
  var sound = out.every(function(m) { return /^\d+:\d+$/.test(m.disk || "") && m.root && isPlainPath(m.point) })
  return sound && out.some(function(m) { return m.point === "/" }) ? out : null
}

// A path as its disk and its place there. Two names for one directory, such as
// a bind mount, give the same answer, and so do the directories above and below.
function onDisk(path, mounts) {
  var best = null
  // A later mount on the same point hides the earlier one.
  mounts.forEach(function(m) { if (holds(m.point, path) && (!best || m.point.length >= best.point.length)) best = m })
  var rest = path.substring(best.point === "/" ? 0 : best.point.length)
  return { disk: best.disk, path: ((best.root === "/" ? "" : best.root) + rest).replace(/(.)\/$/, "$1") || "/" }
}

function homeStart(job, phase) {
  if (!job || !isContainerId(job.id) || !isBoxName(job.name) || !isPlainPath(job.hostHome) || job.hostHome === "/") return null
  if (phase !== "ask" && !(isPlainPath(job.path) && job.ident)) return null
  // The paths an engine reports are its own machine's.
  return { job: Object.assign({}, job, { phase: phase, step: "local" }), argv: localArgv(job.engine) }
}

function localArgv(engine) {
  return detached(engineFor(engine) === "docker" ? ["docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]
    : ["podman", "info", "--format", "{{.Host.ServiceIsRemote}}"])
}

function isLocal(engine, answer) {
  return engineFor(engine) === "docker" ? /^unix:\/\/\/\S+$/.test(trim(answer)) : trim(answer) === "false"
}

function homeStep(job, code, out, err) {
  function fail(why) { return { error: why } }
  function next(step, argv, more) { return { job: Object.assign({}, job, { step: step }, more || {}), argv: detached(argv) } }
  var kept = job.phase === "gone" ? job.name + " is deleted, but its home " + job.path + " was kept: " : "The home of " + job.name + " cannot be deleted: "
  var engine = engineFor(job.engine)
  var text = String(out || "")

  if (job.step === "erase") {
    return code === 0 ? { done: true }
      : fail(job.name + " is deleted, but not all of its home " + job.path + ": " + (errorText(err) || "exit " + code))
  }
  if (job.step === "remove") {
    var refused = deleteRefusal(text)
    if (code !== 0 || refused) return fail(refused || errorText(err) || "deleting " + job.name + " failed (exit " + code + ")")
    return homeStart(job, "gone")
  }
  if (code !== 0) return fail(kept + (job.step === "stat" ? "there is no directory " + job.survey.path : errorText(err) || job.step + " failed"))

  if (job.step === "local") {
    if (!isLocal(engine, text)) return fail(kept + engine + " runs on another machine")
    return next("list", [engine, "ps", "-a", "--no-trunc", "--format", "{{.ID}}"])
  }

  if (job.step === "list") {
    var ids = unique(text.split("\n").map(trim).filter(Boolean))
    if (!ids.every(function(id) { return /^[0-9a-f]{64}$/.test(id) })) return fail(kept + "the list of containers could not be read")
    var there = ids.indexOf(job.id) !== -1
    if (job.phase === "gone" && there) return fail(job.name + " is still there; its home was kept")
    // An empty answer proves nothing: the others seen before must still be in it.
    if (job.phase === "gone" && job.ids.some(function(id) { return id !== job.id && ids.indexOf(id) === -1 })) return fail(kept + "the list of containers changed meanwhile")
    if (job.phase !== "gone" && !there) return fail(job.name + " is no longer there; nothing was deleted")
    if (ids.length === 0) return homeStep(Object.assign({}, job, { step: "inspect", ids: ids }), 0, "", "")
    return next("inspect", [engine, "inspect", "--type", "container", "--format", SURVEY_FORMAT].concat(ids), { ids: ids })
  }

  if (job.step === "inspect") {
    var boxes = parseSurvey(text)
    if (!boxes || boxes.map(function(b) { return b.id }).sort().join() !== job.ids.slice().sort().join()) return fail(kept + "the containers could not all be read")
    var target = job.path
    var used = []
    var homes = []
    for (var i = 0; i < boxes.length; i++) {
      var env = boxes[i].home.filter(function(h) { return h !== "" })
      var home = env.length > 0 ? env[env.length - 1].substring(5) : ""
      var source = ""
      boxes[i].mounts.forEach(function(m) {
        if (home && m.Destination === home && m.Type === "bind") source = m.Source
        if (boxes[i].id !== job.id && m.Source) used.push(m.Source)
      })
      if (boxes[i].id === job.id) {
        // distrobox deletes by name, so the name must still be this box's.
        if (boxes[i].name.replace(/^\//, "") !== job.name) return fail(job.name + " was renamed or replaced since you were asked; nothing was deleted")
        if (!source) return fail(kept + "no directory of yours is mounted there")
        target = source
      } else if (source) homes.push(source)
    }
    var paths = [target].concat(HOME_PROTECTED.map(function(p) { return job.hostHome + p }), homes, unique(used))
    if (!paths.every(isPlainPath)) return fail(kept + "a path has a character that is not allowed")
    return next("realpath", ["realpath", "-m", "-z", "--"].concat(paths), { homes: homes.length, count: paths.length })
  }

  if (job.step === "realpath") {
    var real = text.split("\0")
    var from = 1 + HOME_PROTECTED.length
    // Every path ends in a NUL, so the last piece is empty.
    if (real.pop() !== "" || real.length !== job.count || !real.every(isPlainPath)) return fail(kept + "its real path could not be read")
    return next("mounts", ["cat", "/proc/self/mountinfo"], { survey: {
      path: real[0], mine: real.slice(1, from), homes: real.slice(from, from + job.homes), used: real.slice(from + job.homes)
    } })
  }

  if (job.step === "mounts") {
    var mounts = parseMounts(text)
    if (!mounts) return fail(kept + "the mounts of this machine could not be read")
    var why = homeRefusal(job.survey, mounts)
    if (why) return fail(kept + why)
    return next("stat", ["stat", "-c", "%d:%i %f", "--", job.survey.path])
  }

  if (job.step === "stat") {
    var path = job.survey.path
    var seen = /^(\d+:\d+) ([0-9a-f]+)$/.exec(trim(text))
    // The file type is in the mode's top four bits.
    if (!seen || (parseInt(seen[2], 16) & 0xf000) !== 0x4000) return fail(kept + path + " is not a directory")
    if (job.phase === "ask") return { done: true, job: Object.assign({}, job, { path: path, ident: seen[1] }) }
    if (path !== job.path || seen[1] !== job.ident) return fail(kept + "it is not the directory you were asked about any more")
    if (job.phase === "delete") return { job: Object.assign({}, job, { step: "remove" }), argv: removeArgv(job.engine, job.name) }
    return next("erase", ["rm", "-rf", "--one-file-system", "--preserve-root=all", "--", path])
  }
  return fail(kept + "unexpected step")
}

// Null when any record is not what SURVEY_FORMAT should give: a container whose
// mounts are not known could be using the home.
function parseSurvey(text) {
  try {
    var boxes = text.split("\n").filter(function(l) { return l !== "" }).map(function(line) { return JSON.parse(line) })
    var sound = boxes.every(function(b) {
      return b && typeof b.id === "string" && typeof b.name === "string" && Array.isArray(b.home) && Array.isArray(b.mounts)
        && b.home.every(function(h) { return typeof h === "string" })
        && b.mounts.every(function(m) { return m && typeof m.Source === "string" && typeof m.Destination === "string" })
    })
    return sound ? boxes : null
  } catch (e) {
    return null
  }
}

// Why this directory must stay, or "".
function homeRefusal(survey, mounts) {
  var path = survey.path
  var here = onDisk(path, mounts)
  function above(a, b) { return a.disk === b.disk && holds(a.path, b.path) }
  function isAbove(other) { return holds(path, other) || above(here, onDisk(other, mounts)) }
  if (isAbove(survey.mine[0])) return path + " is your own home, or above it"
  for (var i = 1; i < survey.mine.length; i++) if (isAbove(survey.mine[i])) return path + " holds " + survey.mine[i]
  if (mounts.some(function(m) { return holds(path, m.point) })) return "something is mounted in " + path
  if (survey.homes.concat(survey.used).some(isAbove)) return "another container uses " + path
  var mine = onDisk(survey.mine[0], mounts)
  if (survey.homes.some(function(home) {
    var other = onDisk(home, mounts)
    return !(other.disk === mine.disk && other.path === mine.path) && (holds(home, path) || above(other, here))
  })) return path + " is in the home of another box"
  return ""
}

// After K. Only `rm` can have deleted part of the home.
function homeCancelled(job) {
  if (job.phase === "ask") return "Checking the home of " + job.name + " cancelled"
  if (job.step === "erase") return "Cancelled while deleting " + job.path + "; part of it may be gone"
  return "Deleting " + job.name + " cancelled; its home " + job.path + " was kept"
}

function hasOwnHome(box, hostHome) {
  var host = trim(hostHome).replace(/\/+$/, "")
  return !!(box && box.home && host && box.home !== host)
}

function removeHomeMessage(job) {
  return "Delete the box “" + job.name + "” and everything in " + job.path + "? This cannot be undone."
}

function removeMessage(box, hostHome) {
  if (!box) return ""
  var home = !box.home ? "Its home directory could not be read; it is kept."
    : box.home !== trim(hostHome).replace(/\/+$/, "")
    ? "Its home directory " + box.home + " is kept."
    : "It shares your home directory, which is not touched."
  return "Delete the box “" + box.name + "”? " + home
}

function stopAllMessage(count) {
  return "Stop " + plural(count, "running box") + "?"
}

// ---------------------------------------------------------------- images

// Fully qualified on purpose: podman on nixarchy has no unqualified-search
// registries, so a short name like "alpine" never resolves.
var DEFAULT_IMAGE = "registry.fedoraproject.org/fedora-toolbox:latest"

var IMAGES = [
  { value: "registry.fedoraproject.org/fedora-toolbox:latest", label: "Fedora toolbox" },
  { value: "quay.io/fedora/fedora:latest", label: "Fedora" },
  { value: "quay.io/toolbx/ubuntu-toolbox:26.04", label: "Ubuntu 26.04 toolbox" },
  { value: "quay.io/toolbx/ubuntu-toolbox:24.04", label: "Ubuntu 24.04 toolbox" },
  { value: "docker.io/library/ubuntu:26.04", label: "Ubuntu 26.04" },
  { value: "docker.io/library/ubuntu:24.04", label: "Ubuntu 24.04" },
  { value: "quay.io/toolbx-images/debian-toolbox:13", label: "Debian 13 toolbox" },
  { value: "docker.io/library/debian:13", label: "Debian 13" },
  { value: "quay.io/toolbx-images/debian-toolbox:12", label: "Debian 12 toolbox" },
  { value: "docker.io/library/debian:12", label: "Debian 12" },
  { value: "quay.io/toolbx/arch-toolbox:latest", label: "Arch toolbox" },
  { value: "quay.io/toolbx-images/alpine-toolbox:latest", label: "Alpine toolbox" },
  { value: "registry.opensuse.org/opensuse/distrobox:latest", label: "openSUSE Tumbleweed" },
  { value: "quay.io/toolbx-images/rockylinux-toolbox:10", label: "Rocky Linux 10 toolbox" },
  { value: "quay.io/toolbx-images/rockylinux-toolbox:9", label: "Rocky Linux 9 toolbox" },
  { value: "quay.io/toolbx-images/almalinux-toolbox:10", label: "AlmaLinux 10 toolbox" },
  { value: "quay.io/toolbx-images/almalinux-toolbox:9", label: "AlmaLinux 9 toolbox" },
  { value: "quay.io/toolbx-images/centos-toolbox:stream10", label: "CentOS Stream 10 toolbox" },
  { value: "quay.io/toolbx-images/centos-toolbox:stream9", label: "CentOS Stream 9 toolbox" }
]

function imagesMatching(query) {
  var q = trim(query).toLowerCase()
  if (!q) return IMAGES.slice()
  var out = []
  for (var i = 0; i < IMAGES.length; i++) {
    if ((IMAGES[i].value + " " + IMAGES[i].label).toLowerCase().indexOf(q) !== -1) out.push(IMAGES[i])
  }
  return out
}

// ---------------------------------------------------------------- validation
//
// distrobox-create builds one command string and runs `eval ${cmd}` on the
// host. Each field lands in a different spot of that string: some unquoted,
// some inside "…", the init hook inside '…'. So each field is checked against
// what is safe in *its* spot, never against a blocklist of "bad" characters.

function isHostname(value) {
  var text = String(value || "")
  if (!text || text.length > 64) return false
  var labels = text.split(".")
  for (var i = 0; i < labels.length; i++) {
    if (!/^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(labels[i])) return false
  }
  return true
}

// registry[:port]/path[:tag][@sha256:digest], lowercase path, the OCI grammar
// without its rarely used corners.
function isImageRef(value) {
  return /^[a-z0-9]+([._-][a-z0-9]+)*(:[0-9]{1,5})?(\/[a-z0-9]+(([._]|__|-+)[a-z0-9]+)*)*(:[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})?(@sha256:[a-f0-9]{64})?$/.test(String(value || ""))
    && String(value).length <= 255
}

// No registry host in front: the engine would have to guess one.
function isShortName(value) {
  var text = String(value || "")
  var slash = text.indexOf("/")
  if (slash === -1) return true
  var host = text.substring(0, slash)
  return host.indexOf(".") === -1 && host.indexOf(":") === -1 && host !== "localhost"
}

function isPlatform(value) {
  return /^[a-z0-9]+\/[a-z0-9_]+(\/[a-z0-9]+)?$/.test(String(value || ""))
}

// ponytail: no spaces or quotes in paths. Paths with spaces are a follow-up;
// they would need a quoting story through distrobox's eval.
function isPath(value) {
  return /^(\/|~\/)[A-Za-z0-9_.\/+-]*$/.test(String(value || "")) && String(value).length <= 4096
}

var VOLUME_OPTION = /^(ro|rw|z|Z|U|O|rslave|rshared|rprivate|slave|shared|private|nocopy|nosuid|nodev|noexec|suid|dev|exec)$/

function isVolumeSpec(value) {
  var parts = String(value || "").split(":")
  if (parts.length < 2 || parts.length > 3) return false
  if (!isPath(parts[0]) || !isPath(parts[1])) return false
  if (parts.length === 3) {
    var opts = parts[2].split(",")
    for (var i = 0; i < opts.length; i++) {
      if (!VOLUME_OPTION.test(opts[i])) return false
    }
  }
  return true
}

function tokens(value) {
  var text = trim(value)
  return text ? text.split(/\s+/) : []
}

function everyToken(value, test) {
  var list = tokens(value)
  for (var i = 0; i < list.length; i++) {
    if (!test(list[i])) return false
  }
  return true
}

function isVolumeList(value) {
  return everyToken(value, isVolumeSpec)
}

function isPackageList(value) {
  return everyToken(value, function(t) { return /^[A-Za-z0-9_.+:@=][A-Za-z0-9_.+:@=-]*$/.test(t) })
}

// Flags for the engine, spliced unquoted into the eval'd command. Only
// --flag or --flag=value tokens, with a value charset the shell ignores.
function isFlagList(value) {
  return everyToken(value, function(t) { return /^--?[A-Za-z0-9][A-Za-z0-9-]*(=[A-Za-z0-9_.\/:@,+=-]*)?$/.test(t) })
}

function hasControlChars(value) {
  return /[\x00-\x1f\x7f]/.test(String(value || ""))
}

// Lands inside "…" in the host eval: " \ $ and ` are the only characters that
// act there. The hook itself is shell, run later inside the box.
function isPreInitHook(value) {
  var text = String(value || "")
  return !hasControlChars(text) && !/["\\$`]/.test(text)
}

// Lands inside '…' in the host eval, where only ' can end the quoting.
function isInitHook(value) {
  var text = String(value || "")
  return !hasControlChars(text) && text.indexOf("'") === -1
}

// distrobox puts --home inside "…", where the shell does not expand ~. A
// literal "~/x" would become a directory called "~" wherever distrobox ran.
function expandHome(path, hostHome) {
  var text = String(path || "")
  // Not trimmed: a home that ends in a space must fail isPath, not lose it.
  var host = String(hostHome || "").replace(/\/+$/, "")
  return text.indexOf("~/") === 0 && host ? host + text.substring(1) : text
}

function expandVolume(spec, hostHome) {
  var parts = String(spec).split(":")
  parts[0] = expandHome(parts[0], hostHome)
  parts[1] = expandHome(parts[1], hostHome)
  return parts.join(":")
}

// ---------------------------------------------------------------- form

var UNSHARE = [
  { key: "unshareDevsys", flag: "--unshare-devsys", label: "Unshare /dev and /sys" },
  { key: "unshareGroups", flag: "--unshare-groups", label: "Unshare groups" },
  { key: "unshareIpc", flag: "--unshare-ipc", label: "Unshare IPC" },
  { key: "unshareNetns", flag: "--unshare-netns", label: "Unshare the network" },
  { key: "unshareProcess", flag: "--unshare-process", label: "Unshare processes" }
]

function emptyForm() {
  return {
    name: "",
    image: DEFAULT_IMAGE,
    pull: false,
    home: "",
    additionalPackages: "",
    init: false,
    nvidia: false,
    hostname: "",
    clone: "",
    volumes: "",
    additionalFlags: "",
    initHooks: "",
    preInitHooks: "",
    platform: "",
    unshareAll: false,
    unshareDevsys: false,
    unshareGroups: false,
    unshareIpc: false,
    unshareNetns: false,
    unshareProcess: false,
    noEntry: false,
    // Which template filled the form, if any. Never reaches argv: it only lets
    // the Init switch add or remove that template's init packages.
    template: ""
  }
}

// A row that is shown but does nothing: neither keys nor the mouse select it.
function inertField(field, form) {
  if (!field || !form) return false
  return (field.underAll === true && form.unshareAll === true) || (field.key === "image" && trim(form.clone) !== "")
}

var PATH_CHARS = "letters, digits and _ . / + -"

function cloneRunning(name) {
  return name + " is running; stop it first (s) to clone it"
}

// {ok, errors: {field: text}, warnings: {field: text}}. An error blocks the
// create; a warning is shown and allowed.
//
// distrobox 2.0.0 splits --volume and --additional-flags at commas. It is fixed
// after that release, and an unknown version is let through: a wrong guess
// fails with an error and creates nothing.
//
// With a hostHome, a ~ path is checked again in the form distrobox will see.
function validateForm(form, boxes, version, hostHome) {
  var f = form || {}
  var errors = {}
  var warnings = {}
  var name = trim(f.name)
  var clone = trim(f.clone)

  if (!name) errors.name = "A name is required"
  else if (!isBoxName(name)) errors.name = "Letters, digits and _ . - only, starting with a letter or digit, at most 63"
  else if (boxByName(boxes, name)) errors.name = "A box called " + name + " already exists"

  if (clone) {
    var source = boxByName(boxes, clone)
    if (!source) errors.clone = "No box called " + clone
    else if (f.cloneId && source.fullId !== f.cloneId) errors.clone = clone + " was replaced since you chose it"
    else if (source.up) errors.clone = cloneRunning(clone)
  } else {
    var image = trim(f.image)
    if (!image) errors.image = "An image is required"
    else if (!isImageRef(image)) errors.image = "Not an image reference, e.g. " + DEFAULT_IMAGE
    else if (isShortName(image)) warnings.image = "No registry given; podman here may not resolve short names"
  }

  if (trim(f.hostname) && !isHostname(trim(f.hostname))) errors.hostname = "Letters, digits, - and dots, at most 64"
  if (trim(f.platform) && !isPlatform(trim(f.platform))) errors.platform = "Like linux/amd64 or linux/arm64/v8"
  if (trim(f.home) && !isPath(trim(f.home))) errors.home = "An absolute path or ~/path, using " + PATH_CHARS
  if (!isVolumeList(f.volumes)) errors.volumes = "Space-separated host:box[:ro] pairs, paths using " + PATH_CHARS
  if (hostHome) {
    var spelled = "~ is " + hostHome + " here; paths can only use " + PATH_CHARS
    if (!errors.home && trim(f.home) && !isPath(expandHome(trim(f.home), hostHome))) errors.home = spelled
    if (!errors.volumes && !everyToken(f.volumes, function(t) {
      var parts = t.split(":")
      return isPath(expandHome(parts[0], hostHome)) && isPath(expandHome(parts[1], hostHome))
    })) errors.volumes = spelled
  }
  if (!isPackageList(f.additionalPackages)) errors.additionalPackages = "Space-separated package names"
  if (!isFlagList(f.additionalFlags)) errors.additionalFlags = "Space-separated --flag or --flag=value, no spaces inside a value"
  if (version === "2.0.0") {
    var fields = ["volumes", "additionalFlags"]
    for (var i = 0; i < fields.length; i++) {
      if (!errors[fields[i]] && String(f[fields[i]] || "").indexOf(",") !== -1)
        errors[fields[i]] = "distrobox 2.0.0 breaks this at the comma; other versions do not"
    }
  }
  if (!isPreInitHook(f.preInitHooks)) errors.preInitHooks = "Cannot contain \" \\ $ ` or line breaks"
  if (!isInitHook(f.initHooks)) errors.initHooks = "Cannot contain ' or line breaks"

  var ok = true
  for (var k in errors) { ok = false; break }
  return { ok: ok, errors: errors, warnings: warnings }
}

// The full `distrobox create` argv for a form, or null if validateForm says no.
function createArgv(form, engine, boxes, hostHome, version) {
  if (!validateForm(form, boxes, version, hostHome).ok) return null
  var f = form
  var argv = detached(dbx(engine).concat(["distrobox", "create", "--yes", "--name", trim(f.name)]))
  if (trim(f.clone)) argv.push("--clone", trim(f.clone))
  else argv.push("--image", trim(f.image))
  if (trim(f.hostname)) argv.push("--hostname", trim(f.hostname))
  if (f.pull === true) argv.push("--pull")
  if (trim(f.home)) argv.push("--home", expandHome(trim(f.home), hostHome))
  var volumes = tokens(f.volumes)
  for (var v = 0; v < volumes.length; v++) argv.push("--volume", expandVolume(volumes[v], hostHome))
  if (trim(f.additionalFlags)) argv.push("--additional-flags", tokens(f.additionalFlags).join(" "))
  if (trim(f.additionalPackages)) argv.push("--additional-packages", tokens(f.additionalPackages).join(" "))
  if (trim(f.initHooks)) argv.push("--init-hooks", trim(f.initHooks))
  if (trim(f.preInitHooks)) argv.push("--pre-init-hooks", trim(f.preInitHooks))
  if (f.init === true) argv.push("--init")
  if (f.nvidia === true) argv.push("--nvidia")
  if (trim(f.platform)) argv.push("--platform", trim(f.platform))
  if (f.unshareAll === true) {
    argv.push("--unshare-all")
  } else {
    for (var u = 0; u < UNSHARE.length; u++) {
      if (f[UNSHARE[u].key] === true) argv.push(UNSHARE[u].flag)
    }
  }
  if (f.noEntry === true) argv.push("--no-entry")
  return argv
}

// One line for the top of the log.
function formSummary(form) {
  var f = form || {}
  return "create " + trim(f.name) + " from " + (trim(f.clone) ? "clone of " + trim(f.clone) : trim(f.image))
}

// ---------------------------------------------------------------- form layout
//
// The order the form shows its fields in, and what each one is. `kind` picks
// the widget: text, image (text plus the curated list), bool, clone (cycles
// through stopped boxes), or section (the Advanced switch).

var FORM_FIELDS = [
  { key: "name", kind: "text", label: "Name", hint: "Required. Letters, digits, _ . -" },
  { key: "template", kind: "template", label: "Distro", hint: "↓ picks a distro; fills image, packages and home" },
  { key: "advanced", kind: "section", label: "Advanced" },
  { key: "image", kind: "image", label: "Image", hint: "↓ picks from the list, or type a full reference", advanced: true },
  { key: "pull", kind: "bool", label: "Pull the image even if it is already here", advanced: true },
  { key: "home", kind: "text", label: "Home directory", hint: "Empty shares your home. e.g. ~/.local/share/distrobox/NAME", advanced: true },
  { key: "additionalPackages", kind: "text", label: "Extra packages", hint: "Installed on first start, space-separated", advanced: true },
  { key: "init", kind: "bool", label: "Run an init system (systemd) inside", hint: "The image must ship systemd (toolbox images do not): add systemd to Extra packages", advanced: true },
  { key: "nvidia", kind: "bool", label: "Share the NVIDIA driver", advanced: true },
  { key: "hostname", kind: "text", label: "Hostname", advanced: true },
  { key: "clone", kind: "clone", label: "Clone from", hint: "space cycles through stopped boxes", advanced: true },
  { key: "volumes", kind: "text", label: "Volumes", hint: "host:box[:ro] pairs, space-separated", advanced: true },
  { key: "additionalFlags", kind: "text", label: "Engine flags", hint: "--flag or --flag=value, space-separated", advanced: true },
  { key: "initHooks", kind: "text", label: "Init hooks", hint: "Shell run in the box at each start; no '", advanced: true },
  { key: "preInitHooks", kind: "text", label: "Pre-init hooks", hint: "Shell run before setup; no \" \\ $ `", advanced: true },
  { key: "platform", kind: "text", label: "Platform", hint: "e.g. linux/arm64", advanced: true },
  { key: "unshareAll", kind: "bool", label: "Unshare everything below", advanced: true },
  { key: "unshareDevsys", kind: "bool", label: "Unshare /dev and /sys", advanced: true, underAll: true },
  { key: "unshareGroups", kind: "bool", label: "Unshare groups", advanced: true, underAll: true },
  { key: "unshareIpc", kind: "bool", label: "Unshare IPC", advanced: true, underAll: true },
  { key: "unshareNetns", kind: "bool", label: "Unshare the network", advanced: true, underAll: true },
  { key: "unshareProcess", kind: "bool", label: "Unshare processes", advanced: true, underAll: true },
  { key: "noEntry", kind: "bool", label: "No app-menu entry", advanced: true }
]

function visibleFields(advanced) {
  var out = []
  for (var i = 0; i < FORM_FIELDS.length; i++) {
    if (!FORM_FIELDS[i].advanced || advanced) out.push(FORM_FIELDS[i])
  }
  return out
}

// An error in a field that Advanced hides.
function hiddenError(errors) {
  return FORM_FIELDS.some(function(f) { return f.advanced === true && !!errors[f.key] })
}

// Where the cursor lands to show the first error: in field order.
function firstErrorIndex(fields, errors) {
  for (var i = 0; i < (fields || []).length; i++) {
    if (errors && errors[fields[i].key]) return i
  }
  return -1
}

// With the ID of the box it was chosen from: by the time of the create, the
// name can mean another box, or one of the other engine.
function setClone(form, name, boxes) {
  var next = Object.assign({}, form, { clone: name })
  var source = boxByName(boxes, name)
  if (source) next.cloneId = source.fullId
  else delete next.cloneId
  // Back to a plain Blank, which shares your home, unless one was typed.
  if (!name && !next.template && next.homeAuto) {
    next.homeAuto = false
    next.home = ""
  }
  return next
}

// C on a box: no distro, since the box is one, but still a home of its own.
function cloneForm(name, boxes) {
  return setClone(Object.assign(applyTemplate(emptyForm(), ""), { homeAuto: true }), name, boxes)
}

function stoppedBoxNames(boxes) {
  var out = []
  for (var i = 0; i < (boxes || []).length; i++) {
    if (!boxes[i].up) out.push(boxes[i].name)
  }
  return out.sort()
}

// "" (no clone) → first stopped box → … → last → "" again.
function nextClone(current, names) {
  var list = [""].concat(names || [])
  var at = list.indexOf(current || "")
  return list[(at + 1) % list.length]
}

// ---------------------------------------------------------------- templates
//
// A template fills the fields that differ from one distro to the next. The
// init packages are distrobox's own documented list (1.8.2.5,
// docs/useful_tips.md, "Using init system inside a distrobox"): the toolbox
// images ship no systemd, so --init alone fails with "no init found".
// `tested` is true only once a box from the template has been created,
// started with Init on, and entered on nixarchy.

var TEMPLATES = [
  { id: "fedora", label: "Fedora", image: "registry.fedoraproject.org/fedora-toolbox:latest",
    packages: "", initPackages: "systemd", tested: true },
  { id: "ubuntu", label: "Ubuntu 24.04", image: "quay.io/toolbx/ubuntu-toolbox:24.04",
    packages: "", initPackages: "systemd libpam-systemd pipewire-audio-client-libraries", tested: true },
  { id: "debian", label: "Debian 12", image: "quay.io/toolbx-images/debian-toolbox:12",
    packages: "", initPackages: "systemd libpam-systemd pipewire-audio-client-libraries", tested: true },
  { id: "arch", label: "Arch", image: "quay.io/toolbx/arch-toolbox:latest",
    packages: "", initPackages: "systemd", tested: true }
]

var BLANK_TEMPLATE = { id: "", label: "Blank", image: "", packages: "", initPackages: "", tested: false }

function templateById(id) {
  for (var i = 0; i < TEMPLATES.length; i++) {
    if (TEMPLATES[i].id === id) return TEMPLATES[i]
  }
  return null
}

// Blank, the built-ins, then the user's own (fileEntries, from fileTemplates),
// filtered by what has been typed.
function templateChoices(query, fileEntries) {
  var q = trim(query).toLowerCase()
  var all = [BLANK_TEMPLATE].concat(TEMPLATES, fileEntries || [])
  if (!q) return all
  var out = []
  for (var i = 0; i < all.length; i++) {
    if ((all[i].label + " " + all[i].image).toLowerCase().indexOf(q) !== -1) out.push(all[i])
  }
  return out
}

// Space-separated tokens, each once, in first-seen order.
function joinPackages(a, b) {
  var out = []
  var parts = tokens(a).concat(tokens(b))
  for (var i = 0; i < parts.length; i++) {
    if (out.indexOf(parts[i]) === -1) out.push(parts[i])
  }
  return out.join(" ")
}

// The form with a template applied: image, packages and home follow the
// template; the name is the user's and is never touched. Blank puts those
// three back to the defaults.
function applyTemplate(form, id) {
  var next = Object.assign({}, form || emptyForm())
  var defaults = emptyForm()
  var t = templateById(id)
  next.clone = ""
  delete next.cloneId
  // They belong to the template that is left.
  delete next.exports
  next.homeAuto = !!t
  if (!t) {
    next.template = ""
    next.image = defaults.image
    next.additionalPackages = defaults.additionalPackages
    next.home = defaults.home
    return next
  }
  next.template = t.id
  next.image = t.image
  next.additionalPackages = joinPackages(t.packages, next.init === true ? t.initPackages : "")
  next.home = ownHome(next.name)
  return next
}

// The form as it opens: on Fedora, or on the distro picked from an empty list,
// with that distro's id as the suggested name.
function startForm(id, boxes) {
  var form = emptyForm()
  var picked = templateById(id)
  if (picked && !boxByName(boxes, picked.id)) form.name = picked.id
  return applyTemplate(form, picked ? picked.id : "fedora")
}

function ownHome(name) {
  return isBoxName(trim(name)) ? "~/.local/share/distrobox/" + trim(name) : ""
}

// One edit by the user. While `homeAuto` is set (a built-in template was
// picked and Home not touched since), the home follows the name.
function setField(form, key, value) {
  var next = Object.assign({}, form)
  next[key] = value
  if (key === "home") next.homeAuto = false
  if (key === "name" && next.homeAuto) next.home = ownHome(value)
  return next
}

// The form as validateForm and create take it: `homeAuto` is the form view's own.
function plainForm(form) {
  var next = Object.assign({}, form)
  delete next.homeAuto
  return next
}

// The directory a path names: "." and ".." resolved, no double or last slash.
function plainPath(path) {
  var out = []
  String(path).split("/").forEach(function(part) {
    if (part === "..") out.pop()
    else if (part && part !== ".") out.push(part)
  })
  return "/" + out.join("/")
}

// The line under Distro: what the box is made from, and whose home it gets.
function formHint(form, hostHome) {
  var from = trim(form.clone) ? "a copy of " + trim(form.clone) : trim(form.image) || "no image"
  var typed = expandHome(trim(form.home), hostHome)
  var home = homeLabel(typed.charAt(0) === "/" ? plainPath(typed) : typed, hostHome)
  var where = home && home !== "~" ? "its own home in " + home : form.homeAuto ? "its own home" : "shares your home"
  var wanted = form.exports ? "\nAfter its first start this exports " + form.exports.apps.concat(form.exports.bins).join(", ") : ""
  return join([from, where]) + wanted
}

// Init on adds the current template's init packages; Init off removes exactly
// those tokens, and only those, so a package the user typed stays unless it
// is one of the template's own init packages.
function setInit(form, on) {
  var next = Object.assign({}, form || emptyForm())
  next.init = on === true
  var t = templateById(next.template)
  if (!t || !t.initPackages) return next
  if (next.init) {
    next.additionalPackages = joinPackages(next.additionalPackages, t.initPackages)
  } else {
    var drop = tokens(t.initPackages)
    var keep = []
    var have = tokens(next.additionalPackages)
    for (var i = 0; i < have.length; i++) {
      if (drop.indexOf(have[i]) === -1) keep.push(have[i])
    }
    next.additionalPackages = keep.join(" ")
  }
  return next
}

// ---------------------------------------------------------------- assemble files
//
// The user's own templates, from a `distrobox assemble` .ini file. Read here,
// in JavaScript, and never handed to distrobox: distrobox-assemble (1.8.2.5)
// writes each key=value into a file it then sources as shell, so an unquoted
// `$(...)` value runs on the host just from being read. The line rules below
// mirror its parse_file and resolve_includes; where those would produce
// something broken or ambiguous, this refuses with a reason instead of
// guessing. Every value then goes through validateForm like typed input.

var ASSEMBLE_MAX_BYTES = 65536
var ASSEMBLE_MAX_LINES = 256
var ASSEMBLE_MAX_DEPTH = 8

var ASSEMBLE_BOOLS = ["init", "pull", "nvidia", "entry", "root", "start_now", "replace",
  "unshare_all", "unshare_devsys", "unshare_groups", "unshare_ipc", "unshare_netns", "unshare_process"]
var ASSEMBLE_SINGLE = ["image", "clone", "home", "hostname"]
var ASSEMBLE_CUMULATIVE = ["volume", "additional_packages", "additional_flags", "init_hooks", "pre_init_hooks", "exported_apps", "exported_bins"]

function stripOneQuotePair(value) {
  var v = String(value)
  if (v.length >= 2 && ((v[0] === '"' && v[v.length - 1] === '"') || (v[0] === "'" && v[v.length - 1] === "'"))) {
    return v.substring(1, v.length - 1)
  }
  return v
}

// {sections: [{name, lines: [{key, value}], errors: []}], errors: []}
function parseAssemble(text) {
  var raw = String(text === undefined || text === null ? "" : text)
  var out = { sections: [], errors: [] }
  if (raw.length > ASSEMBLE_MAX_BYTES) {
    out.errors.push("the file is larger than 64 KB")
    return out
  }
  var current = null
  var lines = raw.split("\n")
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].replace(/\t/g, " ")
    if (line.charAt(0) === "#") line = ""
    line = line.replace(/\].*#.*/, "")
    line = line.replace(/ #.*/, "")
    line = line.replace(/\s*$/, "")
    if (!line) continue
    if (line.charAt(0) === "[") {
      current = { name: line.replace(/[\][ ]/g, ""), lines: [], errors: [] }
      out.sections.push(current)
      continue
    }
    if (!current) {
      out.errors.push("line " + (i + 1) + " is outside any [section] and is ignored")
      continue
    }
    var eq = line.indexOf("=")
    if (eq === -1) {
      current.errors.push("line " + (i + 1) + " has no key=value")
      continue
    }
    var key = line.substring(0, eq).replace(/ /g, "")
    var value = line.substring(eq + 1)
    if (value === "true") value = "1"
    else if (value === "false") value = "0"
    if (!key || value === "") continue
    current.lines.push({ key: key, value: stripOneQuotePair(value) })
  }
  return out
}

// {section, error}. 1.8 creates a box for each of two sections with one name
// and 2.0 merges them, so there is no right one to pick.
function assembleSection(parsed, name) {
  var found = null
  for (var i = 0; i < parsed.sections.length; i++) {
    if (parsed.sections[i].name !== name) continue
    if (found) return { error: "[" + name + "] is in the file twice" }
    found = parsed.sections[i]
  }
  return { section: found, error: "" }
}

// A section's lines with every include=X inlined in place. A section already
// on the include chain is a circular reference, as in resolve_includes.
// {lines, error}
function resolveSection(parsed, name) {
  var count = 0
  function expand(section, chain, depth) {
    if (depth > ASSEMBLE_MAX_DEPTH) return { error: "includes nested deeper than " + ASSEMBLE_MAX_DEPTH }
    var result = []
    for (var i = 0; i < section.lines.length; i++) {
      var l = section.lines[i]
      if (l.key !== "include") {
        count += 1
        if (count > ASSEMBLE_MAX_LINES) return { error: "more than " + ASSEMBLE_MAX_LINES + " lines" }
        result.push(l)
        continue
      }
      var target = String(l.value).replace(/"/g, "")
      if (chain.indexOf(target) !== -1) return { error: "circular include of [" + target + "]" }
      var inc = assembleSection(parsed, target)
      if (!inc.section) return { error: inc.error || "include [" + target + "] not found" }
      if (inc.section.errors.length > 0) return { error: "[" + target + "] " + inc.section.errors[0] }
      var sub = expand(inc.section, chain.concat([target]), depth + 1)
      if (sub.error) return sub
      result = result.concat(sub.lines)
    }
    return { lines: result }
  }
  var start = assembleSection(parsed, name)
  if (!start.section) return { error: start.error || "no section [" + name + "]" }
  return expand(start.section, [name], 0)
}

function joinHooks(parts) {
  var out = ""
  for (var i = 0; i < parts.length; i++) {
    var p = String(parts[i])
    if (!out) { out = p; continue }
    out += /(;|&&)\s?$/.test(out) ? " " + p : "; " + p
  }
  return out
}

// A section's resolved lines as a form, with what could not be taken over.
// {form, refused: [reason], notes: [text]}
// Each word of the values once.
function words(values) {
  return (values || []).join(" ").split(/\s+/).filter(function(w, i, all) { return w !== "" && all.indexOf(w) === i })
}

function sectionToForm(name, lines) {
  var form = emptyForm()
  form.name = name
  form.template = "file:" + name
  var refused = []
  var notes = []
  var seen = {}
  var cumulative = {}
  for (var i = 0; i < lines.length; i++) {
    var key = lines[i].key === "volumes" ? "volume" : lines[i].key
    var value = lines[i].value
    if (key === "exported_bins_path") {
      if (value !== "~/.local/bin") refused.push("exported_bins_path can only be ~/.local/bin")
      continue
    }
    if (key === "name") { notes.push("name= is ignored; the section name is the box name"); continue }
    if (ASSEMBLE_CUMULATIVE.indexOf(key) !== -1) {
      if (!cumulative[key]) cumulative[key] = []
      cumulative[key].push(value)
      continue
    }
    if (ASSEMBLE_BOOLS.indexOf(key) !== -1) {
      if (value !== "1" && value !== "0") { refused.push(key + " must be true or false, not \"" + value + "\""); continue }
      var on = value === "1"
      if (key === "root" && on) { refused.push("root=true boxes are not supported by the plugin"); continue }
      if (key === "replace" && on) { refused.push("replace=true deletes an existing box; not supported"); continue }
      if (key === "start_now") { if (on) notes.push("start_now is ignored; start the box with s"); continue }
      if (key === "root" || key === "replace") continue
      if (key === "entry") form.noEntry = !on
      else if (key === "unshare_all") form.unshareAll = on
      else if (key.indexOf("unshare_") === 0) form["unshare" + key.charAt(8).toUpperCase() + key.substring(9)] = on
      else form[key] = on
      continue
    }
    if (ASSEMBLE_SINGLE.indexOf(key) !== -1) {
      if (seen[key]) { refused.push(key + " is set more than once"); continue }
      seen[key] = true
      form[key] = value
      continue
    }
    refused.push("unknown key \"" + key + "\"")
  }
  if (cumulative.volume) form.volumes = cumulative.volume.join(" ")
  if (cumulative.additional_packages) form.additionalPackages = cumulative.additional_packages.join(" ")
  if (cumulative.additional_flags) form.additionalFlags = cumulative.additional_flags.join(" ")
  if (cumulative.init_hooks) form.initHooks = joinHooks(cumulative.init_hooks)
  if (cumulative.pre_init_hooks) form.preInitHooks = joinHooks(cumulative.pre_init_hooks)
  if (seen.clone) form.image = ""
  var apps = words(cumulative.exported_apps)
  var bins = words(cumulative.exported_bins)
  bins.forEach(function(path) { if (!isExportPath(path)) refused.push("exported_bins needs full paths in the box, not \"" + path + "\"") })
  if (apps.length + bins.length > 0) form.exports = { apps: apps, bins: bins }
  return { form: form, refused: refused, notes: notes }
}

// The "Yours" entries: one per section, usable only if it resolves, nothing
// is refused, and validateForm accepts it. A taken name and a clone's source
// are judged by the form, against the real list of boxes.
function fileTemplates(text) {
  var parsed = parseAssemble(text)
  var out = []
  for (var i = 0; i < parsed.sections.length; i++) {
    var s = parsed.sections[i]
    var reasons = s.errors.slice()
    var mapped = { form: emptyForm(), refused: [], notes: [] }
    if (!isBoxName(s.name)) reasons.push("[" + s.name + "] is not a valid box name")
    var resolved = resolveSection(parsed, s.name)
    if (resolved.error) reasons.unshift(resolved.error)
    else {
      mapped = sectionToForm(s.name, resolved.lines)
      reasons = reasons.concat(mapped.refused)
      var check = validateForm(mapped.form, [])
      if (isBoxName(mapped.form.clone)) delete check.errors.clone
      for (var k in check.errors) reasons.push(k + ": " + check.errors[k])
    }
    out.push({
      id: "file:" + s.name, label: s.name, image: mapped.form.image || (mapped.form.clone ? "clone of " + mapped.form.clone : ""),
      tested: false, source: "file", form: mapped.form, usable: reasons.length === 0,
      reasons: reasons, notes: mapped.notes
    })
  }
  return { templates: out, errors: parsed.errors }
}

var DEFAULT_TEMPLATES_FILE = "~/.config/distrobox/boxes.ini"

// The template file's absolute path. Anything that is not a plain path falls
// back to the default, so a setting can never name something odd to read.
function templatesPath(value, hostHome) {
  var v = trim(value)
  return expandHome(isPath(v) ? v : DEFAULT_TEMPLATES_FILE, hostHome)
}

// A usable file template applied to the form: its values, with a name the user
// already typed kept.
function applyFileTemplate(form, entry) {
  if (!entry || !entry.usable) return form
  var next = Object.assign({}, entry.form)
  var typed = trim(form && form.name)
  if (typed) next.name = typed
  return next
}

// ------------------------------------------ converting a box to distrobox 2.0

// `distrobox migrate` deletes the box before it makes the new one, and 2.0.0
// fails or drops settings for some boxes without a word. So only a box whose
// every mount is known to come back the same gets that far.

var CONVERT_FORMAT = '{"id":"{{.Id}}","name":{{json .Name}},"label":{{json (index .Config.Labels "distrobox.version")}},"autoRemove":{{json .HostConfig.AutoRemove}},"hostname":{{json .Config.Hostname}},"args":{{json .Args}},'
  + '"env":[{{range .Config.Env}}{{if or (and (ge (len .) 5) (eq (slice . 0 5) "HOME=")) (and (ge (len .) 9) (eq (slice . 0 9) "HOSTNAME="))}}{{json .}},{{end}}{{end}}""],"mounts":{{json .Mounts}}}'

function convertMessage(name) {
  return "Convert “" + name + "” to distrobox 2.0?\n\nIt is stopped, saved as an image, deleted, and made again from that image. "
    + "Extra engine flags, such as memory limits, the platform and the box's own system journal are not kept."
}

// Why M does nothing on this box, or "".
function convertPointless(box, version, formats) {
  if (box.old) return ""
  if (!canConvert(version)) return "Only distrobox 2 converts boxes; this is " + (version || "an unknown version")
  return formats && formats[box.fullId] !== undefined ? box.name + " already has the new format" : "The format of " + box.name + " is not known yet; try again"
}

function convertArgv(engine, name, hostHome) {
  if (!isBoxName(name)) return null
  return detached(dbx(engine).concat(["DBX_SCRIPTS_DIR=" + scriptsDir(hostHome), "distrobox", "migrate", "--yes", name]))
}

// Where 2.0 puts its scripts when its own folder is read-only. migrate leaves
// out every mount from its scripts folder, so we say which one that is.
function scriptsDir(hostHome) {
  return hostHome + "/.local/share/distrobox"
}

// job: {id, name, engine, hostHome}. phase: "ask" before the question, "go" after the yes.
function convertStart(job, phase) {
  if (!job || !isContainerId(job.id) || !isBoxName(job.name) || !isPlainPath(job.hostHome) || job.hostHome === "/") return null
  if (phase !== "ask" && !job.mounts) return null
  return { job: Object.assign({}, job, { kind: "convert", phase: phase, step: "local" }), argv: localArgv(job.engine) }
}

// {argv, job}: run that next. {done, job}: ask. {stream, job}: convert. {error}.
function convertStep(job, code, out, err) {
  if (job.step === "after") return { error: convertEnd(job, code, out) }
  var kept = job.name + " cannot be converted: "
  if (code !== 0) return { error: kept + (errorText(err) || "it could not be read") }
  if (job.step === "local") {
    if (!isLocal(job.engine, out)) return { error: kept + engineFor(job.engine) + " runs on another machine" }
    return { job: Object.assign({}, job, { step: "inspect" }),
      argv: detached([engineFor(job.engine), "inspect", "--type", "container", "--format", CONVERT_FORMAT, job.id]) }
  }
  if (job.step === "sources") return convertChecked(job)
  var box = null
  try { box = JSON.parse(out) } catch (e) {}
  var why = convertRefusal(box, job)
  if (why) return { error: kept + why }
  var mounts = box.mounts.map(function(m) { return JSON.stringify([m.Type, m.Name || "", m.Source, m.Destination, m.RW, m.Propagation || ""]) }).sort().join("\n")
  if (job.phase === "ask") job = Object.assign({}, job, { mounts: mounts })
  if (mounts !== job.mounts) return { error: kept + "it changed since you were asked" }
  // The engine makes no box whose directories are gone, and by then the old one is.
  var sources = box.mounts.filter(function(m) { return !isOwnMount(m, job.hostHome) }).map(function(m) { return m.Source })
  if (sources.length === 0) return convertChecked(job)
  return { job: Object.assign({}, job, { step: "sources" }), argv: detached(["stat", "-L", "-c", "%F", "--"].concat(sources)) }
}

function convertChecked(job) {
  if (job.phase === "ask") return { done: true, job: job }
  return { stream: convertArgv(job.engine, job.name, job.hostHome), job: Object.assign({}, job, { step: "stream", image: "", removing: false, converted: false }) }
}

// Why this box must not go through `distrobox migrate`, or "".
function convertRefusal(box, job) {
  var sound = box && box.id === job.id && typeof box.name === "string" && typeof box.label === "string" && typeof box.autoRemove === "boolean"
    && typeof box.hostname === "string" && Array.isArray(box.env) && Array.isArray(box.args) && Array.isArray(box.mounts)
    && box.mounts.every(function(m) { return m && ["Type", "Source", "Destination"].every(function(k) { return typeof m[k] === "string" }) })
  if (!sound) return "its settings could not be read"
  if (box.name.replace(/^\//, "") !== job.name) return "it was renamed or replaced"
  if (!isOldFormat(box.label)) return "it already has the new format"
  function env(key) {
    return box.env.filter(function(e) { return e.indexOf(key + "=") === 0 }).map(function(e) { return e.substring(key.length + 1) }).pop()
  }
  // migrate goes by the argument, the box itself by the variable.
  var end = box.args.indexOf("--")
  var homes = box.args.filter(function(a, at) { return box.args[at - 1] === "--home" && (end === -1 || at < end) })
  if (env("HOME") !== job.hostHome || homes.length !== 1 || homes[0] !== job.hostHome) return "it has a home of its own, and distrobox 2.0 deletes such a box without making it again"
  if (box.autoRemove) return "it is deleted as soon as it stops"
  if (env("HOSTNAME") !== box.hostname) return "its hostname " + box.hostname + " would be lost"
  for (var i = 0; i < box.mounts.length; i++) {
    var why = isOwnMount(box.mounts[i], job.hostHome) ? "" : mountRefusal(box.mounts[i], job.hostHome)
    if (why) return why
  }
  return ""
}

// A mount that every box has and distrobox makes again by itself, the same way.
function isOwnMount(m, hostHome) {
  var to = plainEnd(m.Destination)
  var from = plainEnd(m.Source)
  if (m.Type === "tmpfs") return ["/run", "/run/lock", "/var/lib/journal"].indexOf(to) !== -1
  // No name says that nobody chose it. The question says the journal goes.
  if (m.Type === "volume") return ["/dev/pts", "/var/log/journal", "/sys/fs/selinux"].indexOf(to) !== -1 && /^[0-9a-f]{64}$/.test(m.Name || "")
  if (m.Type !== "bind") return false
  if (from !== "/" && to === "/run/host" + from) return true
  var writable = from === "/" ? to === "/run/host"
    : from === "/dev/null" ? to === "/dev/ptmx"
    : from === to && (["/tmp", "/dev", "/sys", hostHome].indexOf(to) !== -1 || /^\/run\/user\/\d+$/.test(to))
  if (writable) return m.RW === true
  return m.RW === false && (["/usr/bin/entrypoint", "/usr/bin/distrobox-export", "/usr/bin/distrobox-host-exec"].indexOf(to) !== -1
    || from === to && ["/etc/hosts", "/etc/hostname", "/etc/resolv.conf"].indexOf(to) !== -1
    || from === "/dev/null" && ["/run/.nopasswd", "/run/.distrobox.rootless"].indexOf(to) !== -1)
}

function plainEnd(path) {
  return path.replace(/(.)\/+$/, "$1")
}

// Why a mount of the user's own would not come back the same, or "".
function mountRefusal(m, hostHome) {
  var to = plainEnd(m.Destination)
  var from = plainEnd(m.Source)
  if (m.Type === "volume") return "its volume at " + to + " would be deleted"
  // It is written as FROM:TO again.
  if (m.Type !== "bind" || !isPlainPath(from) || !isPlainPath(to) || (from + to).indexOf(":") !== -1) return "its mount at " + to + " is of an unknown kind"
  if (m.RW !== true) return "its read-only " + to + " would become writable"
  if (["", "rprivate"].indexOf(m.Propagation || "") === -1) return "its mount at " + to + " would lose its setting " + m.Propagation
  var dropped = ["/", "/dev", "/dev/null", "/sys", "/tmp"].indexOf(from) !== -1 || holds(scriptsDir(hostHome), from)
    || [hostHome, "/dev", "/run", "/sys", "/tmp", "/var/home", "/var/log/journal", "/etc/hosts", "/etc/hostname", "/etc/resolv.conf",
      "/usr/bin/entrypoint", "/usr/bin/distrobox-export", "/usr/bin/distrobox-host-exec"].some(function(p) { return holds(p, to) })
  return dropped ? "distrobox 2.0 would not keep its mount of " + from + " at " + to : ""
}

// What the output says so far. Kept outside the log, which drops old lines.
function convertLine(job, line) {
  var text = trim(line)
  var saved = /^Committing container '([^']+)' to image '([^'\s]+)'\.\.\.$/.exec(text)
  if (saved && saved[1] === job.name) return Object.assign({}, job, { image: saved[2] })
  if (text === "Removing old container '" + job.name + "'...") return Object.assign({}, job, { removing: true })
  if (text === "Container '" + job.name + "' migrated successfully.") return Object.assign({}, job, { converted: true })
  return job
}

// After anything but success: distrobox says "Removing" before it removes, and
// nothing between making the new box and the end. So look what is there.
function convertAfter(job) {
  return { job: Object.assign({}, job, { step: "after" }),
    argv: detached([engineFor(job.engine), "ps", "-a", "--no-trunc", "--format", "{{.ID}}\t{{.Names}}"]) }
}

function convertEnd(job, code, out) {
  // Before the removal starts the image may be missing or half written.
  var image = job.removing ? job.image : ""
  var rows = String(out || "").split("\n").filter(Boolean).map(function(l) { return l.split("\t") })
  if (code !== 0 || !rows.every(function(r) { return isContainerId(r[0]) && r.length === 2 }))
    return "It is not known whether " + job.name + " is still there" + (image ? "; its contents are in the image " + image : "")
  if (rows.some(function(r) { return r[0] === job.id })) return job.name + " was not converted; it is still there"
  if (rows.some(function(r) { return normalizeName(r[1]) === job.name }))
    return job.name + " was made again, but converting it did not finish" + (image ? "; its old contents are also in the image " + image : "")
  return job.name + " was removed but not made again" + (image ? ". Its contents are in the image " + image + ": press c and use it as the image" : "")
}

// ------------------------------- a box's apps and programs on the desktop

var APP_DIRS = ["/usr/share/applications", "/usr/local/share/applications", "/var/lib/flatpak/exports/share/applications"]

// distrobox puts these in a shell script and in sed commands.
function isExportPath(path) {
  return typeof path === "string" && /^(\/[A-Za-z0-9._+@-]+)+$/.test(path) && path.split("/").indexOf("..") === -1
}

function baseName(path) {
  return path.substring(path.lastIndexOf("/") + 1)
}

// `grep -H` output as {file: [line]}.
function linesByFile(text) {
  var out = {}
  String(text || "").split("\n").forEach(function(row) {
    var at = row.indexOf(":")
    var file = row.substring(0, at)
    if (at < 1 || !isExportPath(file)) return
    if (!out[file]) out[file] = []
    out[file].push(row.substring(at + 1))
  })
  return out
}

// The apps in a box, by name: [{file, name}]. The box wrote this text.
function parseApps(text) {
  var files = linesByFile(text)
  var out = []
  Object.keys(files).forEach(function(file) {
    var main = false
    var name = ""
    var hidden = false
    files[file].forEach(function(line) {
      if (line.charAt(0) === "[") main = trim(line) === "[Desktop Entry]"
      else if (main && line.indexOf("Name=") === 0 && !name) name = sanitize(line.substring(5), 64)
      else if (main && /^(NoDisplay|Hidden)=true\s*$/.test(line)) hidden = true
    })
    if (!name || hidden || !/\.desktop$/.test(file)) return
    out.push({ file: file, name: name })
  })
  return out.sort(function(a, b) { return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1 })
}

// What is on the desktop from this box: [{kind, file, source}]. For an app the
// source is only the launcher's file name.
function parseExports(text, name, hostHome) {
  var files = linesByFile(text)
  var out = []
  Object.keys(files).forEach(function(file) {
    var lines = files[file]
    var base = baseName(file)
    function first(key) { return lines.filter(function(l) { return l.indexOf(key) === 0 })[0] || "" }
    if (file === appTarget(hostHome, base)) {
      // The box's name has no character that is special here but the dot.
      var enters = new RegExp("^Exec=(\\S*/)?distrobox(-| )enter\\s+-n " + name.replace(/\./g, "\\.") + "\\s+--\\s")
      if (base.indexOf(name + "-") !== 0 || !/\.desktop$/.test(base)) return
      if (!enters.test(first("Exec=")) || !endsWith(trim(first("Name=")), "(on " + name + ")")) return
      out.push({ kind: "app", file: file, source: base.substring(name.length + 1) })
    } else if (file === binTarget(hostHome, base)) {
      if (lines.indexOf("# distrobox_binary") === -1 || first("# name: ") !== "# name: " + name) return
      var runs = lines.map(function(l) { return /^\s+exec\s.*?'([^']+)'/.exec(l) }).filter(Boolean).pop()
      out.push({ kind: "bin", file: file, source: runs ? sanitize(runs[1], 255) : base })
    }
  })
  return out
}

function endsWith(text, end) {
  return text.length >= end.length && text.substring(text.length - end.length) === end
}

function appTarget(hostHome, base) { return hostHome + "/.local/share/applications/" + base }
function binTarget(hostHome, base) { return hostHome + "/.local/bin/" + base }

// The rows of the export view: the apps, then what else is exported.
function exportRows(list) {
  if (!list) return []
  var left = list.exports.slice()
  // Two files of one name have one place on the desktop.
  var rows = list.apps.filter(function(app, i, all) {
    return all.findIndex(function(a) { return baseName(a.file) === baseName(app.file) }) === i
  }).map(function(app) {
    var done = left.filter(function(e) { return e.kind === "app" && e.source === baseName(app.file) })[0]
    if (done) left.splice(left.indexOf(done), 1)
    return { label: app.name, path: app.file, file: done ? done.file : "" }
  })
  return rows.concat(left.map(function(e) { return { label: e.source, path: e.source, file: e.file } }))
}

function exportHint(row, typing, busy) {
  if (busy) return "K cancel   esc back"
  if (typing) return "enter export it   esc to the list"
  return (row ? (row.file ? "enter take it back   " : "enter export it   ") : "") + "/ a program   esc back"
}

// Where distrobox puts an export of this item.
function exportTarget(job, item) {
  return item.kind === "app" ? appTarget(job.hostHome, job.name + "-" + baseName(item.path)) : binTarget(job.hostHome, baseName(item.path))
}

function exportedAs(exports, target) {
  return (exports || []).filter(function(e) { return e.file === target })[0] || null
}

// job: {name, engine, hostHome}, and by phase:
//   show      what is in the box and what is exported
//   add       items: [{kind, path}]
//   drop      file, an export of this box
//   template  wanted: {apps: [name], bins: [path]}
function exportStart(job, phase) {
  if (!job || !isBoxName(job.name) || !isExportPath(job.hostHome)) return null
  if (phase === "add" && !(job.items && job.items.length > 0 && job.items.every(function(i) { return isExportPath(i.path) }))) return null
  if (phase === "drop" && !isExportPath(job.file)) return null
  var next = Object.assign({ items: [], failed: [] }, job, { kind: "export", phase: phase })
  return phase === "show" || phase === "template" ? appsStep(next) : hostStep(next, "host")
}

function inBox(job, argv) {
  return detached(dbx(job.engine).concat(["distrobox", "enter", "--name", job.name, "-T", "--", "env", "LC_ALL=C.UTF-8", "DISTROBOX_HOST_HOME=" + job.hostHome], argv))
}

function appsStep(job) {
  return { job: Object.assign({}, job, { step: "apps" }),
    argv: inBox(job, ["find"].concat(APP_DIRS, ["-name", "*.desktop", "-exec", "grep", "-HE", "^(\\[|Name=|NoDisplay=|Hidden=)", "{}", "+"])) }
}

function hostStep(job, step) {
  return { job: Object.assign({}, job, { step: step }),
    argv: detached(["env", "LC_ALL=C.UTF-8", "find", "-H", job.hostHome + "/.local/share/applications", job.hostHome + "/.local/bin", "-maxdepth", "1", "-type", "f",
      "-exec", "grep", "-IHE", "^(Exec=|Name=|# distrobox_binary$|# name: |[[:space:]]+exec )", "{}", "+"]) }
}

// A folder that is not there makes find exit 1, and so does a grep that finds
// nothing, without a word. Neither is a problem. distrobox 2.0 adds a line of
// its own about that exit code, which says nothing more.
function findFailed(code, err) {
  if (code === 0) return ""
  var said = cleanLines(err).filter(function(l) { return /^(find|bfs|grep): |\bError\b/.test(l) || GO_TIMESTAMP.test(l) })
    .filter(function(l) { return !/error running the interactive command ?: ?exit status 1$/.test(l) })
  return code === 1 && said.every(function(l) { return /No such file or directory/.test(l) }) ? "" : errorText(said.join("\n")) || "exit " + code
}

function exportStep(job, code, out, err) {
  function with_(more) { return Object.assign({}, job, more) }
  if (job.step === "apps") {
    if (goneBox(err)) return { error: job.name + " no longer exists" }
    // Every launcher has a line that grep finds, so exit 1 has a reason.
    var bad = findFailed(code, err) || (code !== 0 && !/No such file or directory/.test(err) ? errorText(err) || "exit " + code : "")
    if (bad) return { error: "The apps in " + job.name + " could not be read: " + bad }
    return hostStep(with_({ apps: parseApps(out) }), "host")
  }
  if (job.step === "host" || job.step === "check") {
    var unread = findFailed(code, err)
    if (unread) return { error: "The exports could not be read: " + unread }
    job = with_({ exports: parseExports(out, job.name, job.hostHome) })
    if (job.phase === "show") return { done: true, job: job }
    if (job.phase === "drop") {
      if (!exportedAs(job.exports, job.file)) return { error: job.file + " is not an export of " + job.name + " any more; nothing was deleted" }
      return { job: Object.assign({}, job, { step: "rm" }), argv: detached(["rm", "--", job.file]) }
    }
    if (job.phase === "template" && job.step === "host") {
      var found = findWanted(job.wanted, job.apps, job.name)
      job = Object.assign({}, job, { items: found.items, failed: found.failed })
    }
    if (job.step === "check" && !exportedAs(job.exports, exportTarget(job, job.items[0])))
      job = Object.assign({}, job, { failed: job.failed.concat([job.said || notExported(job)]) })
    if (job.step === "check") job = Object.assign({}, job, { items: job.items.slice(1) })
    return nextExport(job)
  }
  if (job.step === "free") {
    var target = exportTarget(job, job.items[0])
    if (goneBox(err)) return { error: job.name + " no longer exists" }
    if (code !== 0 && !(code === 1 && /^(find|bfs): .*No such file or directory/m.test(err))) return { error: target + " could not be checked: " + (errorText(err) || "exit " + code) }
    if (code === 0) return nextExport(with_({ failed: job.failed.concat([target + " is already there and is not from " + job.name]), items: job.items.slice(1) }))
    return { job: with_({ step: "run" }), argv: exportArgv(job, job.items[0]) }
  }
  if (job.step === "run") {
    if (goneBox(err)) return { error: job.name + " no longer exists" }
    return hostStep(with_({ said: /Error\b/.test(err || "") ? errorText(err) : "" }), "check")
  }
  // rm
  if (code !== 0) return { error: job.file + " could not be deleted: " + (errorText(err) || "exit " + code) }
  return { done: true, job: with_({ exports: job.exports.filter(function(e) { return e.file !== job.file }) }) }
}

function notExported(job) {
  var item = job.items[0]
  return job.name + (item.kind === "app" ? " has no app " + item.path + " any more" : " has no program " + item.path + " that can be run")
}

// The first item that is not exported yet, or the end.
function nextExport(job) {
  var items = job.items
  var failed = job.failed
  while (items.length > 0) {
    var there = exportedAs(job.exports, exportTarget(job, items[0]))
    if (!there) break
    if (items[0].kind === "bin" && there.source !== items[0].path) failed = failed.concat([there.file + " is already the export of " + there.source])
    items = items.slice(1)
  }
  job = Object.assign({}, job, { items: items, failed: failed })
  if (items.length === 0) return { done: true, job: job, error: failed.length > 0 ? "Not exported: " + failed.join("; ") : "" }
  // Asked in the box, which can have something else mounted there. Not
  // followed: a broken link is somebody's file as well.
  return { job: Object.assign({}, job, { step: "free" }), argv: inBox(job, ["find", exportTarget(job, items[0]), "-maxdepth", "0"]) }
}

// By find, so that it runs on this file or not at all: the exporter takes a
// path that is gone as a pattern, and exports every match.
function exportArgv(job, item) {
  return inBox(job, ["find", "-L", item.path, "-maxdepth", "0", "-type", "f"].concat(
    item.kind === "app" ? ["-exec", "distrobox-export", "--app", "{}", ";"]
      : ["-executable", "-exec", "distrobox-export", "--export-path", job.hostHome + "/.local/bin", "--bin", "{}", ";"]))
}

// A template's names as items. Exactly, by file name or by Name.
function findWanted(wanted, apps, name) {
  var items = []
  var failed = []
  wanted.apps.forEach(function(app) {
    var low = app.toLowerCase()
    var hits = apps.filter(function(a) {
      return a.file === app || baseName(a.file).toLowerCase() === low || baseName(a.file).toLowerCase() === low + ".desktop" || a.name.toLowerCase() === low
    })
    if (hits.length === 1) items.push({ kind: "app", path: hits[0].file })
    else failed.push(name + (hits.length === 0 ? " has no app " : " has more than one app ") + app)
  })
  wanted.bins.forEach(function(path) { items.push({ kind: "bin", path: path }) })
  return { items: items, failed: failed }
}

// ---------------------------------------- jobs that take one step at a time

function jobStep(job, code, out, err) {
  if (job.kind === "export") return exportStep(job, code, out, err)
  return job.kind === "convert" ? convertStep(job, code, out, err) : homeStep(job, code, out, err)
}

// What K says, by how far the job was.
function jobCancelled(job) {
  if (job.kind === "export") {
    if (job.step === "run" || job.step === "check") return "Cancelled while exporting " + job.items[0].path + "; it may be on the desktop already"
    return job.step === "rm" ? "Cancelled while deleting " + job.file : "Looking at the exports of " + job.name + " cancelled"
  }
  if (job.kind !== "convert") return homeCancelled(job)
  return job.step === "after" ? convertEnd(job, 1, "") : "Checking " + job.name + " cancelled; nothing was changed"
}
