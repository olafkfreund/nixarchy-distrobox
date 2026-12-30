const { test, eq, Model } = require("../harness.js")

const MODES = ["list", "form", "log", "snippet"]

test("a question has the keyboard in every mode, even over the sheet", () => {
  for (const mode of MODES)
    for (const help of [false, true])
      for (const filter of [false, true]) eq(Model.keyOwner(mode, true, help, filter), "confirm")
})

test("the shortcut sheet has it next, in every mode", () => {
  for (const mode of MODES)
    for (const filter of [false, true]) eq(Model.keyOwner(mode, false, true, filter), "sheet")
})

test("with nothing on top, the keyboard goes back to the screen or the filter", () => {
  for (const mode of MODES) eq(Model.keyOwner(mode, false, false, false), mode)
  eq(Model.keyOwner("list", false, false, true), "filter")
  eq(Model.keyOwner("form", false, false, true), "form")
})
