import { test } from "bun:test"
import assert from "node:assert/strict"
import {
  BOARD_POWER_DELIVERY,
  measureDieRailNoise,
} from "../../fixtures/power-delivery"
import { SSN_LANE_COUNT } from "../../fixtures/ssn-byte-lane"

/** Four power and four ground balls share the rail current. */
const PARALLEL_BALL_COUNT = 4

test("parallel power and ground balls lower die droop and ground bounce", async () => {
  const single = await measureDieRailNoise({
    switchingLaneCount: SSN_LANE_COUNT,
    powerDelivery: BOARD_POWER_DELIVERY,
  })
  const parallel = await measureDieRailNoise({
    switchingLaneCount: SSN_LANE_COUNT,
    powerDelivery: {
      ...BOARD_POWER_DELIVERY,
      balls: { power: PARALLEL_BALL_COUNT, ground: PARALLEL_BALL_COUNT },
    },
  })
  assert.ok(
    parallel.droopVolts < single.droopVolts,
    JSON.stringify({ single, parallel }),
  )
  assert.ok(
    parallel.bounceVolts < single.bounceVolts,
    JSON.stringify({ single, parallel }),
  )
}, 60_000)
