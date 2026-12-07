import { test } from "bun:test"
import assert from "node:assert/strict"
import { parseSpiceNetlist, spiceElementWords } from "../../../src/buffers"
import { spiceTokens } from "../../../src/buffers/spice-cards"

test("element words write every grammar form back in card order", () => {
  const lines = [
    "RPKG0 PAD0 PKGR0 0.05",
    "KPKG0_1 LPKG0 LPKG1 0.2",
    "VKU0 KU0 DIE8 PWL(0 0 1n 1)",
    "HPKG0_1 PKGR0 PKGR0_1 VPKGS1 0.01",
    "EGAIN A 0 B 0 3",
    "GVALUE A 0 value = {V(B)*2}",
    "EPOLY A 0 poly(2) B 0 C 0 1 2 3",
    "HPOLY A 0 poly(2) VPKG8 VKU0 1 2 3",
    "Bpu PAD PU_REF I = {pwl(V(PAD),0,0,1,1)}",
    "XBUF0 PKGL0 DIE9 DIE8 IBIS_BUF0 corner = typ",
  ]
  const elements = parseSpiceNetlist(lines.join("\n")).elements
  assert.deepEqual(
    elements.map((element) => spiceElementWords(element)),
    lines.map((line) => spiceTokens(line)),
  )
})
