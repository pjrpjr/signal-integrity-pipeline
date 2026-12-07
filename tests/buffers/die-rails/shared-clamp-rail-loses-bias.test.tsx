import { test } from "bun:test"
import assert from "node:assert/strict"
import { createNativeSolver } from "../../../src/adapters"
import { componentSubcircuit, parseSpiceNetlist } from "../../../src/buffers"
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
    const { elements } = componentSubcircuit(parseSpiceNetlist(model.source))
    const instance = elements.find(({ letter }) => letter === "X")
    assert.ok(instance)
    const clamp = instance.nodes[3]
    assert.equal(clamp, instance.nodes[4])
    assert.notEqual(clamp, instance.nodes[1])
    assert.ok(clamp.startsWith("DIE"))
    assert.ok(!elements.some(({ name }) => name.startsWith("VDIE")))
    assert.ok(
      elements.some(
        ({ name, nodes }) => name.startsWith("VPKG") && nodes[1] === clamp,
      ),
    )
    assert.ok(
      model.warnings.some((warning) =>
        warning.startsWith("Removed ideal die bias"),
      ),
    )
    assert.ok(
      !model.warnings.some((warning) =>
        warning.includes("Die voltage sources bias"),
      ),
    )
  }
})
