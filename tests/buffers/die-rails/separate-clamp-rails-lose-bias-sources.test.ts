import { test } from "bun:test"
import assert from "node:assert/strict"
import { DIE_RAIL_CAPACITANCE_FARADS } from "../../../src/buffers"
import { withPackageDieRails } from "../../../src/buffers/die-rails"

/**
 * Converter-shaped output for one buffer whose clamps use their own power and
 * ground pins: four package rail branches, each ending in an ideal die source.
 */
const SOURCE = [
  ".subckt COMPONENT PAD0 PU0 PD0 PC0 GC0",
  "XBUF0 PAD0 DIE1 DIE2 DIE3 DIE4 BUFFER",
  ...["1", "2", "3", "4"].flatMap((rail) => [
    `RPKG${rail} REF${rail} PKGR${rail} 0.05`,
    `LPKG${rail} PKGR${rail} PKGL${rail} 5e-10`,
    `VDIE${rail} DIE${rail} 0 1.5`,
    `VPKG${rail} PKGL${rail} DIE${rail} 0`,
  ]),
  ".ends COMPONENT",
  ".subckt BUFFER PAD PU_REF PD_REF PC_REF GC_REF",
  "Ccomp PAD PD_REF 1e-12",
  ".ends BUFFER",
].join("\n")

test("clamp rails lose their ideal die sources and get their own die capacitor", () => {
  const { source } = withPackageDieRails({ source: SOURCE, warnings: [] })
  assert.ok(!source.includes("VDIE"))
  assert.ok(source.includes(`CDIE0 DIE1 DIE2 ${DIE_RAIL_CAPACITANCE_FARADS}`))
  assert.ok(source.includes(`CDIE1 DIE3 DIE4 ${DIE_RAIL_CAPACITANCE_FARADS}`))
})
