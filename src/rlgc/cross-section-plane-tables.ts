/// <reference path="./stdlib-math.d.ts" />
import log from "@stdlib/math/base/special/ln/lib/index.js"
import log1p from "@stdlib/math/base/special/log1p/lib/index.js"
import sin from "@stdlib/math/base/special/sin/lib/index.js"
import { hypotenuse } from "../kernel"
import {
  QUADRATURE_NODES,
  QUADRATURE_POINT_COUNT,
} from "./cross-section-kernel"
import type { BoundaryPanel } from "./cross-section-types"

/** Number of quadrature point pairs per panel interaction. */
export const QUADRATURE_PAIR_COUNT =
  QUADRATURE_POINT_COUNT * QUADRATURE_POINT_COUNT

/** Last index along one four-point quadrature axis. */
export const LAST_QUADRATURE_INDEX = QUADRATURE_POINT_COUNT - 1

/** One horizontal panel grouped by its shared horizontal center and length. */
export interface HorizontalPanelEntry {
  panelIndex: number
  heightIndex: number
  isNormalField: boolean
  isNegativeTangent: boolean
}

/** Horizontal panels sharing identical horizontal center and panel length. */
export interface HorizontalPanelGroup {
  centerXMm: number
  lengthMm: number
  doubleOffsetXMm: Float64Array
  entries: HorizontalPanelEntry[]
}

/** One vertical panel grouped by its shared horizontal coordinate. */
export interface VerticalPanelEntry {
  panelIndex: number
  verticalHeightIndex: number
  lengthMm: number
  centerZMm: number
  isNormalField: boolean
  isNegativeTangent: boolean
}

/** Vertical panels sharing an identical horizontal coordinate. */
export interface VerticalPanelGroup {
  centerXMm: number
  entries: VerticalPanelEntry[]
}

/** Vertical panels sharing identical vertical center and panel length. */
export interface VerticalHeightGroup {
  zMm: Float64Array
  sine: Float64Array
}

/** Axis-aligned panel groups and oblique fallback indices for one bounded plane region. */
export interface GroupedPlanePanels {
  horizontalHeightsMm: number[]
  horizontalSines: number[]
  horizontalGroups: HorizontalPanelGroup[]
  verticalHeightGroups: VerticalHeightGroup[]
  verticalGroups: VerticalPanelGroup[]
  obliqueIndices: number[]
}

/** Precomputed vertical plane-pair Green function terms indexed by height group pairs. */
export interface VerticalPairTable {
  heightGap: Float64Array
  sineHalfFactor: Float64Array
  sineSeparation: Float64Array
  sineSum: Float64Array
  sineProduct: Float64Array
  step: number
}

/** Reusable buffers for one bounded plane-pair matrix build without per-pair allocation. */
export interface PlaneKernelBuffers {
  pairGapBuffer: Float64Array
  pairHorizontalFactor: Float64Array
  pairFarState: Uint8Array
  lineGapBuffer: Float64Array
  lineHorizontalFactor: Float64Array
  lineFarState: Uint8Array
  transposeTerms: Float64Array
}

/** Precomputed scalar constants derived from the plane spacing. */
export interface PlaneSpacingScale {
  planeSpacingMm: number
  fieldScaleMm: number
  zeroSeparationFieldScaleMm: number
  zeroSeparationLogScale: number
  maxHorizontalGapMm: number
}

/** Group panels by axis alignment so shared horizontal and vertical kernel terms compute once. */
export function groupPlanePanels({
  panels,
  planeSpacingMm,
}: {
  panels: BoundaryPanel[]
  planeSpacingMm: number
}): GroupedPlanePanels {
  const horizontalHeightMap = new Map<number, number>()
  const horizontalHeightsMm: number[] = []
  const horizontalSines: number[] = []
  const horizontalGroupMap = new Map<string, number>()
  const horizontalGroups: HorizontalPanelGroup[] = []
  const verticalHeightMap = new Map<string, number>()
  const verticalHeightGroups: VerticalHeightGroup[] = []
  const verticalGroupMap = new Map<number, number>()
  const verticalGroups: VerticalPanelGroup[] = []
  const obliqueIndices: number[] = []

  for (let i = 0; i < panels.length; i++) {
    const panel = panels[i]
    const isNormalField = panel.conductorIndex < 0
    if (
      panel.tangentZ === 0 &&
      (panel.tangentX === 1 || panel.tangentX === -1)
    ) {
      let heightIndex = horizontalHeightMap.get(panel.centerZMm)
      if (heightIndex === undefined) {
        heightIndex = horizontalHeightsMm.length
        horizontalHeightMap.set(panel.centerZMm, heightIndex)
        horizontalHeightsMm.push(panel.centerZMm)
        horizontalSines.push(sin((Math.PI * panel.centerZMm) / planeSpacingMm))
      }
      const key = `${panel.centerXMm}|${panel.lengthMm}`
      let groupIndex = horizontalGroupMap.get(key)
      if (groupIndex === undefined) {
        groupIndex = horizontalGroups.length
        horizontalGroupMap.set(key, groupIndex)
        const doubleOffsetXMm = new Float64Array(QUADRATURE_POINT_COUNT)
        for (
          let pointIndex = 0;
          pointIndex < QUADRATURE_POINT_COUNT;
          pointIndex++
        )
          doubleOffsetXMm[pointIndex] =
            QUADRATURE_NODES[pointIndex] * panel.lengthMm
        horizontalGroups.push({
          centerXMm: panel.centerXMm,
          lengthMm: panel.lengthMm,
          doubleOffsetXMm,
          entries: [],
        })
      }
      horizontalGroups[groupIndex].entries.push({
        panelIndex: i,
        heightIndex,
        isNormalField,
        isNegativeTangent: panel.tangentX < 0,
      })
      continue
    }
    if (
      panel.tangentX === 0 &&
      (panel.tangentZ === 1 || panel.tangentZ === -1)
    ) {
      const heightKey = `${panel.centerZMm}|${panel.lengthMm}`
      let verticalHeightIndex = verticalHeightMap.get(heightKey)
      if (verticalHeightIndex === undefined) {
        verticalHeightIndex = verticalHeightGroups.length
        verticalHeightMap.set(heightKey, verticalHeightIndex)
        const zMm = new Float64Array(QUADRATURE_POINT_COUNT)
        const sine = new Float64Array(QUADRATURE_POINT_COUNT)
        for (
          let pointIndex = 0;
          pointIndex < QUADRATURE_POINT_COUNT;
          pointIndex++
        ) {
          const z =
            panel.centerZMm +
            (QUADRATURE_NODES[pointIndex] * panel.lengthMm) / 2
          zMm[pointIndex] = z
          sine[pointIndex] = sin((Math.PI * z) / planeSpacingMm)
        }
        verticalHeightGroups.push({ zMm, sine })
      }
      let groupIndex = verticalGroupMap.get(panel.centerXMm)
      if (groupIndex === undefined) {
        groupIndex = verticalGroups.length
        verticalGroupMap.set(panel.centerXMm, groupIndex)
        verticalGroups.push({ centerXMm: panel.centerXMm, entries: [] })
      }
      verticalGroups[groupIndex].entries.push({
        panelIndex: i,
        verticalHeightIndex,
        lengthMm: panel.lengthMm,
        centerZMm: panel.centerZMm,
        isNormalField,
        isNegativeTangent: panel.tangentZ < 0,
      })
      continue
    }
    obliqueIndices.push(i)
  }

  return {
    horizontalHeightsMm,
    horizontalSines,
    horizontalGroups,
    verticalHeightGroups,
    verticalGroups,
    obliqueIndices,
  }
}

/** Precompute all horizontal-horizontal vertical sine terms across distinct panel heights. */
export function buildHorizontalHeightTable({
  heightsMm,
  sines,
  planeSpacingMm,
}: {
  heightsMm: number[]
  sines: number[]
  planeSpacingMm: number
}): VerticalPairTable {
  const count = heightsMm.length
  const total = count * count
  const heightGap = new Float64Array(total)
  const sineHalfFactor = new Float64Array(total)
  const sineSeparation = new Float64Array(total)
  const sineSum = new Float64Array(total)
  const sineProduct = new Float64Array(total)
  for (let first = 0; first < count; first++) {
    const za = heightsMm[first]
    const firstSine = sines[first]
    for (let second = 0; second < count; second++) {
      const zb = heightsMm[second]
      const index = first * count + second
      const gap = za - zb
      const v = (Math.PI * gap) / planeSpacingMm
      const s = (Math.PI * (za + zb)) / planeSpacingMm
      heightGap[index] = gap
      sineHalfFactor[index] = sin(v / 2) ** 2
      sineSeparation[index] = sin(v)
      sineSum[index] = sin(s)
      sineProduct[index] = 2 * firstSine * sines[second]
    }
  }
  return {
    heightGap,
    sineHalfFactor,
    sineSeparation,
    sineSum,
    sineProduct,
    step: count,
  }
}

/** Precompute all horizontal-vertical vertical sine terms across height groups. */
export function buildHorizontalVerticalHeightTable({
  horizontalHeightsMm,
  horizontalSines,
  verticalHeightGroups,
  planeSpacingMm,
}: {
  horizontalHeightsMm: number[]
  horizontalSines: number[]
  verticalHeightGroups: VerticalHeightGroup[]
  planeSpacingMm: number
}): VerticalPairTable {
  const horizontalCount = horizontalHeightsMm.length
  const verticalCount = verticalHeightGroups.length
  const step = verticalCount * QUADRATURE_POINT_COUNT
  const total = horizontalCount * step
  const heightGap = new Float64Array(total)
  const sineHalfFactor = new Float64Array(total)
  const sineSeparation = new Float64Array(total)
  const sineSum = new Float64Array(total)
  const sineProduct = new Float64Array(total)
  for (let first = 0; first < horizontalCount; first++) {
    const za = horizontalHeightsMm[first]
    const firstSine = horizontalSines[first]
    for (
      let verticalIndex = 0;
      verticalIndex < verticalCount;
      verticalIndex++
    ) {
      const verticalGroup = verticalHeightGroups[verticalIndex]
      const base = first * step + verticalIndex * QUADRATURE_POINT_COUNT
      for (let second = 0; second < QUADRATURE_POINT_COUNT; second++) {
        const zb = verticalGroup.zMm[second]
        const gap = za - zb
        const v = (Math.PI * gap) / planeSpacingMm
        const s = (Math.PI * (za + zb)) / planeSpacingMm
        const index = base + second
        heightGap[index] = gap
        sineHalfFactor[index] = sin(v / 2) ** 2
        sineSeparation[index] = sin(v)
        sineSum[index] = sin(s)
        sineProduct[index] = 2 * firstSine * verticalGroup.sine[second]
      }
    }
  }
  return {
    heightGap,
    sineHalfFactor,
    sineSeparation,
    sineSum,
    sineProduct,
    step,
  }
}

/** Precompute all vertical-vertical vertical sine terms across vertical height groups. */
export function buildVerticalHeightTable({
  verticalHeightGroups,
  planeSpacingMm,
}: {
  verticalHeightGroups: VerticalHeightGroup[]
  planeSpacingMm: number
}): VerticalPairTable {
  const count = verticalHeightGroups.length
  const step = count * QUADRATURE_PAIR_COUNT
  const total = count * step
  const heightGap = new Float64Array(total)
  const sineHalfFactor = new Float64Array(total)
  const sineSeparation = new Float64Array(total)
  const sineSum = new Float64Array(total)
  const sineProduct = new Float64Array(total)
  for (let firstGroupIndex = 0; firstGroupIndex < count; firstGroupIndex++) {
    const firstGroup = verticalHeightGroups[firstGroupIndex]
    for (
      let secondGroupIndex = 0;
      secondGroupIndex < count;
      secondGroupIndex++
    ) {
      const secondGroup = verticalHeightGroups[secondGroupIndex]
      const base =
        firstGroupIndex * step + secondGroupIndex * QUADRATURE_PAIR_COUNT
      for (let first = 0; first < QUADRATURE_POINT_COUNT; first++) {
        const za = firstGroup.zMm[first]
        const firstSine = firstGroup.sine[first]
        for (let second = 0; second < QUADRATURE_POINT_COUNT; second++) {
          const zb = secondGroup.zMm[second]
          const gap = za - zb
          const v = (Math.PI * gap) / planeSpacingMm
          const s = (Math.PI * (za + zb)) / planeSpacingMm
          const index = base + first * QUADRATURE_POINT_COUNT + second
          heightGap[index] = gap
          sineHalfFactor[index] = sin(v / 2) ** 2
          sineSeparation[index] = sin(v)
          sineSum[index] = sin(s)
          sineProduct[index] = 2 * firstSine * secondGroup.sine[second]
        }
      }
    }
  }
  return {
    heightGap,
    sineHalfFactor,
    sineSeparation,
    sineSum,
    sineProduct,
    step,
  }
}

/** Sum transpose quadrature terms in target-major order to preserve exact IEEE-754 summation. */
export function sumTransposeTerms({
  initialSum,
  transposeTerms,
}: {
  initialSum: number
  transposeTerms: Float64Array
}): number {
  let sum = initialSum
  for (let index = 0; index < QUADRATURE_PAIR_COUNT; index++)
    sum += transposeTerms[index]
  return sum
}

/** Accumulate one general plane-pair quadrature point for a panel pair and its transpose. */
export function evaluateGeneralPointPair({
  dx,
  heightGap,
  oppositeHeightGap,
  isFar,
  horizontalFactor,
  sineHalfFactor,
  sineSeparation,
  oppositeSineSeparation,
  sineSum,
  sineProduct,
  coefficient,
  isNormalFirst,
  isNormalSecond,
  isDiagonal,
  isNear,
  scale,
  transposeTerms,
  transposeIndex,
}: {
  dx: number
  heightGap: number
  oppositeHeightGap: number
  isFar: boolean
  horizontalFactor: number
  sineHalfFactor: number
  sineSeparation: number
  oppositeSineSeparation: number
  sineSum: number
  sineProduct: number
  coefficient: number
  isNormalFirst: boolean
  isNormalSecond: boolean
  isDiagonal: boolean
  isNear: boolean
  scale: PlaneSpacingScale
  transposeTerms: Float64Array
  transposeIndex: number
}): number {
  if (isFar) {
    let directTerm = 0
    let transposeTerm = 0
    if (isNear) {
      const radialNorm = dx * dx + heightGap * heightGap
      if (isNormalFirst)
        directTerm = -((coefficient * heightGap) / (8 * Math.PI * radialNorm))
      if (!isNormalFirst)
        directTerm =
          (coefficient * log(hypotenuse(dx, heightGap))) / (8 * Math.PI)
      if (!isDiagonal && isNormalSecond)
        transposeTerm = -(
          (coefficient * oppositeHeightGap) /
          (8 * Math.PI * radialNorm)
        )
      if (!isDiagonal && !isNormalSecond)
        transposeTerm =
          (coefficient * log(hypotenuse(dx, oppositeHeightGap))) / (8 * Math.PI)
    }
    transposeTerms[transposeIndex] = transposeTerm
    return directTerm
  }
  const denominator = 2 * (horizontalFactor + sineHalfFactor)
  const numerator = denominator + sineProduct
  if (dx === 0 && heightGap === 0) {
    let directTerm = 0
    let transposeTerm = 0
    if (isNormalFirst)
      directTerm = -(
        (coefficient * sineSum) /
        (scale.zeroSeparationFieldScaleMm * numerator)
      )
    if (!isNormalFirst)
      directTerm =
        (coefficient * log(numerator * scale.zeroSeparationLogScale)) /
        (16 * Math.PI)
    if (!isDiagonal && isNormalSecond)
      transposeTerm = -(
        (coefficient * sineSum) /
        (scale.zeroSeparationFieldScaleMm * numerator)
      )
    if (!isDiagonal && !isNormalSecond)
      transposeTerm =
        (coefficient * log(numerator * scale.zeroSeparationLogScale)) /
        (16 * Math.PI)
    transposeTerms[transposeIndex] = transposeTerm
    return directTerm
  }
  let directTerm = 0
  if (isNormalFirst) {
    let field =
      (sineSeparation / denominator - sineSum / numerator) / scale.fieldScaleMm
    if (isNear)
      field -= heightGap / (2 * Math.PI * (dx * dx + heightGap * heightGap))
    directTerm = (coefficient * field) / 4
  } else {
    let potential = log1p(sineProduct / denominator) / (4 * Math.PI)
    if (isNear) potential += log(hypotenuse(dx, heightGap)) / (2 * Math.PI)
    directTerm = (coefficient * potential) / 4
  }
  if (!isDiagonal) {
    if (isNormalSecond) {
      let field =
        (oppositeSineSeparation / denominator - sineSum / numerator) /
        scale.fieldScaleMm
      if (isNear)
        field -=
          oppositeHeightGap /
          (2 * Math.PI * (dx * dx + oppositeHeightGap * oppositeHeightGap))
      transposeTerms[transposeIndex] = (coefficient * field) / 4
    } else {
      let potential = log1p(sineProduct / denominator) / (4 * Math.PI)
      if (isNear)
        potential += log(hypotenuse(dx, oppositeHeightGap)) / (2 * Math.PI)
      transposeTerms[transposeIndex] = (coefficient * potential) / 4
    }
  }
  return directTerm
}
