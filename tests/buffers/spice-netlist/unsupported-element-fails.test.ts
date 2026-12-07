import { test } from "bun:test"
import assert from "node:assert/strict"
import { parseSpiceNetlist } from "../../../src/buffers"

test("element letters outside the grammar fail with their name", () => {
  assert.throws(() => parseSpiceNetlist("Q1 C B E NPN"), {
    code: "converter_version",
    message: /Q1: unsupported SPICE element/,
  })
})
