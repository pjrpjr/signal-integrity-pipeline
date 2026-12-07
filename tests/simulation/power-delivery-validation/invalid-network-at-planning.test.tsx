import { test } from "bun:test"
import assert from "node:assert/strict"
import { type PowerDeliveryNetwork, RoutedPipelineSolver } from "../../../src"
import { BOARD_SUPPLY, DRIVER_CHIP } from "../../fixtures/power-delivery"
import { renderSsnByteLane } from "../../fixtures/ssn-byte-lane"

test("planning diagnoses malformed PDN groups and invalid effective values", async () => {
  const input = await renderSsnByteLane()
  const cases = [
    { network: null, path: "powerDelivery must be a plain object" },
    { network: { supplies: [], chips: {} }, path: "powerDelivery.supplies" },
    {
      network: {
        supplies: { VDD: { ...BOARD_SUPPLY, decouplingCapacitors: [null] } },
        chips: {},
      },
      path: "powerDelivery.supplies.VDD.decouplingCapacitors[0]",
    },
    {
      network: {
        supplies: {
          VDD: {
            ...BOARD_SUPPLY,
            decouplingCapacitors: [
              {
                ...BOARD_SUPPLY.decouplingCapacitors[0],
                capacitanceF: Number.MAX_VALUE,
              },
            ],
          },
        },
        chips: {},
      },
      path: "powerDelivery.supplies.VDD.decouplingCapacitors[0].capacitanceF",
    },
    {
      network: {
        supplies: {},
        chips: {
          TX: {
            ...DRIVER_CHIP,
            balls: { power: Number.MAX_SAFE_INTEGER, ground: 1 },
          },
        },
      },
      path: "powerDelivery.chips.TX.balls.power",
    },
    {
      network: {
        supplies: {},
        chips: {
          TX: {
            ...DRIVER_CHIP,
            via: { ...DRIVER_CHIP.via, inductanceH: Number.MAX_VALUE },
            powerSpreadingInductanceH: Number.MAX_VALUE,
          },
        },
      },
      path: "powerDelivery.chips.TX.powerSpreadingInductanceH",
    },
  ]
  for (const { network, path } of cases) {
    assert.throws(
      () =>
        new RoutedPipelineSolver({
          input: {
            ...input,
            powerDelivery: network as unknown as PowerDeliveryNetwork,
          },
          context: {
            runSolver: async () =>
              assert.fail("invalid PDN reached the solver"),
            progress: () => undefined,
          },
        }),
      (error: Error) => error.message.includes(path),
    )
  }
})
