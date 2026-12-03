import assert from "node:assert/strict"
import { cju } from "@tscircuit/circuit-json-util"
import { Fragment } from "react"
import { type CircuitJson, extractCopperGeometry } from "../../src/board"
import { routeTransitions } from "../../src/simulation"
import {
  barrelCapacitance,
  barrelInductance,
} from "../../src/simulation/route-transitions"
import {
  CopperTrace,
  getCopperGeometryExtractionInput,
} from "../../tests/fixtures/copper-geometry-board"
import { renderCoreBoard } from "../../tests/support/core-render"

const DRILL_MM = 0.1
const PAD_MM = 0.2
const STITCH_MM = 0.65
const PAIR_PITCH_MM = 0.8
const PAIR_STITCH_MM = 2.2
const PORT_MM = 0.42
const TRACE_WIDTH_MM = 0.1

/** Render a six-layer via with ground planes and one return stitch. */
export async function renderOpenEmsViaCoupon({
  antipadMm,
  pair = false,
  routedStitch = false,
}: {
  antipadMm: number
  pair?: boolean
  routedStitch?: boolean
}): Promise<CircuitJson> {
  const positions = [0]
  let stitchMm = STITCH_MM
  if (pair) {
    positions.push(PAIR_PITCH_MM)
    stitchMm = PAIR_STITCH_MM
  }
  const names = ["SIGNAL", "AGGRESSOR"]
  return renderCoreBoard({
    tree: (
      <board
        width={12}
        height={8}
        layers={6}
        thickness={1}
        fabricatorPreset="jlcpcb_standard"
        pcbStyle={{ viaPadDiameter: PAD_MM, viaHoleDiameter: DRILL_MM }}
        routeRemaining={false}
        schematicDisabled
      >
        <net name="GND" isGroundNet />
        <net name="SIGNAL" />
        {pair && <net name="AGGRESSOR" />}
        {positions.map((x, index) => (
          <CopperTrace
            key={x}
            name={`Trace${index}`}
            net={`net.${names[index]}`}
            startX={x}
            startY={-1}
            endX={x}
            endY={1}
            endLayer="bottom"
            width={TRACE_WIDTH_MM}
            points={[
              { x: 0, y: 1 },
              { x: 0, y: 1, via: true, toLayer: "bottom" },
            ]}
          />
        ))}
        {routedStitch ? (
          <CopperTrace
            name="return"
            net="net.GND"
            startX={stitchMm}
            startY={-1}
            endX={stitchMm}
            endY={1}
            endLayer="bottom"
            width={TRACE_WIDTH_MM}
            points={[
              { x: 0, y: 1 },
              { x: 0, y: 1, via: true, toLayer: "bottom" },
            ]}
          />
        ) : (
          <via
            name="return"
            pcbX={stitchMm}
            pcbY={0}
            fromLayer="top"
            toLayer="bottom"
            outerDiameter={PAD_MM}
            holeDiameter={DRILL_MM}
            connectsTo="net.GND"
          />
        )}
        {(["inner1", "inner4"] as const).map((layer) => (
          <Fragment key={layer}>
            <copperpour
              connectsTo="net.GND"
              layer={layer}
              clearance={(antipadMm - PAD_MM) / 2}
              boardEdgeMargin={0.25}
              unbroken
            />
          </Fragment>
        ))}
      </board>
    ),
  })
}

/** Translate fixture evidence and copper to the local openEMS coupon schema. */
async function writeCoupon({
  antipadMm,
  file,
  pair,
}: {
  antipadMm: number
  file: string
  pair: boolean
}): Promise<void> {
  const positions = [0]
  let stitchMm = STITCH_MM
  if (pair) {
    positions.push(PAIR_PITCH_MM)
    stitchMm = PAIR_STITCH_MM
  }
  const circuit = await renderOpenEmsViaCoupon({ antipadMm, pair })
  const db = cju([...circuit])
  const { copperScope } = getCopperGeometryExtractionInput({ circuit })
  const geometry = extractCopperGeometry({ circuit, copperScope })
  const ground = db.source_net.getWhere({ name: "GND" })
  assert(ground)
  const { records } = routeTransitions({
    circuit,
    scope: copperScope,
    geometry,
    endpoint: ({ wire }) => wire.layer,
    groundPort: ground.source_net_id,
  })
  const viaModels = records.filter(({ kind }) => kind === "via")
  const viaModel = viaModels[0]
  assert(viaModels.length === positions.length)
  assert(viaModel?.capacitanceF && viaModel.inductanceH)
  const vias = db.pcb_via.list().map((via) => ({
    xy: [via.x, via.y],
    layers: via.layers,
    pads: ["top", "bottom"],
    pad_mm: via.outer_diameter,
    drill_mm: via.hole_diameter,
  }))
  const dut = db.pcb_via.list().find((via) => via.pcb_via_id === viaModel.id)
  assert(
    dut &&
      dut.x === 0 &&
      dut.y === 0 &&
      vias.length === positions.length + 1 &&
      viaModel.nearestGroundVia,
  )
  const stackup = db.pcb_stackup.list()[0]
  const { copperLayers, relativePermittivity, viaPlatingMm } = geometry.stackup
  assert(relativePermittivity && viaPlatingMm)
  const spanMm = copperLayers.at(-1)!.zMinMm - copperLayers[0].zMinMm
  const padF = (viaModel.padCapacitanceF as number[]).reduce((a, b) => a + b, 0)
  const diameter = dut.hole_diameter + 2 * viaPlatingMm
  assert(typeof viaModel.antipadMm === "number")
  const oldInductanceH =
    barrelInductance({ height: spanMm, diameter }) +
    (viaModel.returnInductanceH as number)
  const ports = [
    ...positions.map((x) => ({
      xy: [x, -PORT_MM],
      signal: "top",
      reference: "inner1",
      landing_xy: [x, 0],
    })),
    ...positions.map((x) => ({
      xy: [x, PORT_MM],
      signal: "bottom",
      reference: "inner4",
      landing_xy: [x, 0],
    })),
  ]
  const copper = [
    ...geometry.pours.map(({ layer, polygon }) => ({ layer, polygon })),
    ...ports.map(({ xy: [x, y], signal: layer }) => {
      const halfWidth = TRACE_WIDTH_MM / 2
      const lo = Math.min(y, 0) - halfWidth
      const hi = Math.max(y, 0) + halfWidth
      return {
        layer,
        polygon: [
          [
            [x - halfWidth, lo],
            [x + halfWidth, lo],
            [x + halfWidth, hi],
            [x - halfWidth, hi],
          ],
        ],
      }
    }),
  ]
  const legacyC = barrelCapacitance({
    height: spanMm,
    antipad: dut.outer_diameter + 0.2,
    diameter,
    er: relativePermittivity,
  })
  const antipadC = barrelCapacitance({
    height: spanMm,
    antipad: viaModel.antipadMm,
    diameter,
    er: relativePermittivity,
  })
  await Bun.write(
    file,
    JSON.stringify({
      stackup,
      bounds: [-0.6, -0.7, stitchMm + 0.5, 0.7],
      mirror_ends: true,
      copper,
      vias,
      ports,
      pipeline: {
        inductance_nh: oldInductanceH * 1e9,
        main_ff: (legacyC + padF) * 1e15,
        return_nh: viaModels.map(
          (via) => (via.returnInductanceH as number) * 1e9,
        ),
        pad_ff: padF * 1e15,
        antipad_ff: (antipadC + padF) * 1e15,
        stamped_ff: (viaModel.capacitanceF + padF) * 1e15,
      },
    }),
  )
}

if (import.meta.main) {
  const [antipad, destination, mode] = Bun.argv.slice(2)
  assert(
    antipad && destination,
    "usage: bun scripts/openems-via/coupon.tsx <antipad-mm> <model.json> [pair]",
  )
  await writeCoupon({
    antipadMm: Number(antipad),
    file: destination,
    pair: mode === "pair",
  })
}
