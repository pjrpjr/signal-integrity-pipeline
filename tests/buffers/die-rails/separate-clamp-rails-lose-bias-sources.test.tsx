import { test } from "bun:test"
import assert from "node:assert/strict"
import { convertIbisModelToSpice } from "@tscircuit/ibis-to-spice"
import {
  DIE_RAIL_CAPACITANCE_FARADS,
  dieRailPairs,
  packageRails,
} from "../../../src/buffers"
import { withAssumedDieDecoupling } from "../../../src/buffers/die-rails"
import { source } from "../../fixtures/coupled-package"
import { packageInput, renderPackageModel } from "../../fixtures/package-input"

test("a clamp supply separate from pullup gets its own die capacitor and no ideal bias", async () => {
  const { definition, run } = packageInput(await renderPackageModel(true))
  const { pinMap } = definition
  const result = withAssumedDieDecoupling(
    convertIbisModelToSpice(
      source.replace(
        "[Model] input",
        "V2 VDD2 POWER 0.05 0.5n 0\n[Model] input",
      ),
      {
        ...definition,
        packageDieRails: "package",
        references: {
          A1: { pullup: pinMap.V1, powerClamp: pinMap.V2 },
          B1: { pullup: pinMap.V1, powerClamp: pinMap.V2 },
        },
      },
      run,
    ),
  )
  const rails = packageRails(result.metadata)
  const { pullup, pulldown, powerClamp, groundClamp } = rails.buffers[0].nodes
  assert.notEqual(pullup, powerClamp)
  assert.deepEqual(dieRailPairs(rails), [
    { power: pullup, ground: pulldown },
    { power: powerClamp, ground: groundClamp },
  ])
  assert.ok(!result.source.includes("VDIE"))
  assert.ok(
    result.source.includes(
      `CDIE0 ${pullup} ${pulldown} ${DIE_RAIL_CAPACITANCE_FARADS}`,
    ),
  )
  assert.ok(
    result.source.includes(
      `CDIE1 ${powerClamp} ${groundClamp} ${DIE_RAIL_CAPACITANCE_FARADS}`,
    ),
  )
})
