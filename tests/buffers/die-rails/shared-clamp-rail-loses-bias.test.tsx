import { test } from "bun:test"
import assert from "node:assert/strict"
import { createNativeSolver } from "../../../src/adapters"
import { packageRails } from "../../../src/buffers"
import { RoutedPipelineSolver } from "../../../src/pipeline"
import { renderSsnByteLane } from "../../fixtures/ssn-byte-lane"

test("a dedicated pin shared by both clamps loses its ideal bias", async () => {
  const pipeline = new RoutedPipelineSolver({
    context: { runSolver: createNativeSolver(), progress: () => undefined },
    input: await renderSsnByteLane({ sharedClamp: true }),
  })
  pipeline.solveUntilStage("ChannelNetworkAssemblySolver")
  const [netlist] = pipeline.stageOutput("ChannelNetlistSolver").value
  for (const model of netlist.models) {
    const rails = packageRails(model.metadata)
    const { pullup, powerClamp, groundClamp } = rails.buffers[0].nodes
    assert.equal(powerClamp, groundClamp)
    assert.notEqual(powerClamp, pullup)
    const clamp = rails.railPins.find(({ dieNode }) => dieNode === powerClamp)
    assert.ok(clamp)
    assert.deepEqual(clamp.roles, ["powerClamp", "groundClamp"])
    assert.ok(clamp.packageElements.some((name) => name.startsWith("LPKG")))
    assert.equal(clamp.dieBiasSource, undefined)
    assert.ok(!model.source.includes("VDIE"))
    assert.ok(
      model.warnings.some((warning) =>
        warning.includes("no ideal die bias sources"),
      ),
    )
  }
})
