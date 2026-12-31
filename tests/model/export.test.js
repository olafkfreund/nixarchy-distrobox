const { test, eq, ok, Model } = require("../harness.js")
const fs = require("fs")
const path = require("path")

const fixture = name => fs.readFileSync(path.join(__dirname, "../fixtures", name), "utf8")
const HOME = "/home/me"
const APPS = HOME + "/.local/share/applications/"
const BIN = HOME + "/.local/bin/"
const VIEWER = "/usr/share/applications/org.demo.Viewer.desktop"
const JOB = { name: "t1", engine: "podman", hostHome: HOME }

// What the real greps print of a file.
const inApps = (file, text) => text.split("\n").filter(l => /^(\[|Name=|NoDisplay=|Hidden=)/.test(l)).map(l => file + ":" + l + "\n").join("")
const onHost = (file, text) => text.split("\n").filter(l => /^(Exec=|Name=|# distrobox_binary$|# name: |\s+exec )/.test(l)).map(l => file + ":" + l + "\n").join("")
const app = v => fixture("distrobox-" + v + "/export-app.desktop")
const bin = v => fixture("distrobox-" + v + "/export-bin")
const parsed = (file, text, name) => Model.parseExports(onHost(file, text), name || "t1", HOME)

// The user's folders and the box, played by objects of {path: text}.
// distrobox 2.0.0 adds this to whatever exits 1 in the box.
const EXIT1 = "2026/12/31 14:08:39 failed to execute enter command: failed to enter the container: error running the interactive command :exit status 1\n"

function machine(over) {
  const m = Object.assign({ host: {}, links: [], apps: fixture("apps.txt"), bins: ["/usr/bin/env"], version: "2.0.0", fail: {}, ran: [] }, over)
  m.answer = argv => {
    const a = argv.slice(1)
    const inside = a.includes("enter") ? a.slice(a.indexOf("--") + 4) : null
    const what = inside ? (inside.includes("distrobox-export") ? "run" : inside.includes("grep") ? "apps" : "free") : a[0] === "env" ? "host" : a[0]
    m.ran.push(what + (what === "rm" ? " " + a[2] : what === "run" ? " " + inside[2] : ""))
    if (m.before) m.before(what, m)
    if (m.fail[what]) return m.fail[what]
    if (what === "apps") return [1, m.apps, "Starting container...\nfind: '/usr/local/share/applications': No such file or directory\n" + EXIT1]
    if (what === "host") return [0, Object.keys(m.host).map(f => onHost(f, m.host[f])).join(""), ""]
    if (what === "free") {
      const f = inside[1]
      return m.host[f] !== undefined || m.links.includes(f) || (m.inBox || []).includes(f) ? [0, f + "\n", ""] : [1, "", "find: '" + f + "': No such file or directory\n" + EXIT1]
    }
    if (what === "rm") { delete m.host[a[2]]; return [0, "", ""] }
    const src = inside[2]
    if (inside.includes("--app") && m.apps.includes(src + ":")) m.host[APPS + "t1-" + path.basename(src)] = app(m.version)
    if (inside.includes("--bin") && m.bins.includes(src)) m.host[BIN + path.basename(src)] = bin(m.version).replace(/\/usr\/bin\/env/g, src)
    return [0, "", ""]
  }
  return m
}
function play(m, phase, more) {
  let step = Model.exportStart(Object.assign({}, JOB, more), phase)
  while (step && step.argv) step = Model.jobStep(step.job, ...m.answer(step.argv))
  return step
}

test("export: the apps of a box, by the name of the app itself", () => {
  eq(Model.parseApps(fixture("apps.txt")), [{ file: VIEWER, name: "Viewer" }])
  const two = f => inApps(f, "[Desktop Entry]\nName=B\n") + inApps("/usr/share/applications/a.desktop", "[Desktop Entry]\nName=a\x1b[31m\nHidden=false")
  eq(Model.parseApps(two("/usr/share/applications/b.desktop")).length, 2)
  const both = Model.parseApps(two("/usr/local/share/applications/a.desktop"))
  eq(Model.exportRows({ apps: both, exports: [] }).length, 1, "one place on the desktop")
  ok(/more than one app a.desktop/.test(Model.findWanted({ apps: ["a.desktop"], bins: [] }, both, "t1").failed[0]))
  for (const app of both) eq(Model.findWanted({ apps: [app.file], bins: [] }, both, "t1").items[0].path, app.file)
  for (const bad of ["/usr/share/applications/a b.desktop", "/usr/share/applications/a'.desktop", "/usr/share/../x.desktop", "x.desktop", "/usr/share/applications/a|b.desktop"])
    eq(Model.parseApps(inApps(bad, "[Desktop Entry]\nName=x")), [], bad)
  eq(Model.parseApps(inApps(VIEWER, "[Desktop Entry]\nHidden=true\nName=x")), [])
  eq(Model.parseApps(inApps(VIEWER, "[Desktop Action a]\nName=x")), [])
})

for (const v of ["1.8.2.6", "2.0.0"]) {
  test("export: what " + v + " really wrote belongs to t1, and to no other box", () => {
    const file = APPS + "t1-org.demo.Viewer.desktop"
    eq(parsed(file, app(v)), [{ kind: "app", file, source: "org.demo.Viewer.desktop" }])
    eq(parsed(BIN + "env", bin(v)), [{ kind: "bin", file: BIN + "env", source: "/usr/bin/env" }])
    for (const other of ["t", "t10", "1", "t.", "org"]) { eq(parsed(file, app(v), other), []); eq(parsed(BIN + "env", bin(v), other), []) }
    // By any path to distrobox, as on NixOS.
    eq(parsed(file, app(v).replace(/Exec=distrobox/g, "Exec=/nix/store/x-1/bin/distrobox")).length, 1)
    eq(parsed(BIN + "env", bin(v).replace('"distrobox', '"/usr/local/bin/distrobox')).length, 1)
  })
  test("export: out and back, " + v, () => {
    const m = machine({ version: v, host: { [BIN + "less"]: "mine" } })
    const shown = play(m, "show")
    eq([shown.done, shown.job.apps.length, shown.job.exports], [true, 1, []])
    const added = play(m, "add", { items: [{ kind: "app", path: VIEWER }, { kind: "bin", path: "/usr/bin/env" }] })
    eq([added.error, added.job.exports.length], ["", 2])
    eq(m.ran.slice(2), ["host", "free", "run " + VIEWER, "host", "free", "run /usr/bin/env", "host"])
    for (const e of added.job.exports) eq([play(m, "drop", { file: e.file }).error, m.host[e.file]], [undefined, undefined])
    eq(m.host, { [BIN + "less"]: "mine" })
  })
}

test("export: the rows, and what enter does on them", () => {
  const list = { name: "t1", apps: [{ file: VIEWER, name: "Viewer" }, { file: "/usr/share/applications/z.desktop", name: "Z" }],
    exports: [{ kind: "bin", file: BIN + "env", source: "/usr/bin/env" }, { kind: "app", file: APPS + "t1-z.desktop", source: "z.desktop" }, { kind: "app", file: APPS + "t1-old.desktop", source: "old.desktop" }] }
  eq(Model.exportRows(list).map(r => [r.label, r.file]), [["Viewer", ""], ["Z", APPS + "t1-z.desktop"], ["/usr/bin/env", BIN + "env"], ["old.desktop", APPS + "t1-old.desktop"]])
  eq(Model.exportRows(null), [])
  ok(/^enter export/.test(Model.exportHint({ file: "" }, false, false)) && /^enter take/.test(Model.exportHint({ file: "x" }, false, false)))
})

test("export: a launcher or a wrapper that is not this box's export is left out", () => {
  const file = APPS + "t1-x.desktop"
  for (const text of ["Name=X (on t1)\nExec=x", "Name=X\nExec=distrobox enter -n t1 -- x", "Name=X (on t1)\nExec=distrobox enter -n t2 -- x",
    "Name=X (on t1)\nExec=mydistrobox enter -n t1 -- x", "Name=X (on t1)\nExec=x\nExec=distrobox enter -n t1 -- x"]) eq(parsed(file, text), [], text)
  eq(parsed(APPS + "x.desktop", app("2.0.0")), [])
  eq(parsed(BIN + "x", "#!/bin/sh\n# name: t1\n"), [])
  eq(parsed(BIN + "x", "# distrobox_binary\n# name: t2\n# name: t1\n"), [])
  eq(parsed("/home/me/.local/bin/sub/x", bin("2.0.0")), [])
})

const add = p => ({ items: [{ kind: /desktop$/.test(p) ? "app" : "bin", path: p }] })
for (const [what, over, p] of [
  ["a file of the user's", { host: { [BIN + "env"]: "mine" } }, "/usr/bin/env"],
  ["another box's export", { host: { [BIN + "env"]: bin("2.0.0").replace(/t1/g, "t10") } }, "/usr/bin/env"],
  ["what the box has mounted over the folder", { inBox: [BIN + "env"] }, "/usr/bin/env"],
  ["a broken link", { links: [BIN + "env"] }, "/usr/bin/env"],
  ["a launcher of the user's", { host: { [APPS + "t1-org.demo.Viewer.desktop"]: "mine" } }, VIEWER]
]) test("export: does not write over " + what, () => {
  const m = machine(over)
  const before = JSON.stringify(m.host)
  ok(/^Not exported: \S+ is already there and is not from t1$/.test(play(m, "add", add(p)).error))
  eq([JSON.stringify(m.host), m.ran.some(r => /^run/.test(r))], [before, false])
})

test("export: something that is gone or cannot run is not reported as exported", () => {
  eq(play(machine(), "add", add("/usr/bin/nothere")).error, "Not exported: t1 has no program /usr/bin/nothere that can be run")
  eq(play(machine({ apps: "" }), "add", add(VIEWER)).error, "Not exported: t1 has no app " + VIEWER + " any more")
  eq(play(machine({ fail: { run: [1, "", "Error: destination file is there"] } }), "add", add("/usr/bin/env")).error, "Not exported: destination file is there")
})

test("export: another program of the same name is not reported as exported", () => {
  const m = machine({ host: { [BIN + "env"]: bin("2.0.0") }, bins: ["/opt/env"] })
  eq(play(m, "add", add("/opt/env")).error, "Not exported: " + BIN + "env is already the export of /usr/bin/env")
  ok(!m.ran.some(r => /^run/.test(r)))
  eq(play(m, "add", add("/usr/bin/env")).error, "")
})

test("export: a linked folder is looked into", () => {
  ok(Model.exportStart(Object.assign({}, JOB, add("/usr/bin/env")), "add").argv.join(" ").includes(" find -H " + HOME))
})

test("export: a box that cannot be asked stops before anything is written", () => {
  const m = machine({ fail: { free: [1, "", "Container Setup Failure!"] } })
  ok(/could not be checked/.test(play(m, "add", add("/usr/bin/env")).error))
  ok(!m.ran.some(r => /^run/.test(r)))
})

test("export: takes back only what is still an export", () => {
  const file = BIN + "env"
  const m = machine({ host: { [file]: "mine now" } })
  ok(/not an export of t1 any more; nothing was deleted/.test(play(m, "drop", { file }).error))
  eq([m.host[file], m.ran], ["mine now", ["host"]])
  ok(/could not be deleted: .*Permission/.test(play(machine({ host: { [file]: bin("2.0.0") }, fail: { rm: [1, "", "rm: Permission denied"] } }), "drop", { file }).error))
})

test("export: an answer that cannot be read changes nothing", () => {
  for (const [step, phase] of [["host", "add"], ["host", "drop"], ["host", "show"], ["apps", "show"]]) {
    const m = machine({ fail: { [step]: [2, "", "find: '/home/me/.local/bin': Permission denied"] } })
    ok(/could not be read: .*Permission/.test(play(m, phase, Object.assign({ file: BIN + "env" }, add("/usr/bin/env"))).error))
    ok(!m.ran.some(r => /^(run|rm)/.test(r)))
  }
  const gone = [0, "", "Create it now, out of image registry.fedoraproject.org/fedora-toolbox:latest? [Y/n]"]
  eq(play(machine({ fail: { apps: gone } }), "show").error, "t1 no longer exists")
  // Files, but nothing in them that grep looks for: exit 1 and not a word.
  eq(play(machine({ apps: "", fail: { host: [1, "", ""] } }), "show").job.exports, [])
  for (const err of ["Container Setup Failure!", "", "Error: no such container", "2026/12/31 10:42:19 failed to enter", "grep: /x: Permission denied"])
    ok(/could not be read/.test(play(machine({ fail: { apps: [1, "", "Starting container...\n" + err] } }), "show").error), err)
  ok(/could not be read/.test(play(machine({ fail: { apps: [127, "", ""] } }), "show").error))
  // No folder with apps, and none for exports.
  // The box's exit code alone is no reason: something is wrong.
  ok(/could not be read/.test(play(machine({ fail: { apps: [1, "", EXIT1] } }), "show").error))
  eq(play(machine({ fail: { apps: [1, "", "find: '/usr/share/applications': No such file or directory"], host: [1, "", "find: '/home/me/.local/bin': No such file or directory"] } }), "show").job.apps, [])
})

test("export: the exact commands", () => {
  const box = ["setsid", "env", "-u", "NOTIFY_SOCKET", "DBX_CONTAINER_MANAGER=podman", "DBX_NON_INTERACTIVE=0", "distrobox", "enter", "--name", "t1", "-T", "--",
    "env", "LC_ALL=C.UTF-8", "DISTROBOX_HOST_HOME=" + HOME, "find", "-L"]
  eq(Model.exportArgv(JOB, { kind: "app", path: VIEWER }), box.concat([VIEWER, "-maxdepth", "0", "-type", "f", "-exec", "distrobox-export", "--app", "{}", ";"]))
  eq(Model.exportArgv(JOB, { kind: "bin", path: "/usr/bin/env" }), box.concat(["/usr/bin/env", "-maxdepth", "0", "-type", "f", "-executable", "-exec",
    "distrobox-export", "--export-path", HOME + "/.local/bin", "--bin", "{}", ";"]))
  for (const bad of ["env", "/usr/bin/a'b", "/usr/bin/a b", "/usr/../x", "/", "/usr/bin/", "/a\n/b", "-x", "", "/usr/bin/$x", "/usr/bin/a;b", null])
    eq(Model.exportStart(Object.assign({}, JOB, { items: [{ kind: "bin", path: bad }] }), "add"), null, String(bad))
  eq(Model.exportStart(Object.assign({}, JOB, { hostHome: "/home/a b" }), "show"), null)
  eq(Model.exportStart(Object.assign({}, JOB, { name: "-x" }), "show"), null)
})

test("export: a template's names are matched exactly, and the rest is still made", () => {
  const m = machine()
  const step = play(m, "template", { wanted: { apps: ["viewer", "view", "nope"], bins: ["/usr/bin/env"] } })
  eq(step.error, "Not exported: t1 has no app view; t1 has no app nope")
  eq(step.job.exports.length, 2)
  for (const name of ["org.demo.Viewer", "org.demo.viewer.desktop", VIEWER, "VIEWER"]) eq(Model.findWanted({ apps: [name], bins: [] }, Model.parseApps(m.apps), "t1").items.length, 1, name)
  const twice = [{ file: "/a/x.desktop", name: "X" }, { file: "/a/y.desktop", name: "x" }]
  ok(/more than one app x/.test(Model.findWanted({ apps: ["x"], bins: [] }, twice, "t1").failed[0]))
})
