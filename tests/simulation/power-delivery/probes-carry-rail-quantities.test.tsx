import { test } from "bun:test"
import assert from "node:assert/strict"
import {
  BOARD_POWER_DELIVERY,
  byteLaneDeck,
  DRIVER_CHIP,
} from "../../fixtures/power-delivery"

test("die rail and current probes name their rail port and quantity for each listed chip", async () => {
  const deck = await byteLaneDeck({
    powerDelivery: {
      ...BOARD_POWER_DELIVERY,
      chips: { TX: DRIVER_CHIP, RX: DRIVER_CHIP },
    },
  })
  const signals = deck.probes.filter(({ quantity }) => quantity === undefined)
  const rails = deck.probes.slice(signals.length)
  // Signal probes come first; every probe has its own column in order.
  assert.deepEqual(
    deck.probes.map(({ column }) => column),
    deck.probes.map((_, index) => index + 1),
  )
  assert.deepEqual(
    rails.map(({ name, quantity, unit }) => [name, quantity, unit]),
    [
      ["PDN_DIE_POWER_0_0", "rail_voltage", "V"],
      ["PDN_DIE_GROUND_0_0", "rail_voltage", "V"],
      ["PDN_DIE_SUPPLY_0_0", "rail_voltage", "V"],
      ["PDN_POWER_CURRENT_0_0", "rail_current", "A"],
      ["PDN_DIE_POWER_1_0", "rail_voltage", "V"],
      ["PDN_DIE_GROUND_1_0", "rail_voltage", "V"],
      ["PDN_DIE_SUPPLY_1_0", "rail_voltage", "V"],
      ["PDN_POWER_CURRENT_1_0", "rail_current", "A"],
    ],
  )
  // Each chip's probes carry its own VDD and GND ports, not another chip's.
  const [
    txPower,
    txGround,
    txSupply,
    txCurrent,
    rxPower,
    rxGround,
    rxSupply,
    rxCurrent,
  ] = rails
  assert.equal(txSupply.referenceNode, txGround.signalNode)
  assert.equal(rxSupply.referenceNode, rxGround.signalNode)
  assert.equal(txCurrent.signalSourceId, txPower.signalSourceId)
  assert.equal(rxCurrent.signalSourceId, rxPower.signalSourceId)
  assert.notEqual(txPower.signalSourceId, rxPower.signalSourceId)
  assert.notEqual(txGround.signalSourceId, rxGround.signalSourceId)
  assert.notEqual(txPower.signalSourceId, txGround.signalSourceId)
}, 60_000)
