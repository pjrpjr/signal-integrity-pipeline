import { test } from "bun:test"
import assert from "node:assert/strict"
import {
  BOARD_POWER_DELIVERY,
  BOARD_SUPPLY,
  byteLaneDeck,
  DRIVER_CHIP,
} from "../../fixtures/power-delivery"

test("chip and supply names that the board does not have fail with their field", async () => {
  await assert.rejects(
    byteLaneDeck({
      powerDelivery: { ...BOARD_POWER_DELIVERY, chips: { U9: DRIVER_CHIP } },
    }),
    {
      code: "electrical_input",
      message: /powerDelivery\.chips\.U9: no IBIS model belongs to this chip/,
    },
  )
  await assert.rejects(
    byteLaneDeck({
      powerDelivery: { supplies: { VDDQ: BOARD_SUPPLY }, chips: {} },
    }),
    {
      code: "electrical_input",
      message: /powerDelivery\.supplies\.VDDQ: no board net with this name/,
    },
  )
}, 60_000)
