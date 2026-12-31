const { test, eq, ok, box, Model } = require("../harness.js")

const HOME = "/home/user"
const boxes = [
  box({ Names: "running1", ID: "r1", State: "running" }),
  box({ Names: "stopped1", ID: "s1", State: "exited", Status: "Exited (0) now" })
]
const form = (over) => Object.assign(Model.emptyForm(), { name: "t1" }, over || {})
const errors = (over) => Model.validateForm(form(over), boxes).errors

// Everything that means something to a shell. Each field is checked against
// the subset its quoting context lets through.
const HOSTILE = ["$(id)", "`id`", "a;b", "a|b", "a&b", "a>b", "a<b", "a'b", 'a"b', "a\\b", "a\nb", "${HOME}", "a b"]

test("emptyForm defaults to the Fedora toolbox and nothing switched on", () => {
  const f = Model.emptyForm()
  eq(f.image, Model.DEFAULT_IMAGE)
  ok(Object.keys(f).every(k => f[k] === false || typeof f[k] === "string"))
})

test("name is required, allowlisted and unique", () => {
  ok(errors({ name: "" }).name)
  ok(errors({ name: "running1" }).name)
  for (const bad of HOSTILE) ok(errors({ name: bad }).name, JSON.stringify(bad))
  eq(errors({}), {})
})

test("image is required, must be a reference, and a short name only warns", () => {
  ok(errors({ image: "" }).image)
  for (const bad of HOSTILE.concat(["UPPER/case", "quay.io/x:tag with space"])) ok(errors({ image: bad }).image, JSON.stringify(bad))
  for (const good of Model.IMAGES.map(i => i.value).concat(["localhost:5000/my-cool-image:1.0", "quay.io/a/b@sha256:" + "a".repeat(64)])) {
    eq(errors({ image: good }), {}, good)
  }
  const short = Model.validateForm(form({ image: "alpine" }), boxes)
  ok(short.ok)
  ok(short.warnings.image)
})

test("clone needs an existing, stopped box, and replaces --image", () => {
  ok(errors({ clone: "nope" }).clone)
  ok(errors({ clone: "running1" }).clone.indexOf("stop it first") !== -1)
  eq(errors({ clone: "stopped1", image: "" }), {})
  const argv = Model.createArgv(form({ clone: "stopped1" }), "podman", boxes, HOME)
  ok(argv.indexOf("--clone") !== -1)
  ok(argv.indexOf("--image") === -1)
})

test("hostname, platform and home have their own allowlists", () => {
  for (const bad of HOSTILE.concat(["-lead", "x".repeat(65)])) ok(errors({ hostname: bad }).hostname, JSON.stringify(bad))
  eq(errors({ hostname: "box.local" }), {})
  for (const bad of HOSTILE.concat(["linux", "Linux/amd64"])) ok(errors({ platform: bad }).platform, JSON.stringify(bad))
  eq(errors({ platform: "linux/arm64/v8" }), {})
  for (const bad of HOSTILE.concat(["relative/path", "~", "~user/x"])) ok(errors({ home: bad }).home, JSON.stringify(bad))
  eq(errors({ home: "~/.local/share/distrobox/t1" }), {})
})

test("volumes, packages and flags are token lists with no shell meaning", () => {
  // Whitespace, newlines included, only separates tokens; createArgv rebuilds
  // the value from the tokens, so a newline never reaches argv.
  const notSpace = HOSTILE.filter(s => s !== "a b" && s !== "a\nb")
  for (const bad of notSpace) {
    ok(errors({ volumes: "/a:" + bad }).volumes, "volumes " + JSON.stringify(bad))
    ok(errors({ additionalPackages: bad }).additionalPackages, "packages " + JSON.stringify(bad))
    ok(errors({ additionalFlags: "--x=" + bad }).additionalFlags, "flags " + JSON.stringify(bad))
  }
  ok(errors({ volumes: "/a:/b:rw,exec;id" }).volumes)
  const pasted = Model.createArgv(form({ additionalPackages: "git\ntmux\t vim" }), "podman", boxes, HOME)
  eq(pasted[pasted.indexOf("--additional-packages") + 1], "git tmux vim")
  ok(errors({ additionalFlags: "FOO=bar" }).additionalFlags)
  eq(errors({ volumes: "/srv:/srv ~/code:/code:ro,Z", additionalPackages: "git tmux g++ python3.12", additionalFlags: "--env=FOO=bar -q --device=/dev/kvm" }), {})
})

test("hooks may be shell for the box, but never break their host quoting", () => {
  for (const bad of ['a"b', "a\\b", "$(id)", "${HOME}", "`id`", "a\nb"]) ok(errors({ preInitHooks: bad }).preInitHooks, JSON.stringify(bad))
  eq(errors({ preInitHooks: "dnf -y install git && echo ok; touch /x" }), {})
  for (const bad of ["a'b", "a\nb"]) ok(errors({ initHooks: bad }).initHooks, JSON.stringify(bad))
  eq(errors({ initHooks: 'echo "$HOME" && ls | wc -l; `true`' }), {})
})

test("createArgv is null for an invalid form", () => {
  eq(Model.createArgv(form({ name: "$(id)" }), "podman", boxes, HOME), null)
  eq(Model.createArgv(form({ additionalFlags: "--x;id" }), "podman", boxes, HOME), null)
})

test("createArgv maps each switch to exactly its flag, and --unshare-all wins", () => {
  const base = Model.createArgv(form(), "podman", boxes, HOME)
  const flags = { pull: "--pull", init: "--init", nvidia: "--nvidia", noEntry: "--no-entry", unshareIpc: "--unshare-ipc" }
  for (const key in flags) {
    const argv = Model.createArgv(form({ [key]: true }), "podman", boxes, HOME)
    eq(argv.filter(a => base.indexOf(a) === -1), [flags[key]], key)
  }
  const all = Model.createArgv(form({ unshareAll: true, unshareIpc: true, unshareNetns: true }), "podman", boxes, HOME)
  eq(all.filter(a => a.indexOf("--unshare") === 0), ["--unshare-all"])
})

test("a full form round-trips to the documented argv, with ~ expanded", () => {
  const argv = Model.createArgv(form({
    image: "quay.io/toolbx/ubuntu-toolbox:24.04",
    hostname: "t1",
    pull: true,
    home: "~/.local/share/distrobox/t1",
    volumes: "~/code:/code:ro  /srv:/srv",
    additionalFlags: "--env=A=1  --device=/dev/kvm",
    additionalPackages: "git  tmux",
    initHooks: "echo 'hi'".replace(/'/g, ""),
    preInitHooks: "true",
    init: true,
    nvidia: true,
    platform: "linux/amd64",
    unshareNetns: true,
    noEntry: true
  }), "docker", boxes, HOME)
  eq(argv, [
    "setsid", "env", "-u", "NOTIFY_SOCKET", "DBX_CONTAINER_MANAGER=docker", "DBX_NON_INTERACTIVE=0", "distrobox", "create", "--yes",
    "--name", "t1",
    "--image", "quay.io/toolbx/ubuntu-toolbox:24.04",
    "--hostname", "t1",
    "--pull",
    "--home", "/home/user/.local/share/distrobox/t1",
    "--volume", "/home/user/code:/code:ro",
    "--volume", "/srv:/srv",
    "--additional-flags", "--env=A=1 --device=/dev/kvm",
    "--additional-packages", "git tmux",
    "--init-hooks", "echo hi",
    "--pre-init-hooks", "true",
    "--init",
    "--nvidia",
    "--platform", "linux/amd64",
    "--unshare-netns",
    "--no-entry"
  ])
})

test("imagesMatching filters the curated list", () => {
  eq(Model.imagesMatching("").length, Model.IMAGES.length)
  ok(Model.imagesMatching("ubuntu").every(i => /ubuntu/i.test(i.value + i.label)))
  eq(Model.imagesMatching("zzz"), [])
  for (const [value, label] of [["ubuntu-toolbox:26.04", "Ubuntu 26.04 toolbox"], ["debian-toolbox:13", "Debian 13 toolbox"],
    ["rockylinux-toolbox:10", "Rocky Linux 10 toolbox"], ["almalinux-toolbox:10", "AlmaLinux 10 toolbox"], ["centos-toolbox:stream10", "CentOS Stream 10 toolbox"]]) {
    ok(Model.IMAGES.some(i => i.value.endsWith("/" + value) && i.label === label), label)
  }
})

test("formSummary names the source", () => {
  eq(Model.formSummary(form()), "create t1 from " + Model.DEFAULT_IMAGE)
  eq(Model.formSummary(form({ clone: "stopped1" })), "create t1 from clone of stopped1")
})

test("form layout: every field is a form key, and advanced ones hide", () => {
  const keys = Object.keys(Model.emptyForm())
  for (const f of Model.FORM_FIELDS) ok(f.kind === "section" || keys.indexOf(f.key) !== -1, f.key)
  for (const k of keys) ok(Model.FORM_FIELDS.some(f => f.key === k), "no field for " + k)
  const basic = Model.visibleFields(false)
  ok(basic.every(f => !f.advanced))
  eq(basic.map(f => f.key), ["name", "template", "advanced"])
  eq(Model.visibleFields(true).slice(0, 3).map(f => f.key), ["name", "template", "advanced"])
  eq(Model.visibleFields(true).length, Model.FORM_FIELDS.length)
})

test("firstErrorIndex points at the first field with an error", () => {
  const fields = Model.visibleFields(true)
  eq(Model.firstErrorIndex(fields, { volumes: "x", name: "y" }), 0)
  eq(Model.firstErrorIndex(fields, { volumes: "x" }), fields.findIndex(f => f.key === "volumes"))
  eq(Model.firstErrorIndex(fields, {}), -1)
})

test("clone cycles through stopped boxes and back to none", () => {
  const names = Model.stoppedBoxNames(boxes)
  eq(names, ["stopped1"])
  eq(Model.nextClone("", names), "stopped1")
  eq(Model.nextClone("stopped1", names), "")
  eq(Model.nextClone("gone", names), "")
  eq(Model.nextClone("", []), "")
})

test("cloning a box from the list, by name and ID", () => {
  const from = [{ name: "a", fullId: "1", up: false }, { name: "b", fullId: "2", up: false }]
  const f = Model.setField(Model.cloneForm("a", from), "name", "copy")
  eq([f.clone, f.cloneId, f.template, f.home], ["a", "1", "", "~/.local/share/distrobox/copy"])
  ok(Model.validateForm(f, from).ok)
  const argv = Model.createArgv(Model.plainForm(f), "podman", from, "/home/me", "2.0.0")
  eq(argv[argv.indexOf("--clone") + 1], "a")
  ok(argv.indexOf("--image") === -1)
  const replaced = [{ name: "a", fullId: "9", up: false }]
  eq(Model.validateForm(f, replaced).errors.clone, "a was replaced since you chose it")
  eq(Model.createArgv(Model.plainForm(f), "podman", replaced, "/home/me", "2.0.0"), null)
  eq(Model.setClone(f, "b", from).cloneId, "2")
  const none = Model.setClone(f, "", from)
  eq(["cloneId" in none, none.homeAuto, none.home], [false, false, ""])
  eq(Model.setClone(Model.setField(f, "home", "/mine"), "", from).home, "/mine")
  const arch = Model.setClone(Model.setClone(Model.startForm("arch", []), "a", from), "", from)
  eq([arch.homeAuto, arch.home], [true, "~/.local/share/distrobox/arch"])
  eq("cloneId" in Model.applyTemplate(f, "arch"), false)
})

test("emptyForm returns a fresh object each time (reopening starts from defaults)", () => {
  const first = Model.emptyForm()
  first.name = "typed"
  first.image = "quay.io/x/y:1"
  first.init = true
  const second = Model.emptyForm()
  eq(second.name, "")
  eq(second.image, Model.DEFAULT_IMAGE)
  eq(second.init, false)
  ok(first !== second)
})

test("a comma in volumes or engine flags is refused on distrobox 2.0.0 only", () => {
  const form = over => Object.assign(Model.emptyForm(), { name: "t1", image: "quay.io/a/b:1" }, over)
  const commas = { volumes: "/a:/b:ro,z", additionalFlags: "--env=A=1,2" }
  for (const key of Object.keys(commas)) {
    const f = form({ [key]: commas[key] })
    ok(/2\.0\.0/.test(Model.validateForm(f, [], "2.0.0").errors[key]), key)
    eq(Model.createArgv(f, "podman", [], "/home/user", "2.0.0"), null)
    for (const version of ["1.8.2.5", "2.0.1", "", undefined]) {
      ok(Model.validateForm(f, [], version).ok, key + " on " + version)
      ok(Model.createArgv(f, "podman", [], "/home/user", version).some(a => a.indexOf(",") !== -1))
    }
  }
  // Without a comma nothing changes, and a worse error keeps its own text.
  ok(Model.validateForm(form({ volumes: "/a:/b:ro" }), [], "2.0.0").ok)
  ok(!/2\.0\.0/.test(Model.validateForm(form({ volumes: "/a,b" }), [], "2.0.0").errors.volumes))
})

test("a ~ path is checked again once it is expanded", () => {
  const at = (over, home) => Model.validateForm(form(over), [], "", home).errors
  const good = "/home/user"
  for (const home of ["/home/user ", "/home/a user", "/home/a:b", "/home/a\"b", "/home/$(id)", "/home/a;b", "/home/ü"]) {
    ok(at({ home: "~/x" }, home).home.indexOf("~ is ") === 0, home)
    ok(at({ volumes: "~/x:/x" }, home).volumes.indexOf("~ is ") === 0, home)
    ok(at({ volumes: "/a:/b /x:~/x" }, home).volumes.indexOf("~ is ") === 0, home)
    eq(Model.createArgv(form({ home: "~/x" }), "podman", [], home), null)
    eq(Model.createArgv(form({ volumes: "~/x:/x" }), "podman", [], home), null)
    // A path that does not use ~ has nothing to do with the home directory.
    eq(at({ home: "/srv/x", volumes: "/a:/b" }, home), {})
  }
  eq(at({ home: "~/x", volumes: "~/x:~/y:ro" }, good), {})
  eq(at({ home: "~/x", volumes: "~/x:~/y:ro" }, undefined), {})
})

test("a package that looks like an option is refused", () => {
  for (const bad of ["-y", "--root", "git --root", "-"]) ok(errors({ additionalPackages: bad }).additionalPackages, bad)
  for (const good of ["@group", "g++", "a-b", "python3.12 libfoo:i386 pkg=1.2-3"]) {
    eq(errors({ additionalPackages: good }).additionalPackages, undefined, good)
  }
})

test("hiddenError: any error behind Advanced counts, also next to a visible one", () => {
  eq(Model.hiddenError({ name: "x" }), false)
  eq(Model.hiddenError({ name: "x", home: "y" }), true)
  eq(Model.hiddenError({ image: "y" }), true)
  eq(Model.hiddenError({}), false)
})

test("inertField: Image while cloning, the unshare rows under Unshare everything", () => {
  const field = key => Model.visibleFields(true).find(f => f.key === key)
  ok(Model.inertField(field("image"), form({ clone: "base" })))
  ok(!Model.inertField(field("image"), form({ clone: "" })))
  ok(Model.inertField(field("unshareIpc"), form({ unshareAll: true })))
  ok(!Model.inertField(field("unshareIpc"), form({ unshareAll: false })))
  ok(!Model.inertField(field("unshareAll"), form({ unshareAll: true, clone: "base" })))
  ok(!Model.inertField(field("home"), form({ unshareAll: true, clone: "base" })))
  ok(!Model.inertField(null, form({})))
})
