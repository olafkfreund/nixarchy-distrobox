const { test, eq, Model } = require("../harness.js")
const fs = require("fs")
const path = require("path")

// The lines as the plugin sees them: split, then stripAnsi.
const lines = (version, name) => fs.readFileSync(
  path.join(__dirname, "../fixtures/distrobox-" + version, name), "utf8").split("\n").map(l => Model.stripAnsi(l))
const inOrder = (list) => list.map(l => Model.streamStep(l)).filter(Boolean).filter((s, i, all) => s !== all[i - 1])

for (const version of ["1.8.2.6", "2.0.0"]) {
  test("streamStep reads a real create and upgrade of " + version, () => {
    eq(inOrder(lines(version, "create.err")), ["Downloading the image", "Creating the box"])
    eq(inOrder(lines(version, "create.out")), [])
    const setup = ["Starting the box", "Setting up the box", "Upgrading packages"]
    const err = inOrder(lines(version, "upgrade.err"))
    eq(err.slice(-3), setup)
    // 1.8 announces the upgrade on stderr, 2.0 on stdout.
    const out = inOrder(lines(version, "upgrade.out"))
    eq((version === "2.0.0" ? out : err)[0], "Upgrading packages")
    // The upgrade's own line, after any setup: "distrobox: " tells it from the setup's.
    eq(out[out.length - 1], "Upgrading packages")
    eq(Model.streamStep("distrobox: Installing basic packages..."), "Upgrading packages")
  })
}

test("streamStep ignores what is not a step", () => {
  for (const line of ["Setting up libc6:amd64 (2.41-1) ...", "Setting up tzdata (2026a) ...   ", "Setting up foo...bar",
    "── fedora", "$ create dev from x", "Starting container", 
    "Upgrading critical system libraries and apk-tools:", "Upgrading foo (1.2 -> 1.3)...", "", null]) {
    eq([line, Model.streamStep(line)], [line, ""])
  }
  eq(Model.streamStep("Installing basic packages...            \t [ OK ]"), "Setting up the box")
  eq(Model.streamStep("latest: Pulling from library/alpine"), "Downloading the image")
  eq(Model.streamStep("Starting container...                   \t"), "Starting the box")
})

test("elapsedText", () => {
  eq([0, 42, 185, 3723, -5, NaN].map(Model.elapsedText), ["0:00", "0:42", "3:05", "1:02:03", "0:00", "0:00"])
})

test("progressText names the step, and the place in an upgrade of all boxes", () => {
  eq(Model.progressText({ step: "Creating the box", done: 0, total: 1, name: "dev" }), "Creating the box")
  eq(Model.progressText({ step: "", done: 0, total: 1, name: "dev" }), "Starting…")
  eq(Model.progressText({ step: "Upgrading packages", done: 1, total: 5, name: "fedora" }),
    "2 of 5 · fedora · Upgrading packages")
})

test("lastLine skips empty lines and the plugin's own rulers", () => {
  eq(Model.lastLine(["$ create", "Copying blob", " ", "── exit 0 · done"]), "Copying blob")
  eq(Model.lastLine([]), "")
})
