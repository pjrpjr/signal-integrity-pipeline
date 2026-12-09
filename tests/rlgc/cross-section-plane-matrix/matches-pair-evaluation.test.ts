import { test } from "bun:test"
import assert from "node:assert/strict"
import {
  evaluatePlanePairKernel,
  samplePlanePairPanel,
} from "../../../src/rlgc/cross-section-kernel"
import { buildRegionPanels } from "../../../src/rlgc/cross-section-mesh"
import { buildKernelMatrix } from "../../../src/rlgc/cross-section-plane-matrix"
import { partitionCrossSection } from "../../../src/rlgc/cross-section-regions"
import type { BoundaryPanel } from "../../../src/rlgc/cross-section-types"

/** Create a boundary panel with default material properties for kernel equivalence checks. */
function makePanel(
  fields: Pick<
    BoundaryPanel,
    | "centerXMm"
    | "centerZMm"
    | "tangentX"
    | "tangentZ"
    | "lengthMm"
    | "conductorIndex"
  >,
): BoundaryPanel {
  return {
    ...fields,
    relativePermittivity: 4,
    lossTangent: 0.02,
    permittivityContrast: 0.25,
    contrastLossDerivative: 0.01,
  }
}

/** Verify every entry of the matrix matches direct pair-by-pair evaluation bit for bit. */
function assertBitExactPlaneMatrix({
  panels,
  planeSpacingMm,
}: {
  panels: BoundaryPanel[]
  planeSpacingMm: number
}): void {
  const actual = buildKernelMatrix({ panels, planeSpacingMm })
  const samples = panels.map((panel) =>
    samplePlanePairPanel({ panel, planeSpacingMm }),
  )
  assert.equal(actual.length, panels.length)
  for (let i = 0; i < panels.length; i++) {
    assert.equal(actual[i].length, panels.length)
    for (let j = 0; j < panels.length; j++) {
      const expected = evaluatePlanePairKernel({
        target: samples[i],
        source: samples[j],
        planeSpacingMm,
      })
      assert.ok(
        Object.is(actual[i][j], expected),
        `entry (${i}, ${j}) mismatch: actual=${actual[i][j]} expected=${expected}`,
      )
    }
  }
}

test("grouped two-plane kernel matrix matches direct pair evaluation bit for bit", () => {
  const planeSpacingMm = 0.6
  const syntheticPanels: BoundaryPanel[] = [
    // Shared horizontal X-group across conductor (+1 and -1) and multiple dielectric heights.
    makePanel({
      centerXMm: 0,
      centerZMm: 0.2,
      tangentX: 1,
      tangentZ: 0,
      lengthMm: 0.12,
      conductorIndex: 0,
    }),
    makePanel({
      centerXMm: 0,
      centerZMm: 0.235,
      tangentX: -1,
      tangentZ: 0,
      lengthMm: 0.12,
      conductorIndex: 0,
    }),
    makePanel({
      centerXMm: 0,
      centerZMm: 0.35,
      tangentX: 1,
      tangentZ: 0,
      lengthMm: 0.12,
      conductorIndex: -1,
    }),
    makePanel({
      centerXMm: 0,
      centerZMm: 0.45,
      tangentX: 1,
      tangentZ: 0,
      lengthMm: 0.12,
      conductorIndex: -1,
    }),
    // Second horizontal X-group with coplanar dielectric height and reversed dielectric tangent.
    makePanel({
      centerXMm: 0.3,
      centerZMm: 0.35,
      tangentX: 1,
      tangentZ: 0,
      lengthMm: 0.18,
      conductorIndex: -1,
    }),
    makePanel({
      centerXMm: 0.3,
      centerZMm: 0.45,
      tangentX: -1,
      tangentZ: 0,
      lengthMm: 0.18,
      conductorIndex: -1,
    }),
    makePanel({
      centerXMm: 0.3,
      centerZMm: 0.2,
      tangentX: -1,
      tangentZ: 0,
      lengthMm: 0.18,
      conductorIndex: 1,
    }),
    // Vertical conductor panels (+1 and -1) sharing X and Z groups, plus a vertical dielectric panel.
    makePanel({
      centerXMm: 0.06,
      centerZMm: 0.2175,
      tangentX: 0,
      tangentZ: 1,
      lengthMm: 0.035,
      conductorIndex: 0,
    }),
    makePanel({
      centerXMm: -0.06,
      centerZMm: 0.2175,
      tangentX: 0,
      tangentZ: -1,
      lengthMm: 0.035,
      conductorIndex: 0,
    }),
    makePanel({
      centerXMm: 0.06,
      centerZMm: 0.4,
      tangentX: 0,
      tangentZ: 1,
      lengthMm: 0.05,
      conductorIndex: -1,
    }),
    // Oblique conductor and dielectric panels exercising the general fallback.
    makePanel({
      centerXMm: -0.25,
      centerZMm: 0.3,
      tangentX: 0.6,
      tangentZ: 0.8,
      lengthMm: 0.1,
      conductorIndex: 1,
    }),
    makePanel({
      centerXMm: 0.5,
      centerZMm: 0.28,
      tangentX: -0.8,
      tangentZ: 0.6,
      lengthMm: 0.08,
      conductorIndex: -1,
    }),
    // Wide panel whose quadrature points exceed 200 plane heights while remaining near another panel.
    makePanel({
      centerXMm: 95,
      centerZMm: 0.25,
      tangentX: 1,
      tangentZ: 0,
      lengthMm: 140,
      conductorIndex: 0,
    }),
    makePanel({
      centerXMm: 95,
      centerZMm: 0.45,
      tangentX: 1,
      tangentZ: 0,
      lengthMm: 140,
      conductorIndex: -1,
    }),
    // Panel beyond the 200 plane-height horizontal gap cutoff.
    makePanel({
      centerXMm: 500,
      centerZMm: 0.3,
      tangentX: 1,
      tangentZ: 0,
      lengthMm: 0.1,
      conductorIndex: -1,
    }),
  ]
  assertBitExactPlaneMatrix({ panels: syntheticPanels, planeSpacingMm })

  const [{ region }] = partitionCrossSection({
    planes: [{ zMm: 0 }, { zMm: 0.6 }],
    dielectricLayers: [
      {
        zMm: 0,
        thicknessMm: 0.22,
        relativePermittivity: 3.6,
        lossTangent: 0.01,
      },
      {
        zMm: 0.22,
        thicknessMm: 0.16,
        relativePermittivity: 4.5,
        lossTangent: 0.025,
      },
      {
        zMm: 0.38,
        thicknessMm: 0.22,
        relativePermittivity: 3.8,
        lossTangent: 0.015,
      },
    ],
    conductors: [
      {
        conductorId: "a",
        xMm: -0.2,
        zMm: 0.28,
        widthMm: 0.16,
        thicknessMm: 0.035,
      },
      {
        conductorId: "b",
        xMm: 0.2,
        zMm: 0.28,
        widthMm: 0.16,
        thicknessMm: 0.035,
      },
    ],
  })
  const meshedPanels = buildRegionPanels({
    region,
    panelsPerEdge: 6,
    interfaceExtent: 6,
  })
  assertBitExactPlaneMatrix({
    panels: meshedPanels,
    planeSpacingMm: region.planeSpacingMm,
  })
})
