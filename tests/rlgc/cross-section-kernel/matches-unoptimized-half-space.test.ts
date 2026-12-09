import { test } from "bun:test"
import assert from "node:assert/strict"
import atan from "@stdlib/math/base/special/atan/lib/index.js"
import log from "@stdlib/math/base/special/ln/lib/index.js"
import { hypotenuse } from "../../../src/kernel"
import {
  evaluateLogDistanceIntegral,
  evaluateParallelPanelIntegral,
} from "../../../src/rlgc/cross-section-integrals"
import {
  buildHalfSpaceKernelMatrix,
  QUADRATURE_COEFFICIENTS,
  QUADRATURE_NODES,
  QUADRATURE_POINT_COUNT,
} from "../../../src/rlgc/cross-section-kernel"
import { buildRegionPanels } from "../../../src/rlgc/cross-section-mesh"
import { partitionCrossSection } from "../../../src/rlgc/cross-section-regions"
import type { BoundaryPanel } from "../../../src/rlgc/cross-section-types"

/** Direct textbook free-space kernel without axis-aligned fast paths or symmetry reuse. */
function referenceFreeKernel({
  targetPanel,
  sourcePanel,
  isMirrored,
  isNormalField,
}: {
  targetPanel: BoundaryPanel
  sourcePanel: BoundaryPanel
  isMirrored: boolean
  isNormalField: boolean
}): number {
  let tangentZ = sourcePanel.tangentZ
  let sourceZMm = sourcePanel.centerZMm
  if (isMirrored) {
    tangentZ = -tangentZ
    sourceZMm = -sourceZMm
  }
  const dx = targetPanel.centerXMm - sourcePanel.centerXMm
  const dz = targetPanel.centerZMm - sourceZMm
  const isParallel =
    Math.abs(
      targetPanel.tangentX * tangentZ -
        targetPanel.tangentZ * sourcePanel.tangentX,
    ) < 1e-14
  const longerPanelMm = Math.max(targetPanel.lengthMm, sourcePanel.lengthMm)
  const hasComparableLength =
    longerPanelMm < 30 * Math.min(targetPanel.lengthMm, sourcePanel.lengthMm)
  if (
    isParallel &&
    hasComparableLength &&
    hypotenuse(dx, dz) < 3 * longerPanelMm
  ) {
    const u = dx * sourcePanel.tangentX + dz * tangentZ
    const v = -dx * tangentZ + dz * sourcePanel.tangentX
    const h = (targetPanel.lengthMm + sourcePanel.lengthMm) / 2
    const d = (targetPanel.lengthMm - sourcePanel.lengthMm) / 2
    const projection = {
      v,
      tangentX: sourcePanel.tangentX,
      tangentZ,
      isNormalField,
    }
    const high =
      evaluateParallelPanelIntegral({ x: u + h, ...projection }) -
      evaluateParallelPanelIntegral({ x: u + d, ...projection })
    const low = evaluateParallelPanelIntegral({ x: u - d, ...projection })
    const end = evaluateParallelPanelIntegral({ x: u - h, ...projection })
    return (
      (high - low + end) /
      (2 * Math.PI * targetPanel.lengthMm * sourcePanel.lengthMm)
    )
  }
  if (
    !isNormalField &&
    !isMirrored &&
    targetPanel.lengthMm > sourcePanel.lengthMm
  ) {
    return referenceFreeKernel({
      targetPanel: sourcePanel,
      sourcePanel: targetPanel,
      isMirrored: false,
      isNormalField: false,
    })
  }
  const halfSourceLengthMm = sourcePanel.lengthMm / 2
  let result = 0
  for (let pointIndex = 0; pointIndex < QUADRATURE_POINT_COUNT; pointIndex++) {
    const t = QUADRATURE_NODES[pointIndex]
    const coefficient = QUADRATURE_COEFFICIENTS[pointIndex]
    const quadratureDxMm =
      targetPanel.centerXMm +
      (t * targetPanel.tangentX * targetPanel.lengthMm) / 2 -
      sourcePanel.centerXMm
    const quadratureDzMm =
      targetPanel.centerZMm +
      (t * targetPanel.tangentZ * targetPanel.lengthMm) / 2 -
      sourceZMm
    const u = quadratureDxMm * sourcePanel.tangentX + quadratureDzMm * tangentZ
    const v = -quadratureDxMm * tangentZ + quadratureDzMm * sourcePanel.tangentX
    if (!isNormalField) {
      const potential =
        -(
          evaluateLogDistanceIntegral({ x: u + halfSourceLengthMm, y: v }) -
          evaluateLogDistanceIntegral({ x: u - halfSourceLengthMm, y: v })
        ) /
        (2 * Math.PI * sourcePanel.lengthMm)
      result += (potential * coefficient) / 2
      continue
    }
    const along =
      log(
        hypotenuse(u + halfSourceLengthMm, v) /
          hypotenuse(u - halfSourceLengthMm, v),
      ) / sourcePanel.lengthMm
    let across = 0
    const separation = Math.abs(v)
    if (!(separation < 1e-15)) {
      const angle =
        atan((u + halfSourceLengthMm) / separation) -
        atan((u - halfSourceLengthMm) / separation)
      across = (Math.sign(v) * angle) / sourcePanel.lengthMm
    }
    const field =
      (tangentZ * along + sourcePanel.tangentX * across) / (2 * Math.PI)
    result += (field * coefficient) / 2
  }
  return result
}

/** Direct textbook half-space kernel for one panel pair. */
function referenceHalfSpaceKernel({
  targetPanel,
  sourcePanel,
}: {
  targetPanel: BoundaryPanel
  sourcePanel: BoundaryPanel
}): number {
  const isNormalField = targetPanel.conductorIndex < 0
  let direct: number
  if (targetPanel !== sourcePanel) {
    direct = referenceFreeKernel({
      targetPanel,
      sourcePanel,
      isMirrored: false,
      isNormalField,
    })
  } else if (isNormalField) {
    direct = 0
  } else {
    direct = (-log(targetPanel.lengthMm) + 1.5) / (2 * Math.PI)
  }
  return (
    direct -
    referenceFreeKernel({
      targetPanel,
      sourcePanel,
      isMirrored: true,
      isNormalField,
    })
  )
}

test("half-space kernel matrix matches direct unoptimized evaluation bit for bit", () => {
  const [{ region }] = partitionCrossSection({
    planes: [{ zMm: 0 }],
    dielectricLayers: [
      {
        zMm: 0,
        thicknessMm: 0.2,
        relativePermittivity: 4.2,
        lossTangent: 0.02,
      },
      {
        zMm: 0.2,
        thicknessMm: 0.05,
        relativePermittivity: 3.3,
        lossTangent: 0.025,
      },
    ],
    conductors: [
      {
        conductorId: "a",
        xMm: -0.25,
        zMm: 0.2,
        widthMm: 0.18,
        thicknessMm: 0.035,
      },
      {
        conductorId: "b",
        xMm: 0.25,
        zMm: 0.2,
        widthMm: 0.12,
        thicknessMm: 0.035,
      },
    ],
  })
  const panels = buildRegionPanels({
    region,
    panelsPerEdge: 6,
    interfaceExtent: 6,
  })
  panels.push({
    centerXMm: 0.05,
    centerZMm: 0.24,
    tangentX: 0.6,
    tangentZ: 0.8,
    lengthMm: 0.07,
    conductorIndex: -1,
    relativePermittivity: 1,
    lossTangent: 0,
    permittivityContrast: 0.2,
    contrastLossDerivative: 0,
  })
  const actual = buildHalfSpaceKernelMatrix(panels)
  for (let i = 0; i < panels.length; i++) {
    for (let j = 0; j < panels.length; j++) {
      const expected = referenceHalfSpaceKernel({
        targetPanel: panels[i],
        sourcePanel: panels[j],
      })
      assert.ok(
        Object.is(actual[i][j], expected),
        `half-space entry (${i}, ${j}) mismatch: actual=${actual[i][j]} expected=${expected}`,
      )
    }
  }
})
