import { test } from "bun:test"
import assert from "node:assert/strict"
import { RoutedPipelineSolver } from "../../../src/pipeline"
import { BOARD_POWER_DELIVERY } from "../../fixtures/power-delivery"
import { renderSsnByteLane } from "../../fixtures/ssn-byte-lane"

test("rejects a power-delivery network with a zero via count", async () => {
  const pipeline = new RoutedPipelineSolver({
    input: {
      ...(await renderSsnByteLane()),
      powerDelivery: {
        ...BOARD_POWER_DELIVERY,
        via: { ...BOARD_POWER_DELIVERY.via, count: 0 },
      },
    },
    context: {
      runSolver: async () => assert.fail("must fail before ngspice"),
      progress: () => undefined,
    },
  })
  assert.throws(
    () => pipeline.solveUntilStage("ChannelTransientAnalysisSolver"),
    (error: Error) => error.message.includes("Power delivery network values"),
  )
})
