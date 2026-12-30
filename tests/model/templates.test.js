const { test, eq, ok, Model } = require("../harness.js")

const form = (over) => Object.assign(Model.emptyForm(), over || {})

test("templateChoices puts Blank first and filters", () => {
  const all = Model.templateChoices("")
  eq(all[0].id, "")
  eq(all[0].label, "Blank")
  eq(all.map(t => t.id).slice(1), ["fedora", "ubuntu", "debian", "arch"])
  eq(Model.templateChoices("deb").map(t => t.id), ["debian"])
  eq(Model.templateChoices("toolbx").map(t => t.id), ["ubuntu", "debian", "arch"])
})

test("applyTemplate fills image, packages and home, and keeps the name", () => {
  const got = Model.applyTemplate(form({ name: "dev", clone: "old" }), "ubuntu")
  eq(got.name, "dev")
  eq(got.template, "ubuntu")
  eq(got.image, "quay.io/toolbx/ubuntu-toolbox:24.04")
  eq(got.additionalPackages, "")
  eq(got.home, "~/.local/share/distrobox/dev")
  eq(got.clone, "")
})

test("applyTemplate adds the init packages only while Init is on", () => {
  eq(Model.applyTemplate(form({ name: "d", init: true }), "debian").additionalPackages,
     "systemd libpam-systemd pipewire-audio-client-libraries")
  eq(Model.applyTemplate(form({ name: "f", init: true }), "fedora").additionalPackages, "systemd")
})

test("applyTemplate leaves home empty without a valid name", () => {
  eq(Model.applyTemplate(form({ name: "" }), "arch").home, "")
  eq(Model.applyTemplate(form({ name: "bad name" }), "arch").home, "")
})

test("Blank puts image, packages and home back to the defaults, keeping the name", () => {
  const filled = Model.applyTemplate(form({ name: "dev", init: true }), "ubuntu")
  const blank = Model.applyTemplate(filled, "")
  eq(blank.name, "dev")
  eq(blank.template, "")
  eq(blank.image, Model.DEFAULT_IMAGE)
  eq(blank.additionalPackages, "")
  eq(blank.home, "")
})

test("setInit adds and removes exactly the template's init tokens", () => {
  let f = Model.applyTemplate(form({ name: "u", additionalPackages: "git" }), "ubuntu")
  eq(f.additionalPackages, "")
  f = Object.assign({}, f, { additionalPackages: "git tmux" })
  f = Model.setInit(f, true)
  eq(f.additionalPackages, "git tmux systemd libpam-systemd pipewire-audio-client-libraries")
  f = Model.setInit(f, false)
  eq(f.additionalPackages, "git tmux")
  eq(f.init, false)
})

test("setInit without a template only flips the switch", () => {
  const f = Model.setInit(form({ additionalPackages: "systemd git" }), false)
  eq(f.additionalPackages, "systemd git")
  eq(Model.setInit(form(), true).additionalPackages, "")
})

test("switching templates with Init on does not keep the old template's init packages", () => {
  let f = Model.applyTemplate(form({ name: "x", init: true }), "debian")
  f = Model.applyTemplate(f, "arch")
  eq(f.additionalPackages, "systemd")
})

test("every template passes the form's own checks", () => {
  for (const t of Model.TEMPLATES) {
    ok(Model.isImageRef(t.image), t.id + " image")
    ok(!Model.isShortName(t.image), t.id + " fully qualified")
    ok(Model.isPackageList(t.packages) && Model.isPackageList(t.initPackages), t.id + " packages")
    for (const init of [false, true]) {
      const f = Model.applyTemplate(form({ name: "tpl-" + t.id, init }), t.id)
      eq(Model.validateForm(f, []).errors, {}, t.id + " init=" + init)
    }
  }
})

test("the template choice never reaches argv", () => {
  const f = Model.applyTemplate(form({ name: "dev" }), "fedora")
  const argv = Model.createArgv(f, "podman", [], "/home/user")
  ok(argv.every(a => a.indexOf("fedora") === -1 || a.indexOf("registry.fedoraproject.org") === 0))
  ok(argv.indexOf("--template") === -1)
  eq(Model.emptyForm().template, "")
})

// The --home of the command that would run, after these edits; null without one.
const homeOf = (f) => {
  const argv = Model.createArgv(Model.plainForm(f), "podman", [], "/home/user")
  const at = argv.indexOf("--home")
  return at === -1 ? null : argv[at + 1]
}
const own = (name) => "/home/user/.local/share/distrobox/" + name
const edits = (f, ...pairs) => pairs.reduce((g, [k, v]) => Model.setField(g, k, v), f)

test("the home follows the name until somebody sets it", () => {
  const fedora = Model.applyTemplate(form(), "fedora")
  eq(homeOf(edits(fedora, ["name", "dev"])), own("dev"), "name typed last")
  eq(homeOf(edits(fedora, ["name", "fedora"], ["name", "f"], ["name", "work"])), own("work"), "suggested name replaced")
  eq(homeOf(edits(fedora, ["name", "bad name"], ["name", "good"])), own("good"), "through an invalid name")
  eq(homeOf(edits(fedora, ["name", "a"], ["home", "~/a"], ["name", "b"])), "/home/user/a", "edited home")
  eq(homeOf(edits(fedora, ["name", "a"], ["home", ""], ["name", "b"])), null, "cleared home")
  eq(homeOf(edits(Model.applyTemplate(fedora, ""), ["name", "b"])), null, "Blank")
  eq(homeOf(edits(Model.applyTemplate(edits(fedora, ["home", "~/a"]), "arch"), ["name", "b"])), own("b"), "picked again")
})

test("the user's own template keeps the home it gives", () => {
  const entry = { usable: true, form: form({ name: "x", image: "quay.io/a/b:1", home: "~/mine" }) }
  const got = Model.applyFileTemplate(Model.applyTemplate(form(), "fedora"), entry)
  eq(homeOf(edits(got, ["name", "b"])), "/home/user/mine")
  entry.form.home = ""
  eq(homeOf(edits(Model.applyFileTemplate(Model.applyTemplate(form(), "fedora"), entry), ["name", "b"])), null)
})

test("plainForm has the form's own keys and nothing else", () => {
  eq(Object.keys(Model.plainForm(Model.applyTemplate(form({ name: "a" }), "fedora"))), Object.keys(Model.emptyForm()))
})

test("formHint says which image and whose home", () => {
  const hint = (f) => Model.formHint(f, "/home/user")
  const fedora = Model.applyTemplate(form(), "fedora")
  const image = "registry.fedoraproject.org/fedora-toolbox:latest"
  eq(hint(fedora), image + " · its own home")
  eq(hint(edits(fedora, ["name", "bad name"])), image + " · its own home")
  eq(hint(edits(fedora, ["name", "dev"])), image + " · its own home in ~/.local/share/distrobox/dev")
  eq(hint(edits(fedora, ["home", "/home/user/x"])), image + " · its own home in ~/x")
  for (const home of ["", " ", "~", "~/", "/home/user", "/home/user/", "~/.", "~/./", "/home/user/../user", "//home//user", "~/a/.."]) {
    eq(hint(edits(fedora, ["home", home])), image + " · shares your home", JSON.stringify(home))
  }
  eq(hint(edits(fedora, ["home", "/"])), image + " · its own home in /")
  eq(hint(edits(fedora, ["home", "~/a/../b/"])), image + " · its own home in ~/b")
  eq(hint(form({ clone: "base", home: "" })), "a copy of base · shares your home")
  eq(hint(form({ image: "" })), "no image · shares your home")
})

test("the Distro field sits right after Name", () => {
  eq(Model.FORM_FIELDS[0].key, "name")
  eq(Model.FORM_FIELDS[1].key, "template")
  eq(Model.FORM_FIELDS[1].kind, "template")
})

test("startForm: Fedora, or the picked distro with its id as the name", () => {
  const plain = Model.startForm()
  eq([plain.name, plain.template, plain.homeAuto], ["", "fedora", true])
  const arch = Model.startForm("arch", [])
  eq([arch.name, arch.template, arch.home], ["arch", "arch", "~/.local/share/distrobox/arch"])
  eq(Model.startForm("arch", [{ name: "arch" }]).name, "")
  eq(Model.startForm("nope", []).template, "fedora")
  for (const t of Model.TEMPLATES) eq(Model.validateForm(Model.plainForm(Model.startForm(t.id, [])), []).errors, {}, t.id)
})
