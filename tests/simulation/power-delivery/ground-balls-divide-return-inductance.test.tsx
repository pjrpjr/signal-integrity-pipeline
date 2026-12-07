import { test } from "bun:test"
import assert from "node:assert/strict"
import {
  BOARD_POWER_DELIVERY,
  byteLaneCapture,
  byteLaneDeck,
  DRIVER_CHIP,
  driverRailNoise,
} from "../../fixtures/power-delivery"

test("two return balls halve the via inductance and reduce switching ground bounce", async () => {
  const twoBalls = {
    ...BOARD_POWER_DELIVERY,
    chips: { TX: { ...DRIVER_CHIP, balls: { power: 1, ground: 2 } } },
  }
  const { deck } = await byteLaneDeck({ powerDelivery: twoBalls })
  const lines = deck.split("\n")
  assert.equal(
    lines.find((line) => line.startsWith("LPDN0G0 ")),
    `LPDN0G0 PDN0G0R PDNBALL0G0 ${DRIVER_CHIP.via.inductanceH / 2}`,
  )
  const packageInductances = lines
    .filter((line) => line.startsWith("LPKG8 "))
    .map((line) => Number(line.split(" ").at(-1)))
  // The converter reduces two parallel TX balls to one branch. RX has one ball.
  assert.deepEqual(packageInductances, [2.5e-10, 5e-10])
  const base = driverRailNoise(
    await byteLaneCapture({ powerDelivery: BOARD_POWER_DELIVERY }),
  )
  const parallel = driverRailNoise(
    await byteLaneCapture({ powerDelivery: twoBalls }),
  )
  assert.ok(
    parallel.bounceVolts < base.bounceVolts - 0.01,
    JSON.stringify({ base, parallel }),
  )
}, 60_000)
