import { test } from "bun:test"
import assert from "node:assert/strict"
import {
  BOARD_POWER_DELIVERY,
  byteLaneDeck,
  DRIVER_CHIP,
} from "../../fixtures/power-delivery"

test("explicit die decoupling preserves lossless vendor capacitors across the same nodes", async () => {
  const options = { coupledRails: true, powerDelivery: BOARD_POWER_DELIVERY }
  const before = await byteLaneDeck(options)
  const after = await byteLaneDeck({
    ...options,
    powerDelivery: {
      ...BOARD_POWER_DELIVERY,
      chips: {
        TX: { ...DRIVER_CHIP, die: { capacitanceF: 1e-9, resistanceOhm: 0.1 } },
      },
    },
  })
  const vendorCaps = before.deck
    .split("\n")
    .filter((line) => line.startsWith("CPKG") && line.includes(" PKGD0 PKGD1 "))
  assert.ok(
    vendorCaps.length > 0,
    "vendor capacitor must span the same two nodes",
  )
  for (const line of vendorCaps)
    assert.ok(after.deck.split("\n").includes(line))
  assert.ok(before.deck.includes("CDIE0 PKGD"))
  assert.equal(
    after.deck.split("\n").filter((line) => line.startsWith("CDIE")).length,
    1,
  )
  assert.match(after.deck, /CPDNDIE0 PDNDIE0 PKGD[01] 1e-9/)
  const assembly = after.evidence.assembly as readonly {
    name: string
    warnings: readonly string[]
  }[]
  assert.equal(
    assembly[0].warnings.some((warning) => warning.includes("Assumed 1e-10 F")),
    false,
  )
  assert.equal(
    assembly[1].warnings.some((warning) => warning.includes("Assumed 1e-10 F")),
    true,
  )
}, 60_000)
