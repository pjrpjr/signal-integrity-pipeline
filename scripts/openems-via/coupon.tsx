import assert from "node:assert/strict"
import { cju } from "@tscircuit/circuit-json-util"
import { type CircuitJson, extractCopperGeometry } from "../../src/board"
import { routeTransitions } from "../../src/simulation"
import { barrelCapacitance } from "../../src/simulation/route-transitions"
import {
  CopperTrace,
  getCopperGeometryExtractionInput,
} from "../../tests/fixtures/copper-geometry-board"
import { renderCoreBoard } from "../../tests/support/core-render"

const DRILL_MM = 0.1
const PAD_MM = 0.2
const STITCH_MM = 0.65
const PORT_MM = 0.42
const TRACE_WIDTH_MM = 0.1

/** Render a six-layer via with ground planes and one return stitch. */
async function coupon(antipadMm: number): Promise<CircuitJson> {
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
        <CopperTrace
          name="DUT"
          startX={0}
          startY={-1}
          endX={0}
          endY={1}
          endLayer="bottom"
          width={TRACE_WIDTH_MM}
          points={[
            { x: 0, y: 1 },
            { x: 0, y: 1, via: true, toLayer: "bottom" },
          ]}
        />
        <via
          name="return"
          pcbX={STITCH_MM}
          pcbY={0}
          fromLayer="top"
          toLayer="bottom"
          outerDiameter={PAD_MM}
          holeDiameter={DRILL_MM}
          connectsTo="net.GND"
        />
        {(["inner1", "inner4"] as const).map((layer) => (
          <copperpour
            key={layer}
            connectsTo="net.GND"
            layer={layer}
            clearance={(antipadMm - PAD_MM) / 2}
            boardEdgeMargin={0.25}
            unbroken
          />
        ))}
      </board>
    ),
  })
}

/** Translate fixture evidence and copper to the local openEMS coupon schema. */
async function writeCoupon({
  antipadMm,
  file,
}: {
  antipadMm: number
  file: string
}): Promise<void> {
  const circuit = await coupon(antipadMm)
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
  const viaModel = records.find(({ kind }) => kind === "via")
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
      vias.length === 2 &&
      viaModel.nearestGroundVia,
  )
  const stackup = db.pcb_stackup.list()[0]
  const { copperLayers, relativePermittivity, viaPlatingMm } = geometry.stackup
  assert(relativePermittivity && viaPlatingMm)
  const spanMm = copperLayers.at(-1)!.zMinMm - copperLayers[0].zMinMm
  const padF = (viaModel.padCapacitanceF as number[]).reduce((a, b) => a + b, 0)
  const inductanceH =
    viaModel.inductanceH + (viaModel.returnInductanceH as number)
  const ports = [
    {
      xy: [0, -PORT_MM],
      signal: "top",
      reference: "inner1",
      landing_xy: [0, 0],
    },
    {
      xy: [0, PORT_MM],
      signal: "bottom",
      reference: "inner4",
      landing_xy: [0, 0],
    },
  ]
  const copper = [
    ...geometry.pours.map(({ layer, polygon }) => ({ layer, polygon })),
    ...ports.map(({ xy: [, y], signal: layer }) => {
      const halfWidth = TRACE_WIDTH_MM / 2
      const lo = Math.min(y, 0) - halfWidth
      const hi = Math.max(y, 0) + halfWidth
      return {
        layer,
        polygon: [
          [
            [-halfWidth, lo],
            [halfWidth, lo],
            [halfWidth, hi],
            [-halfWidth, hi],
          ],
        ],
      }
    }),
  ]
  const legacyC = barrelCapacitance({
    height: spanMm,
    antipad: dut.outer_diameter + 0.2,
    diameter: dut.hole_diameter + 2 * viaPlatingMm,
    er: relativePermittivity,
  })
  await Bun.write(
    file,
    JSON.stringify({
      stackup,
      bounds: [-0.6, -0.7, 1.15, 0.7],
      copper,
      vias,
      ports,
      pipeline: {
        inductance_nh: inductanceH * 1e9,
        main_ff: (legacyC + padF) * 1e15,
        antipad_ff: (viaModel.capacitanceF + padF) * 1e15,
      },
    }),
  )
}

if (import.meta.main) {
  const [antipad, destination] = Bun.argv.slice(2)
  assert(
    antipad && destination,
    "usage: bun scripts/openems-via/coupon.tsx <antipad-mm> <model.json>",
  )
  await writeCoupon({ antipadMm: Number(antipad), file: destination })
}
