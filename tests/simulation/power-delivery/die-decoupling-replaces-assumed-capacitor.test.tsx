import { test } from "bun:test"
import assert from "node:assert/strict"
import { DIE_RAIL_CAPACITANCE_FARADS } from "../../../src/buffers"
import {
  BOARD_POWER_DELIVERY,
  byteLaneCapture,
  byteLaneDeck,
  DRIVER_CHIP,
  driverRailNoise,
} from "../../fixtures/power-delivery"

/** On-die decoupling ten times the assumed die rail capacitor, with 0.1 ohm in series. */
const DIE = { capacitanceF: 1e-9, resistanceOhm: 0.1 }

test("a chip's on-die decoupling replaces the assumed die capacitor and lowers its droop", async () => {
  const withDie = {
    ...BOARD_POWER_DELIVERY,
    chips: { TX: { ...DRIVER_CHIP, die: DIE } },
  }
  const { deck } = await byteLaneDeck({ powerDelivery: withDie })
  // The driver's assumed 100 pF capacitor is replaced; the receiver keeps its own.
  const assumed = deck
    .split("\n")
    .filter((line) => line.endsWith(` ${DIE_RAIL_CAPACITANCE_FARADS}`))
  assert.equal(assumed.length, 1)
  assert.ok(deck.includes(`RPDNDIE0 PKGL9 PDNDIE0 ${DIE.resistanceOhm}`))
  assert.ok(deck.includes(`CPDNDIE0 PDNDIE0 PKGL8 ${DIE.capacitanceF}`))

  const assumedNoise = driverRailNoise(
    await byteLaneCapture({ powerDelivery: BOARD_POWER_DELIVERY }),
  )
  const dieNoise = driverRailNoise(
    await byteLaneCapture({ powerDelivery: withDie }),
  )
  assert.ok(
    dieNoise.droopVolts < assumedNoise.droopVolts,
    `${dieNoise.droopVolts} vs ${assumedNoise.droopVolts}`,
  )
}, 120_000)
