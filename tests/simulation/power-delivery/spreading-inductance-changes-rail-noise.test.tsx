import { test } from "bun:test"
import assert from "node:assert/strict"
import {
  BOARD_POWER_DELIVERY,
  byteLaneCapture,
  DRIVER_CHIP,
  driverRailNoise,
} from "../../fixtures/power-delivery"

test("changing only the return or power spreading inductance changes that rail's noise", async () => {
  const base = driverRailNoise(
    await byteLaneCapture({ powerDelivery: BOARD_POWER_DELIVERY }),
  )
  const returnSpread = driverRailNoise(
    await byteLaneCapture({
      powerDelivery: {
        ...BOARD_POWER_DELIVERY,
        chips: { TX: { ...DRIVER_CHIP, groundSpreadingInductanceH: 0.6e-9 } },
      },
    }),
  )
  const supplySpread = driverRailNoise(
    await byteLaneCapture({
      powerDelivery: {
        ...BOARD_POWER_DELIVERY,
        chips: { TX: { ...DRIVER_CHIP, powerSpreadingInductanceH: 0.6e-9 } },
      },
    }),
  )
  assert.ok(
    returnSpread.bounceVolts > base.bounceVolts + 0.001,
    JSON.stringify({ base, returnSpread }),
  )
  assert.ok(
    supplySpread.droopVolts > base.droopVolts + 0.01,
    JSON.stringify({ base, supplySpread }),
  )
}, 60_000)
