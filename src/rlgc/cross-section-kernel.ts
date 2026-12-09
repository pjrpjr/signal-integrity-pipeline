/// <reference path="./stdlib-math.d.ts" />
import atan from "@stdlib/math/base/special/atan/lib/index.js"
import log from "@stdlib/math/base/special/ln/lib/index.js"
import log1p from "@stdlib/math/base/special/log1p/lib/index.js"
import sin from "@stdlib/math/base/special/sin/lib/index.js"
import sinh from "@stdlib/math/base/special/sinh/lib/index.js"
import { hypotenuse } from "../kernel"
import {
  evaluateLogDistanceIntegral,
  evaluateParallelPanelIntegral,
} from "./cross-section-integrals"
import type { BoundaryPanel } from "./cross-section-types"

/** Number of Gauss–Legendre points on each panel. */
export const QUADRATURE_POINT_COUNT = 4

/** Four-point Gauss–Legendre nodes on the interval [-1, 1]. */
export const QUADRATURE_NODES = Float64Array.from([
  -0.8611363115940526, -0.3399810435848563, 0.3399810435848563,
  0.8611363115940526,
])

/** Four-point Gauss–Legendre quadrature coefficients on the interval [-1, 1]. */
export const QUADRATURE_COEFFICIENTS = Float64Array.from([
  0.3478548451374538, 0.6521451548625461, 0.6521451548625461,
  0.3478548451374538,
])

/** Pairwise quadrature coefficient products in target-major order. */
export const QUADRATURE_COEFFICIENT_PRODUCTS = Float64Array.from(
  { length: QUADRATURE_POINT_COUNT * QUADRATURE_POINT_COUNT },
  (_, index) =>
    QUADRATURE_COEFFICIENTS[Math.floor(index / QUADRATURE_POINT_COUNT)] *
    QUADRATURE_COEFFICIENTS[index % QUADRATURE_POINT_COUNT],
)

/** Cross-product tolerance for deciding whether the panel directions are parallel. */
const PARALLEL_TOLERANCE = 1e-14

/** Length ratio and separation limits for the analytic parallel-panel integral. */
const MAX_PARALLEL_LENGTH_RATIO = 30
/** Separation in units of the longer panel length. */
const MAX_PARALLEL_SEPARATION = 3

/** The coplanar limit of the across-panel field is zero. */
const COPLANAR_TOLERANCE = 1e-15

/** Two-plane interactions at greater horizontal separation than this have negligible contribution. */
export const MAX_SEPARATION_IN_PLANE_HEIGHTS = 200

/** Keep the analytic singularity correction within this many combined panel lengths. */
export const NEAR_PANEL_LENGTHS = 2

/** Integrated log singularity across a panel's own length. */
const SELF_LOG_INTEGRAL = 1.5

/** Target and source panels for the kernel interaction. */
interface PanelPair {
  targetPanel: BoundaryPanel
  sourcePanel: BoundaryPanel
}

/** Quadrature terms that depend on only one panel in a bounded plane region. */
export interface PanelQuadraturePoint {
  doubleOffsetXMm: number
  zMm: number
  sine: number
  coefficient: number
}

/** A panel and the samples shared by all its plane-pair interactions. */
export interface SampledPanel {
  panel: BoundaryPanel
  points: PanelQuadraturePoint[]
}

/** Check whether two panels use the analytic parallel-panel double integral. */
function isParallelAnalyticPair({
  targetPanel,
  sourcePanel,
  dx,
  heightGap,
  tangentZ,
}: PanelPair & { dx: number; heightGap: number; tangentZ: number }): boolean {
  const isParallel =
    Math.abs(
      targetPanel.tangentX * tangentZ -
        targetPanel.tangentZ * sourcePanel.tangentX,
    ) < PARALLEL_TOLERANCE
  if (!isParallel) return false
  const longerPanelMm = Math.max(targetPanel.lengthMm, sourcePanel.lengthMm)
  const hasComparableLength =
    longerPanelMm <
    MAX_PARALLEL_LENGTH_RATIO *
      Math.min(targetPanel.lengthMm, sourcePanel.lengthMm)
  return (
    hasComparableLength &&
    hypotenuse(dx, heightGap) < MAX_PARALLEL_SEPARATION * longerPanelMm
  )
}

/** Analytic source integral for horizontal-horizontal normal-field pairs. */
function evaluateHorizontalNormalFreeKernel({
  targetPanel,
  sourcePanel,
  heightGap,
}: PanelPair & { heightGap: number }): number {
  const v = heightGap * sourcePanel.tangentX
  const separation = Math.abs(v)
  if (separation < COPLANAR_TOLERANCE) return 0
  const signV = Math.sign(v)
  const halfSourceLengthMm = sourcePanel.lengthMm / 2
  let result = 0
  for (let pointIndex = 0; pointIndex < QUADRATURE_POINT_COUNT; pointIndex++) {
    const t = QUADRATURE_NODES[pointIndex]
    const coefficient = QUADRATURE_COEFFICIENTS[pointIndex]
    const quadratureDxMm =
      targetPanel.centerXMm +
      (t * targetPanel.tangentX * targetPanel.lengthMm) / 2 -
      sourcePanel.centerXMm
    const u = quadratureDxMm * sourcePanel.tangentX
    const angle =
      atan((u + halfSourceLengthMm) / separation) -
      atan((u - halfSourceLengthMm) / separation)
    const across = (signV * angle) / sourcePanel.lengthMm
    const field = (sourcePanel.tangentX * across) / (2 * Math.PI)
    result += (field * coefficient) / 2
  }
  return result
}

/** Analytic source integral for horizontal-horizontal potential pairs. */
function evaluateHorizontalPotentialFreeKernel({
  targetPanel,
  sourcePanel,
  heightGap,
}: PanelPair & { heightGap: number }): number {
  const v = heightGap * sourcePanel.tangentX
  const separation = Math.abs(v)
  const halfSourceLengthMm = sourcePanel.lengthMm / 2
  const denominator = 2 * Math.PI * sourcePanel.lengthMm
  let result = 0
  for (let pointIndex = 0; pointIndex < QUADRATURE_POINT_COUNT; pointIndex++) {
    const t = QUADRATURE_NODES[pointIndex]
    const quadratureDxMm =
      targetPanel.centerXMm +
      (t * targetPanel.tangentX * targetPanel.lengthMm) / 2 -
      sourcePanel.centerXMm
    const u = quadratureDxMm * sourcePanel.tangentX
    const upperX = u + halfSourceLengthMm
    const lowerX = u - halfSourceLengthMm
    let upperIntegral: number
    let lowerIntegral: number
    if (v === 0) {
      upperIntegral = upperX * log(Math.abs(upperX) || 1) - upperX
      lowerIntegral = lowerX * log(Math.abs(lowerX) || 1) - lowerX
    } else {
      upperIntegral =
        upperX * log(hypotenuse(upperX, v) || 1) -
        upperX +
        separation * atan(upperX / separation)
      lowerIntegral =
        lowerX * log(hypotenuse(lowerX, v) || 1) -
        lowerX +
        separation * atan(lowerX / separation)
    }
    const potential = -(upperIntegral - lowerIntegral) / denominator
    result += (potential * QUADRATURE_COEFFICIENTS[pointIndex]) / 2
  }
  return result
}

/** Analytic source integral, with four-point target averaging, for the free-space logarithmic kernel. */
function evaluateFreeKernel({
  targetPanel,
  sourcePanel,
  isMirrored,
  isNormalField,
}: PanelPair & {
  isMirrored?: boolean
  isNormalField: boolean
}): number {
  let tangentZ = sourcePanel.tangentZ
  let sourceZMm = sourcePanel.centerZMm
  if (isMirrored) {
    tangentZ = -tangentZ
    sourceZMm = -sourceZMm
  }
  const dx = targetPanel.centerXMm - sourcePanel.centerXMm
  const heightGap = targetPanel.centerZMm - sourceZMm
  if (
    isParallelAnalyticPair({
      targetPanel,
      sourcePanel,
      dx,
      heightGap,
      tangentZ,
    })
  ) {
    // Project the center separation onto the source panel tangent and normal.
    const u = dx * sourcePanel.tangentX + heightGap * tangentZ
    const v = -dx * tangentZ + heightGap * sourcePanel.tangentX
    if (isNormalField && tangentZ === 0 && v === 0) return 0
    // The half-sum and half-difference of panel lengths locate the four endpoint pairs.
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
  // For unequal potential panels, average over the shorter panel and integrate the longer panel.
  if (
    !isNormalField &&
    !isMirrored &&
    targetPanel.lengthMm > sourcePanel.lengthMm
  )
    return evaluateFreeKernel({
      targetPanel: sourcePanel,
      sourcePanel: targetPanel,
      isNormalField: false,
    })
  if (tangentZ === 0 && targetPanel.tangentZ === 0) {
    if (isNormalField)
      return evaluateHorizontalNormalFreeKernel({
        targetPanel,
        sourcePanel,
        heightGap,
      })
    return evaluateHorizontalPotentialFreeKernel({
      targetPanel,
      sourcePanel,
      heightGap,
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
    const quadratureHeightGap =
      targetPanel.centerZMm +
      (t * targetPanel.tangentZ * targetPanel.lengthMm) / 2 -
      sourceZMm
    const u =
      quadratureDxMm * sourcePanel.tangentX + quadratureHeightGap * tangentZ
    const v =
      -quadratureDxMm * tangentZ + quadratureHeightGap * sourcePanel.tangentX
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
    let alongTerm = 0
    if (tangentZ !== 0) {
      const along =
        log(
          hypotenuse(u + halfSourceLengthMm, v) /
            hypotenuse(u - halfSourceLengthMm, v),
        ) / sourcePanel.lengthMm
      alongTerm = tangentZ * along
    }
    let acrossTerm = 0
    if (sourcePanel.tangentX !== 0) {
      const separation = Math.abs(v)
      if (!(separation < COPLANAR_TOLERANCE)) {
        const angle =
          atan((u + halfSourceLengthMm) / separation) -
          atan((u - halfSourceLengthMm) / separation)
        const across = (Math.sign(v) * angle) / sourcePanel.lengthMm
        acrossTerm = sourcePanel.tangentX * across
      }
    }
    const field = (alongTerm + acrossTerm) / (2 * Math.PI)
    result += (field * coefficient) / 2
  }
  return result
}

/** Integrated free-space interaction before applying grounded-plane images. */
export function evaluateDirectKernel({
  targetPanel,
  sourcePanel,
  isNormalField,
}: PanelPair & { isNormalField: boolean }): number {
  if (targetPanel !== sourcePanel)
    return evaluateFreeKernel({ targetPanel, sourcePanel, isNormalField })
  if (isNormalField) return 0
  return (-log(targetPanel.lengthMm) + SELF_LOG_INTEGRAL) / (2 * Math.PI)
}

/** Grounded half-space Green function with an analytic logarithmic singularity. */
export function evaluateHalfSpaceKernel({
  targetPanel,
  sourcePanel,
}: PanelPair): number {
  const isNormalField = targetPanel.conductorIndex < 0
  return (
    evaluateDirectKernel({ targetPanel, sourcePanel, isNormalField }) -
    evaluateFreeKernel({
      targetPanel,
      sourcePanel,
      isMirrored: true,
      isNormalField,
    })
  )
}

/** Assemble the full half-space boundary kernel matrix, reusing symmetric unequal-length direct pairs. */
export function buildHalfSpaceKernelMatrix(
  panels: BoundaryPanel[],
): Float64Array[] {
  const count = panels.length
  const matrix = Array.from({ length: count }, () => new Float64Array(count))
  for (let i = 0; i < count; i++) {
    const firstPanel = panels[i]
    const isNormalFirst = firstPanel.conductorIndex < 0
    matrix[i][i] = evaluateHalfSpaceKernel({
      targetPanel: firstPanel,
      sourcePanel: firstPanel,
    })
    for (let j = i + 1; j < count; j++) {
      const secondPanel = panels[j]
      const isNormalSecond = secondPanel.conductorIndex < 0
      const canShareDirect =
        !isNormalFirst &&
        !isNormalSecond &&
        firstPanel.lengthMm !== secondPanel.lengthMm &&
        !isParallelAnalyticPair({
          targetPanel: firstPanel,
          sourcePanel: secondPanel,
          dx: firstPanel.centerXMm - secondPanel.centerXMm,
          heightGap: firstPanel.centerZMm - secondPanel.centerZMm,
          tangentZ: secondPanel.tangentZ,
        })
      if (canShareDirect) {
        const direct = evaluateDirectKernel({
          targetPanel: firstPanel,
          sourcePanel: secondPanel,
          isNormalField: false,
        })
        matrix[i][j] =
          direct -
          evaluateFreeKernel({
            targetPanel: firstPanel,
            sourcePanel: secondPanel,
            isMirrored: true,
            isNormalField: false,
          })
        matrix[j][i] =
          direct -
          evaluateFreeKernel({
            targetPanel: secondPanel,
            sourcePanel: firstPanel,
            isMirrored: true,
            isNormalField: false,
          })
        continue
      }
      matrix[i][j] = evaluateHalfSpaceKernel({
        targetPanel: firstPanel,
        sourcePanel: secondPanel,
      })
      matrix[j][i] = evaluateHalfSpaceKernel({
        targetPanel: secondPanel,
        sourcePanel: firstPanel,
      })
    }
  }
  return matrix
}

/** Precompute quadrature samples for one panel in a bounded plane region. */
export function samplePlanePairPanel({
  panel,
  planeSpacingMm,
}: {
  panel: BoundaryPanel
  planeSpacingMm: number
}): SampledPanel {
  const points: PanelQuadraturePoint[] = []
  for (let pointIndex = 0; pointIndex < QUADRATURE_POINT_COUNT; pointIndex++) {
    const t = QUADRATURE_NODES[pointIndex]
    const zMm = panel.centerZMm + (t * panel.tangentZ * panel.lengthMm) / 2
    points.push({
      doubleOffsetXMm: t * panel.tangentX * panel.lengthMm,
      zMm,
      sine: sin((Math.PI * zMm) / planeSpacingMm),
      coefficient: QUADRATURE_COEFFICIENTS[pointIndex],
    })
  }
  return { panel, points }
}

/** Integrate the exact bounded plane-pair Green function for one panel pair, analytically near its singularity. */
export function evaluatePlanePairKernel({
  target,
  source,
  planeSpacingMm,
}: {
  target: SampledPanel
  source: SampledPanel
  planeSpacingMm: number
}): number {
  const targetPanel = target.panel
  const sourcePanel = source.panel
  const isNormalField = targetPanel.conductorIndex < 0
  const centerDx = targetPanel.centerXMm - sourcePanel.centerXMm
  const horizontalGap =
    Math.abs(centerDx) - (targetPanel.lengthMm + sourcePanel.lengthMm) / 2
  if (horizontalGap > MAX_SEPARATION_IN_PLANE_HEIGHTS * planeSpacingMm) return 0
  const isNear =
    hypotenuse(centerDx, targetPanel.centerZMm - sourcePanel.centerZMm) <
    NEAR_PANEL_LENGTHS * (targetPanel.lengthMm + sourcePanel.lengthMm)
  let result = 0
  if (isNear)
    result = evaluateDirectKernel({ targetPanel, sourcePanel, isNormalField })
  for (const targetPoint of target.points) {
    const { zMm: za, coefficient: wa } = targetPoint
    for (const sourcePoint of source.points) {
      const { zMm: zb, coefficient: wb } = sourcePoint
      const dx =
        centerDx +
        (targetPoint.doubleOffsetXMm - sourcePoint.doubleOffsetXMm) / 2
      const heightGap = za - zb
      // Scale the horizontal separation and direct and reflected vertical separations by pi / plane spacing.
      const u = (Math.PI * dx) / planeSpacingMm
      const v = (Math.PI * heightGap) / planeSpacingMm
      const s = (Math.PI * (za + zb)) / planeSpacingMm
      // Double quadrature points can be much farther apart than the nearest panel edges.
      const horizontalSeparation = Math.abs(dx) / planeSpacingMm
      if (horizontalSeparation > MAX_SEPARATION_IN_PLANE_HEIGHTS) {
        if (isNear && isNormalField)
          result -=
            (wa * wb * heightGap) /
            (8 * Math.PI * (dx * dx + heightGap * heightGap))
        if (isNear && !isNormalField)
          result += (wa * wb * log(hypotenuse(dx, heightGap))) / (8 * Math.PI)
        continue
      }
      const denominator = 2 * (sinh(u / 2) ** 2 + sin(v / 2) ** 2)
      const sineProduct = 2 * targetPoint.sine * sourcePoint.sine
      const numerator = denominator + sineProduct
      const isZeroSeparation = dx === 0 && heightGap === 0
      if (isZeroSeparation) {
        if (isNormalField)
          result -= (wa * wb * sin(s)) / (16 * planeSpacingMm * numerator)
        if (!isNormalField)
          result +=
            (wa * wb * log(numerator * 2 * (planeSpacingMm / Math.PI) ** 2)) /
            (16 * Math.PI)
        continue
      }
      if (isNormalField) {
        let field =
          (sin(v) / denominator - sin(s) / numerator) / (4 * planeSpacingMm)
        if (isNear)
          field -= heightGap / (2 * Math.PI * (dx * dx + heightGap * heightGap))
        result += (wa * wb * field) / 4
        continue
      }
      let potential = log1p(sineProduct / denominator) / (4 * Math.PI)
      if (isNear) potential += log(hypotenuse(dx, heightGap)) / (2 * Math.PI)
      result += (wa * wb * potential) / 4
    }
  }
  return result
}
