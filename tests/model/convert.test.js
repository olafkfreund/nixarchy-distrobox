const { test, eq, ok, Model } = require("../harness.js")
const fs = require("fs")
const path = require("path")

const fixture = name => fs.readFileSync(path.join(__dirname, "../fixtures", name), "utf8")
const HOME = "/home/me"
// A real 1.8.2.6 box. Three of its mounts are the user's, and 2.0.0 changed or
// dropped each of them when it was converted for real.
const REAL = JSON.parse(fixture("distrobox-1.8.2.6/inspect.json"))
const MINE = ["/data", "/work", "/run/host-backups"]
const ID = REAL.id
const JOB = { id: ID, name: REAL.name, engine: "podman", hostHome: HOME }

const inspected = over => Object.assign({
  id: ID, name: REAL.name, label: "", autoRemove: false, hostname: "host", args: ["--verbose", "--home", HOME, "--init", "0", "--", "echo --home /x"],
  env: ["HOSTNAME=host", "HOME=" + HOME, ""], mounts: REAL.mounts.filter(m => !MINE.includes(m.Destination))
}, over)
const real = to => REAL.mounts.find(m => m.Destination === to)
const plus = m => inspected({ mounts: inspected().mounts.concat([m]) })
const bind = (from, to, rw) => plus({ Type: "bind", Source: from, Destination: to, RW: rw !== false })

function check(box, phase, extra) {
  const start = Model.convertStart(Object.assign({}, JOB, extra), phase || "ask")
  const inspect = Model.convertStep(start.job, 0, "false\n", "")
  const next = Model.convertStep(inspect.job, 0, typeof box === "string" ? box : JSON.stringify(box) + "\n", "")
  return next.argv ? Model.convertStep(next.job, 0, "directory\n", "") : next
}

test("convert: a missing label or one below 2 is the older format", () => {
  for (const old of ["", "1", "0", "x", "2.0", "-2"]) ok(Model.isOldFormat(old), old)
  for (const now of ["2", "3", "10"]) ok(!Model.isOldFormat(now), now)
  const raw = [{ ID, Names: "t", Image: "debian:12", State: "running", Status: "Up" }]
  eq(Model.normalizeBoxes(raw, {}, HOME, { [ID]: "" })[0].old, true)
  eq(Model.normalizeBoxes(raw, {}, HOME, { [ID]: "2" })[0].old, false)
  eq(Model.normalizeBoxes(raw, {}, HOME, {})[0].old, false, "not asked yet")
  eq(Model.normalizeBoxes(raw, {}, HOME, null)[0].old, false, "distrobox 1.8")
  ok(/^older format, M converts it/.test(Model.rowsFor(Model.normalizeBoxes(raw, {}, HOME, { [ID]: "" }))[0].detail))
  for (const v of ["2.0.0", "2.1"]) ok(Model.canConvert(v), v)
  for (const v of ["1.8.2.6", "", "dev", "3.0", "10.0", "20.0"]) ok(!Model.canConvert(v), v)
})

test("convert: M says why it does nothing", () => {
  const box = { name: "dev", fullId: ID, old: false }
  eq(Model.convertPointless(Object.assign({}, box, { old: true }), "2.0.0", {}), "")
  ok(/this is 1\.8\.2\.6$/.test(Model.convertPointless(box, "1.8.2.6", {})))
  ok(/already has/.test(Model.convertPointless(box, "2.0.0", { [ID]: "2" })))
  ok(/not known yet/.test(Model.convertPointless(box, "2.0.0", {})))
})

test("convert: a stock 1.8 box goes through, by exactly these commands", () => {
  const asked = check(inspected())
  ok(asked.done, asked.error)
  const go = check(inspected(), "go", { mounts: asked.job.mounts })
  eq(go.stream, ["setsid", "env", "-u", "NOTIFY_SOCKET", "DBX_CONTAINER_MANAGER=podman", "DBX_NON_INTERACTIVE=0", "DBX_SCRIPTS_DIR=" + HOME + "/.local/share/distrobox", "distrobox", "migrate", "--yes", REAL.name])
  ok(!check(inspected()).argv && !check(inspected()).stream, "nothing runs before the question")
  ok(/changed since/.test(check(bind("/srv", "/data2"), "go", { mounts: asked.job.mounts }).error))
  eq(Model.convertStart(JOB, "go"), null, "not without the answer to the question")
  // The order an engine lists mounts in means nothing.
  ok(check(inspected({ mounts: inspected().mounts.slice().reverse() }), "go", { mounts: asked.job.mounts }).stream)
})

test("convert: a writable bind that distrobox carries over is fine", () => {
  for (const [from, to] of [["/srv", "/data"], ["/nix", "/nix"], [HOME + "/src", "/src"], ["/tmp/x", "/x"], ["/srv", "/run2"]]) ok(check(bind(from, to)).done, to)
})

const refused = [
  ["the read-only bind of the real box", plus(real("/data")), /read-only \/data would become writable/],
  ["the /tmp bind of the real box", plus(real("/work")), /not keep its mount of \/tmp at \/work/],
  ["the /run/host-backups bind of the real box", plus(real("/run/host-backups")), /not keep its mount of \/srv/],
  ["a home of its own", inspected({ env: ["HOSTNAME=host", "HOME=/data/dev", ""] }), /home of its own/],
  ["no HOME", inspected({ env: ["HOSTNAME=host", ""] }), /home of its own/],
  ["removed when it stops", inspected({ autoRemove: true }), /as soon as it stops/],
  ["a hostname nobody reads", inspected({ env: ["HOME=" + HOME, ""] }), /hostname host would be lost/],
  ["another hostname", inspected({ hostname: "special" }), /hostname special would be lost/],
  ["a named volume", plus({ Type: "volume", Name: "db", Source: "/v/db/_data", Destination: "/var/lib/db", RW: true }), /volume at \/var\/lib\/db would be deleted/],
  ["a named volume where distrobox has its own", plus({ Type: "volume", Name: "logs", Source: "/v/logs/_data", Destination: "/var/log/journal", RW: true }), /would be deleted/],
  ["an unnamed volume elsewhere", plus({ Type: "volume", Name: "a".repeat(64), Source: "/v/a/_data", Destination: "/db", RW: true }), /would be deleted/],
  ["the home a second time", bind("/srv", HOME), /not keep/],
  ["/var/home, as on Fedora Atomic", bind("/var/home/me", "/var/home/me"), /not keep/],
  ["another home in its arguments", inspected({ args: ["--home", "/srv/dev"] }), /home of its own/],
  ["two homes in its arguments", inspected({ args: ["--home", HOME, "--home", "/srv/dev"] }), /home of its own/],
  ["no arguments", inspected({ args: null }), /could not be read/],
  ["a read-only /tmp", inspected({ mounts: inspected().mounts.map(m => m.Destination === "/tmp" ? Object.assign({}, m, { RW: false }) : m) }), /read-only \/tmp would become writable/],
  ["a script of the user's in distrobox's place", bind("/srv/x", "/usr/bin/entrypoint"), /not keep/],
  ["a colon in a path", bind("/srv/a:b", "/data"), /unknown kind/],
  ["shared propagation", plus({ Type: "bind", Source: "/srv", Destination: "/data", RW: true, Propagation: "rshared" }), /lose its setting rshared/],
  ["another hosts file", bind("/srv/hosts", "/etc/hosts"), /not keep/],
  ["distrobox's own scripts", bind(HOME + "/.local/share/distrobox/x", "/x"), /not keep/],
  ["a bind that does not say if it is writable", plus({ Type: "bind", Source: "/srv", Destination: "/d" }), /writable/],
  ["an unknown kind of mount", plus({ Type: "image", Source: "/x", Destination: "/x", RW: true }), /unknown kind/],
  ["the new format", inspected({ label: "2" }), /already/],
  ["another name", inspected({ name: "other" }), /renamed or replaced/],
  ["another box", inspected({ id: "f".repeat(64) }), /could not be read/],
  ["no mounts", inspected({ mounts: null }), /could not be read/],
  ["half a mount", inspected({ mounts: [{ Type: "bind" }] }), /could not be read/],
  ["nothing", "", /could not be read/],
  ["null", "null", /could not be read/]
]
for (const [what, box, why] of refused) {
  test("convert: refused, before the question and after the yes: " + what, () => {
    for (const phase of ["ask", "go"]) {
      const step = check(box, phase, { mounts: "x" })
      ok(why.test(step.error || ""), step.error)
      ok(!step.stream && !step.argv)
    }
  })
}

test("convert: a directory of the user's that is gone", () => {
  for (const phase of ["ask", "go"]) {
    const local = Model.convertStart(Object.assign({}, JOB, { mounts: check(bind("/srv/work", "/data")).job.mounts }), phase).job
    const stat = Model.convertStep(Model.convertStep(local, 0, "false\n", "").job, 0, JSON.stringify(bind("/srv/work", "/data")), "")
    eq(stat.argv.slice(1), ["stat", "-L", "-c", "%F", "--", "/nix", "/srv/work"])
    ok(/cannot be converted: .*No such file/.test(Model.convertStep(stat.job, 1, "", "stat: cannot statx '/srv/work': No such file or directory").error))
  }
})

test("convert: refused when the engine is elsewhere or does not answer", () => {
  const start = Model.convertStart(JOB, "ask").job
  ok(/another machine/.test(Model.convertStep(start, 0, "true\n", "").error))
  ok(/no socket/.test(Model.convertStep(start, 125, "", "Error: no socket").error))
})

function read(file) {
  let job = Object.assign({}, JOB, { kind: "convert", step: "stream", image: "", removing: false, converted: false })
  const steps = []
  // The two real runs were on boxes named t1 and t2.
  for (const line of fixture(file).split("\n")) {
    const name = /'(t\d)'/.exec(line)
    if (name) job.name = name[1]
    job = Model.convertLine(job, line)
    steps.push(Model.streamStep(line))
  }
  return { job, steps: steps.filter(Boolean) }
}

test("convert: distrobox's real output, done and failed", () => {
  const good = read("distrobox-2.0.0/migrate.err")
  ok(good.job.converted && /^t1:migrate-/.test(good.job.image))
  eq(good.steps, ["Saving it as an image", "Removing the old box", "Making it again"])
  eq(Model.streamStep("Stopping 't1'..."), "Stopping the box")
  const bad = read("distrobox-2.0.0/migrate-fail.err")
  ok(!bad.job.converted && bad.job.removing)
  eq(Model.convertEnd(bad.job, 0, "f".repeat(64) + "\tother\n"),
    "t2 was removed but not made again. Its contents are in the image " + bad.job.image + ": press c and use it as the image")
})

test("convert: what is there afterwards decides what is said", () => {
  const job = Object.assign({}, JOB, { image: "t:migrate-1", removing: true })
  const other = "f".repeat(64) + "\tother\n"
  ok(/was not converted; it is still there$/.test(Model.convertEnd(job, 0, other + ID + "\tt2\n")))
  ok(/made again, but .* image t:migrate-1$/.test(Model.convertEnd(job, 0, other + "e".repeat(64) + "\t" + JOB.name + "\n")))
  ok(/removed but not made again.*t:migrate-1/.test(Model.convertEnd(job, 0, "")))
  ok(/made again/.test(Model.convertEnd(job, 0, "e".repeat(64) + "\t" + JOB.name + ",web/alias\n")), "docker with links")
  for (const [code, out] of [[125, ""], [0, "garbage"], [0, ID]]) ok(/not known.*t:migrate-1$/.test(Model.convertEnd(job, code, out)))
  // Before the removal the image may be half written.
  ok(!/image/.test(Model.convertEnd(Object.assign({}, job, { removing: false }), 125, "")))
})
