import { test } from "bun:test"
import assert from "node:assert/strict"
import {
  BOARD_POWER_DELIVERY,
  byteLaneCapture,
  DRIVER_CHIP,
  driverRailNoise,
} from "../../fixtures/power-delivery"

/** A representative coupled ball and two additional balls with no series resistance. */
const POWER_BALL_COUNT = 3

test("a lossless coupled package with parallel power balls has a DC operating point", async () => {
  const capture = await byteLaneCapture({
    coupledRails: true,
    sharedClamp: true,
    powerDelivery: {
      ...BOARD_POWER_DELIVERY,
      chips: {
        TX: { ...DRIVER_CHIP, balls: { power: POWER_BALL_COUNT, ground: 1 } },
      },
    },
  })
  const { droopVolts } = driverRailNoise(capture)
  assert.ok(Number.isFinite(droopVolts) && droopVolts > 0)
}, 60_000)
