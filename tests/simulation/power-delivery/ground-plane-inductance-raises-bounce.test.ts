import { test } from "bun:test"
import assert from "node:assert/strict"
import {
  BOARD_POWER_DELIVERY,
  measureDieRailNoise,
} from "../../fixtures/power-delivery"
import { SSN_LANE_COUNT } from "../../fixtures/ssn-byte-lane"

/** Non-zero ground-plane spreading inductance added behind the ground ball via. */
const GROUND_PLANE_INDUCTANCE_H = 0.5e-9

test("ground-plane spreading inductance raises die ground bounce", async () => {
  const idealGround = await measureDieRailNoise({
    switchingLaneCount: SSN_LANE_COUNT,
    powerDelivery: BOARD_POWER_DELIVERY,
  })
  const impedanceGround = await measureDieRailNoise({
    switchingLaneCount: SSN_LANE_COUNT,
    powerDelivery: {
      ...BOARD_POWER_DELIVERY,
      plane: {
        ...BOARD_POWER_DELIVERY.plane,
        groundSpreadingInductanceH: GROUND_PLANE_INDUCTANCE_H,
      },
    },
  })
  assert.ok(
    impedanceGround.bounceVolts > idealGround.bounceVolts,
    JSON.stringify({ idealGround, impedanceGround }),
  )
}, 60_000)
