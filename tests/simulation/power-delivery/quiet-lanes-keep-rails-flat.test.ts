import { test } from "bun:test"
import assert from "node:assert/strict"
import {
  BOARD_POWER_DELIVERY,
  measureDieRailNoise,
} from "../../fixtures/power-delivery"

/** Largest rail movement allowed when no output switches. */
const FLAT_RAIL_VOLTS = 0.5e-3

test("keeps die rails flat behind the board network when no lane switches", async () => {
  const { droopVolts, bounceVolts } = await measureDieRailNoise({
    switchingLaneCount: 0,
    powerDelivery: BOARD_POWER_DELIVERY,
  })
  assert.ok(droopVolts <= FLAT_RAIL_VOLTS, `die power moved ${droopVolts} V`)
  assert.ok(bounceVolts <= FLAT_RAIL_VOLTS, `die ground moved ${bounceVolts} V`)
}, 60_000)
