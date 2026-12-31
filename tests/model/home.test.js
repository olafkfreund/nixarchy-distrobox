const { test, eq, ok, Model } = require("../harness.js")

// A pretend machine: containers, links, second names for one directory (binds)
// and mount points. It answers each command the way the real ones do.
const id = c => c.repeat(64)
const HOME = "/home/me"
const DEV = HOME + "/.local/share/distrobox/dev"
const box = (c, home, mounts, name) => ({ id: id(c), name: name || (c === "a" ? "dev" : "box-" + c), home: ["HOME=/root", "HOME=" + home, ""],
  mounts: (mounts || [["/", "/run/host"], [HOME, HOME], [home, home]]).map(m => ({ Type: m[2] || "bind", Source: m[0], Destination: m[1] })) })
// mounts: [mount point, disk, place on that disk]
const machine = over => Object.assign({ boxes: [box("a", DEV), box("b", HOME)], links: {}, mounts: [["/", "8:1", "/"], ["/run", "0:5", "/"]], local: "false\n", mode: "41ed", ident: "1:1", fail: {}, ran: [] }, over)

function answer(m, argv) {
  const a = argv.slice(argv.indexOf("setsid") + 1)
  m.ran.push(a.join(" "))
  const cut = a.slice(a.indexOf("--") + 1)
  const key = a[0] === "podman" ? a[1] : a[0] === "env" ? "distrobox" : a[0]
  if (m.before) m.before(key, m)
  if (m.fail[key]) return m.fail[key]
  const real = p => { p = p.replace(/(.)\/+$/, "$1"); for (const l in m.links) if (p === l || p.startsWith(l + "/")) p = m.links[l] + p.slice(l.length); return p }
  const out = {
    info: () => m.local,
    ps: () => m.boxes.map(b => b.id + "\n").join(""),
    inspect: () => a.slice(6).map(i => JSON.stringify(m.boxes.find(b => b.id === i)) + "\n").join(""),
    realpath: () => cut.map(p => real(p) + "\0").join(""),
    stat: () => m.ident + " " + m.mode + "\n",
    cat: () => m.mounts.map((p, i) => `${i} 1 ${p[1]} ${p[2]} ${p[0].replace(/ /g, "\\040")} rw - ext4 x rw\n`).join(""),
    distrobox: () => { m.boxes = m.boxes.filter(b => b.id !== id("a")); return "" },
    rm: () => ""
  }[key]()
  return [0, out, ""]
}

function play(m, job, phase) {
  let s = Model.homeStart(job, phase)
  while (s && s.argv) s = Model.homeStep(s.job, ...answer(m, s.argv))
  return s
}
const JOB = { id: id("a"), name: "dev", engine: "podman", hostHome: HOME }
const asked = m => play(m, JOB, "ask")
const erased = m => m.ran.some(c => c.startsWith("rm "))
const removed = m => m.ran.some(c => /distrobox rm/.test(c))

test("home: asks, then deletes the box, then its directory, in that order", () => {
  const m = machine()
  const first = asked(m)
  eq([first.done, first.job.path, removed(m), erased(m)], [true, DEV, false, false])
  ok(Model.removeHomeMessage(first.job).includes(DEV))
  m.ran = []
  eq(play(m, first.job, "delete"), { done: true })
  eq(m.ran.map(c => c.split(" ")[0] === "podman" ? c.split(" ")[1] : c.split(" ")[0]),
    ["info", "ps", "inspect", "realpath", "cat", "stat", "env", "info", "ps", "inspect", "realpath", "cat", "stat", "rm"])
  eq(m.ran[m.ran.length - 1], "rm -rf --one-file-system --preserve-root=all -- " + DEV)
  eq(m.ran[1], "podman ps -a --no-trunc --format {{.ID}}")
})

test("home: the last box of all", () => {
  const m = machine({ boxes: [box("a", DEV)] })
  eq(play(m, asked(m).job, "delete"), { done: true })
  ok(erased(m))
})

const other = (home, mounts) => ({ boxes: [box("a", DEV), box("b", home, mounts)] })
const own = home => ({ boxes: [box("a", home)] })
for (const [what, over, why] of [
  ["your home", own(HOME), /your own home/],
  ["your home, with a slash", own(HOME + "/"), /your own home/],
  ["above your home", own("/home"), /your own home/],
  ["the root", own("/"), /your own home/],
  ["a link to your home", { boxes: [box("a", "/data/x")], links: { "/data/x": HOME } }, /your own home/],
  ["a bind mount of your home", { boxes: [box("a", "/data/x")], mounts: [["/", "8:1", "/"], ["/data/x", "8:1", "/home/me"]] }, /your own home/],
  ["a bind mount of what is above it", { boxes: [box("a", "/data/x")], mounts: [["/", "8:1", "/"], ["/data/x", "8:1", "/home"]] }, /your own home/],
  [".ssh", own(HOME + "/.ssh"), /holds .*\.ssh/],
  [".local", own(HOME + "/.local"), /holds .*\.config|holds .*\.local/],
  ["a linked .config", { boxes: [box("a", HOME + "/dotfiles")], links: { [HOME + "/.config"]: HOME + "/dotfiles/config" } }, /holds .*dotfiles\/config/],
  ["shared with another box", other(DEV), /another container uses/],
  ["shared through a link", Object.assign(other("/data/y"), { links: { "/data/y": DEV } }), /another container uses/],
  ["shared through a bind mount", Object.assign(other("/data/y"), { mounts: [["/", "8:1", "/"], ["/data/y", "8:1", DEV]] }), /another container uses/],
  ["a volume of a plain container", other("/root", [[DEV + "/data", "/data"]]), /another container uses/],
  ["inside another box's home", other(HOME + "/.local/share/distrobox"), /in the home of another box/],
  ["something mounted below", { mounts: [["/", "8:1", "/"], [DEV + "/my disk", "8:2", "/"]] }, /mounted in/],
  ["a mount point itself", { mounts: [["/", "8:1", "/"], [DEV, "8:2", "/"]] }, /mounted in/],
  ["a bind mount of a part of it, used by another box", Object.assign(other("/alias"), { mounts: [["/", "8:1", "/"], ["/alias", "8:1", DEV + "/shared"]] }), /another container uses/],
  ["inside another box's home, by a second name", Object.assign(other("/alias"), { mounts: [["/", "8:1", "/"], ["/alias", "8:1", HOME + "/.local/share/distrobox"]] }), /in the home of another box/],
  ["your home on a disk of its own, by a second name", { boxes: [box("a", "/data/x")], mounts: [["/", "8:1", "/"], ["/home", "8:2", "/@home"], ["/data", "8:2", "/@home/me"]], links: { "/data/x": "/data" } }, /your own home/],
  ["no such directory", { fail: { stat: [1, "", "stat: cannot statx"] } }, /there is no directory/],
  ["a file", { mode: "81a4" }, /is not a directory/],
  ["podman on another machine", { local: "true\n" }, /another machine/],
  ["renamed, and the name given to another box", { boxes: [box("a", DEV, null, "old"), box("b", HOME, null, "dev")] }, /renamed or replaced/],
  ["a link to a name that ends in a newline", { links: { [DEV]: DEV + "\n" } }, /real path could not be read/],
  ["a home that is not mounted", { boxes: [box("a", DEV, [["/", "/run/host"]])] }, /no directory of yours/],
  ["a home in a volume", { boxes: [box("a", DEV, [["/var/lib/x", DEV, "volume"]])] }, /no directory of yours/],
  ["a control character", own("/data/a\nb"), /not allowed/],
  ["a relative path", { boxes: [box("a", DEV, [["data/x", DEV]])] }, /not allowed/]
]) {
  test("home refused: " + what, () => {
    const m = machine(over)
    const end = asked(m)
    ok(end.error && why.test(end.error), JSON.stringify(end))
    ok(!removed(m) && !erased(m))
  })
}

test("home: the directory is where the mount comes from, not what HOME says", () => {
  eq(asked(machine({ boxes: [box("a", "/home/box", [["/data/real", "/home/box"]])] })).job.path, "/data/real")
})

test("home: a neighbour with a longer name is another directory", () => {
  eq(asked(machine(other(DEV + "2"))).done, true)
})

for (const [what, key, result] of [
  ["the list fails", "ps", [125, "", "Error: cannot connect"]], ["the list is not IDs", "ps", [0, id("a") + "\nWARN\n", ""]],
  ["the list is empty", "ps", [0, "", ""]], ["inspect fails", "inspect", [1, "", "Error: x"]],
  ["inspect leaves one out", "inspect", [0, JSON.stringify(box("a", DEV)) + "\n", ""]], ["inspect is not JSON", "inspect", [0, "hm\nhm\n", ""]],
  ["realpath fails", "realpath", [1, "", ""]], ["realpath is short", "realpath", [0, DEV + "\n", ""]],
  ["stat says nothing", "stat", [0, "", ""]], ["the mounts are empty", "cat", [0, "", ""]],
  ["a container's mounts are missing", "inspect", [0, [{ id: id("a"), name: "dev", home: ["HOME=" + DEV], mounts: [] }, { id: id("b"), name: "b", home: [] }].map(b => JSON.stringify(b) + "\n").join(""), ""]],
  ["a container is null", "inspect", [0, "null\n", ""]], ["the mounts are cut off", "cat", [0, "1 1 8:1 / / rw\n2 1 8:1", ""]],
  ["podman does not say where it runs", "info", [0, "", ""]]
]) {
  test("home: nothing is deleted when " + what, () => {
    const m = machine({ fail: { [key]: result } })
    ok(asked(m).error)
    const good = asked(machine()).job
    m.ran = []
    ok(play(m, good, "delete").error)
    ok(!removed(m) && !erased(m))
    // The same after the box went: the home stays, and the message says so.
    const late = machine({ before: (k, w) => { if (removed(w) && k !== "distrobox") w.fail = { [key]: result } } })
    const end = play(late, good, "delete")
    ok(/was kept/.test(end.error), JSON.stringify(end))
    ok(removed(late) && !erased(late))
  })
}

test("home: kept when the box is not gone, refused or replaced", () => {
  const job = asked(machine()).job
  const stays = machine({ fail: { distrobox: [0, "", ""] } })
  ok(/still there; its home was kept/.test(play(stays, job, "delete").error) && !erased(stays))
  const refused = machine({ fail: { distrobox: [0, "error deleting dev: failed to remove container: busy\n", ""] } })
  ok(play(refused, job, "delete").error && !erased(refused))
  const replaced = machine({ boxes: [box("c", DEV)] })
  ok(/no longer there/.test(play(replaced, job, "delete").error) && !removed(replaced))
})

test("home: kept when it changed since the question, or someone else uses it now", () => {
  const job = asked(machine()).job
  const swap = when => machine({ before: (k, w) => { if (when(w)) w.ident = "9:9" } })
  for (const m of [swap(() => true), swap(removed)]) {
    ok(/not the directory you were asked about/.test(play(m, job, "delete").error))
    ok(!erased(m))
  }
  const moved = machine({ links: { [DEV]: "/data/else" } })
  ok(/not the directory/.test(play(moved, job, "delete").error) && !removed(moved))
  const joined = machine({ before: (k, w) => { if (removed(w) && w.boxes.length === 1) w.boxes.push(box("d", DEV)) } })
  ok(/another container uses/.test(play(joined, job, "delete").error) && !erased(joined))
})

test("home: a failed rm names what is left, and a cancel says what was kept", () => {
  const job = asked(machine()).job
  const m = machine({ fail: { rm: [1, "", "rm: cannot remove '" + DEV + "/x': Permission denied"] } })
  const end = play(m, job, "delete").error
  ok(end.startsWith("dev is deleted, but not all of its home " + DEV + ": "), end)
  ok(/kept/.test(Model.homeCancelled(Object.assign({}, job, { phase: "gone", step: "stat" }))))
  ok(/part of it may be gone/.test(Model.homeCancelled(Object.assign({}, job, { phase: "gone", step: "erase" }))))
})

test("home: nothing starts without an ID, a name, your home, or the first survey", () => {
  for (const bad of [{ id: "" }, { name: "-x" }, { hostHome: "" }, { hostHome: "/" }, { hostHome: "me" }]) eq(Model.homeStart(Object.assign({}, JOB, bad), "ask"), null)
  eq(Model.homeStart(JOB, "delete"), null)
  eq([Model.hasOwnHome({ home: DEV }, HOME + "/"), Model.hasOwnHome({ home: HOME }, HOME + "/"), Model.hasOwnHome({ home: "" }, HOME), Model.hasOwnHome({ home: DEV }, "")], [true, false, false, false])
})

test("home: docker must be this machine's own", () => {
  const start = Model.homeStart(Object.assign({}, JOB, { engine: "docker" }), "ask")
  eq(start.argv, ["setsid", "docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}"])
  ok(Model.homeStep(start.job, 0, "unix:///var/run/docker.sock\n", "").argv)
  for (const host of ["ssh://me@there", "tcp://127.0.0.1:2375", "", "unix:///a\nssh://b"]) ok(/another machine/.test(Model.homeStep(start.job, 0, host, "").error), host)
})
