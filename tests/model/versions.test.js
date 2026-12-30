// What distrobox 1.8.2.6 and 2.0.0 really print, saved from a VM.
const fs = require("fs")
const path = require("path")
const { test, eq, Model } = require("../harness.js")

const V1 = "1.8.2.6"
const V2 = "2.0.0"
const real = (version, name) => fs.readFileSync(path.join(__dirname, "../fixtures/distrobox-" + version, name), "utf8")
const lines = (version, name) => (real(version, name + ".out") + "\n" + real(version, name + ".err")).split("\n")

test("the version is read from both banners, and anything else is unknown", () => {
  eq(Model.parseVersion(real(V1, "version.out")), "1.8.2.5")   // what 1.8.2.6 calls itself
  eq(Model.parseVersion(real(V2, "version.out")), "2.0.0")
  for (const other of ["distrobox version dev", "", null, "podman version 6.2.1", "Error: 2.0.0"]) eq(Model.parseVersion(other), "")
})

test("a name in use is recognised on both", () => {
  eq(Model.createRefusal(lines(V1, "dup")), "Distrobox named 'v1-a' already exists.")
  eq(Model.createRefusal(lines(V2, "dup")), "Distrobox named 'v2-a' already exists.")
})

test("a vanished box is recognised by distrobox's question, not by similar words", () => {
  eq(Model.goneBox(real(V1, "start-gone.err")), true)
  eq(Model.goneBox(real(V2, "start-gone.err")), true)
  eq(Model.goneBox(real(V1, "upgrade-gone.err")), true)
  eq(Model.goneBox(real(V2, "upgrade-gone.err")), false)       // 2.0 fails properly here
  for (const other of ["", null, "Create it now, out of image cache", real(V1, "start-bad.err"), real(V2, "start-hook.err")]) eq(Model.goneBox(other), false)
})

test("a delete that 2.0 reports on stdout gives its reason", () => {
  eq(Model.deleteRefusal(real(V2, "rm-fail.out")), "cannot remove container: device or resource busy")
  eq(Model.deleteRefusal("error deleting t1: failed to remove container: it is locked"), "it is locked")
  for (const other of ["", null, real(V1, "rm-fail.out"), "t1\n"]) eq(Model.deleteRefusal(other), "")
})

test("every saved error gives the reason alone", () => {
  const starts = (version, name, text) => eq(Model.errorText(real(version, name + ".err")).slice(0, text.length), text)
  for (const v of [V1, V2]) {
    starts(v, "start-bad", "unable to start container")
    eq(Model.errorText(real(v, "start-hook.err")), "could not start entrypoint.")
  }
  eq(Model.errorText(real(V1, "stop-gone.err")), 'no container with name or ID "v1-gone" found: no such container')
  eq(Model.errorText(real(V2, "stop-gone.err")), 'no container with name or ID "v2-gone" found: no such container')
  eq(Model.errorText(real(V1, "rm-fail.err")), "cannot remove container: device or resource busy")
  eq(Model.errorText(real(V2, "upgrade-gone.err")), 'no such container "v2-gone"')
})

test("a logged line keeps its last part, whatever that looks like", () => {
  eq(Model.errorText("Starting container...\n2026/12/30 17:21:41 failed to enter: failed to start container"), "failed to start container")
  eq(Model.errorText("2026/12/30 17:21:41 create command failed: no space left: 0 bytes"), "no space left: 0 bytes")
})

test("carriage returns do not hide a message", () => {
  const crlf = text => text.replace(/\n/g, "\r\n")
  eq(Model.parseVersion(crlf(real(V2, "version.out"))), "2.0.0")
  for (const v of [V1, V2]) eq(Model.goneBox(crlf(real(v, "start-gone.err"))), true)
  const failed = real(V2, "rm-fail.out")
  const reason = "cannot remove container: device or resource busy"
  eq(Model.deleteRefusal(crlf(failed + "\n")), reason)
  // A progress line that redraws itself, after the message.
  eq(Model.deleteRefusal(failed + "\n10%\r100%\n"), reason)
  eq(Model.errorText(crlf(real(V2, "stop-gone.err") + "\n")), 'no container with name or ID "v2-gone" found: no such container')
})

test("a line that only quotes the question is not a vanished box", () => {
  eq(Model.goneBox("Create it now, out of image alpine? [Y/n] is an example, not a question"), false)
  eq(Model.goneBox("Create it now, out of image alpine? [Y/n]"), true)
})
