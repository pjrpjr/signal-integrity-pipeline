import { test } from "bun:test"
import assert from "node:assert/strict"
import { spiceNumber } from "../../../src/buffers/spice-number"

test("numbers read ngspice scale suffixes and ignore unit letters", () => {
  const cases: [word: string, value: number | undefined][] = [
    ["0.05", 0.05],
    ["5e-10", 5e-10],
    ["1.2n", 1.2e-9],
    ["4meg", 4e6],
    ["4MEG", 4e6],
    ["10pF", 10e-12],
    ["2mil", 50.8e-6],
    ["1F", 1e-15],
    ["-3e-2", -0.03],
    [".5k", 500],
    ["1e", 1],
    ["{a}", undefined],
    ["PKGR0", undefined],
    ["1n5", undefined],
  ]
  for (const [word, value] of cases) {
    const read = spiceNumber(word)
    if (value === undefined) {
      assert.equal(read, undefined, word)
      continue
    }
    assert.ok(read !== undefined, word)
    assert.ok(Math.abs(read - value) <= Math.abs(value) * 1e-12, word)
  }
})
