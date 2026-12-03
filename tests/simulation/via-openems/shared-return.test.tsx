import { expect, test } from "bun:test"
import assert from "node:assert/strict"
import { cju } from "@tscircuit/circuit-json-util"
import { renderOpenEmsViaCoupon } from "../../../scripts/openems-via/coupon"
import { extractCopperGeometry } from "../../../src/board"
import { routeTransitions } from "../../../src/simulation"
import { getCopperGeometryExtractionInput } from "../../fixtures/copper-geometry-board"

test("stamps the field-backed values and couples vias sharing the reference stitch", async () => {
  const circuit = await renderOpenEmsViaCoupon({
    antipadMm: 0.54,
    pair: true,
    routedStitch: true,
  })
  const { copperScope } = getCopperGeometryExtractionInput({ circuit })
  const geometry = extractCopperGeometry({ circuit, copperScope })
  const db = cju([...circuit])
  const ground = db.source_net.getWhere({ name: "GND" })
  const stitch = db.pcb_via.list().find((via) => via.x === 2.2)
  assert(ground && stitch?.pcb_trace_id && !stitch.source_trace_id)
  const { lines, records } = routeTransitions({
    circuit,
    scope: copperScope,
    geometry,
    endpoint: ({ wire }) => wire.layer,
    groundPort: ground.source_net_id,
  })
  const vias = records.filter(({ kind }) => kind === "via")
  expect(vias).toHaveLength(2)
  expect(vias[0].calibration).toBe("openEMS six-layer through via")
  expect(vias[1].calibration).toBe("openEMS six-layer through via")
  expect(vias.map((via) => via.nearestGroundVia)).toEqual([
    stitch.pcb_via_id,
    stitch.pcb_via_id,
  ])
  expect(vias[0].capacitanceF! * 1e15).toBeGreaterThan(115)
  expect(vias[0].capacitanceF! * 1e15).toBeLessThan(145)
  const series = lines.filter((line) => line.startsWith("LVT"))
  const mutual = lines.filter((line) => line.startsWith("KVT"))
  expect(series).toHaveLength(2)
  expect(mutual).toHaveLength(1)
  const coefficient = Number(mutual[0].split(" ").at(-1))
  const [first, second] = series.map((line) => Number(line.split(" ").at(-1)))
  const mutualNh = coefficient * Math.sqrt(first * second) * 1e9
  expect(mutualNh).toBeCloseTo(0.27, 1)
})
