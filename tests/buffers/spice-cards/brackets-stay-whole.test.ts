import { test } from "bun:test"
import assert from "node:assert/strict"
import { spiceTokens } from "../../../src/buffers/spice-cards"

test("bracketed expressions stay one word and assignments split", () => {
  assert.deepEqual(
    spiceTokens("Bpu PAD PU_REF I={V(KU,PD_REF)*pwl(V(PU_REF,PAD), 0,0, 1,2)}"),
    [
      "Bpu",
      "PAD",
      "PU_REF",
      "I",
      "=",
      "{V(KU,PD_REF)*pwl(V(PU_REF,PAD), 0,0, 1,2)}",
    ],
  )
  assert.deepEqual(spiceTokens("VKU0 KU0 DIE8 PWL(0 0 1n 1)"), [
    "VKU0",
    "KU0",
    "DIE8",
    "PWL(0 0 1n 1)",
  ])
  assert.deepEqual(spiceTokens(".param a = 1n,b={a*2}"), [
    ".param",
    "a",
    "=",
    "1n",
    "b",
    "=",
    "{a*2}",
  ])
})
