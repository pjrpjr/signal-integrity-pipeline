import { test } from "bun:test"
import assert from "node:assert/strict"
import {
  BOARD_POWER_DELIVERY,
  BOARD_SUPPLY,
  byteLaneCapture,
  driverRailNoise,
} from "../../fixtures/power-delivery"

test("board decoupling alone changes the eight-lane peak droop", async () => {
  const without = driverRailNoise(
    await byteLaneCapture({
      powerDelivery: {
        ...BOARD_POWER_DELIVERY,
        supplies: { VDD: { ...BOARD_SUPPLY, decouplingCapacitors: [] } },
      },
    }),
  )
  const withCaps = driverRailNoise(
    await byteLaneCapture({
      powerDelivery: BOARD_POWER_DELIVERY,
    }),
  )
  // Matched circuit and switching pattern. The board caps supply part of the
  // edge current, reducing peak droop by approximately 64 mV in this fixture.
  const improvement = without.droopVolts - withCaps.droopVolts
  assert.ok(Math.abs(improvement - 0.0644) < 0.01, `${improvement} V`)
}, 60_000)
