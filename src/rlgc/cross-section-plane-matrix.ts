/// <reference path="./stdlib-math.d.ts" />
import log1p from "@stdlib/math/base/special/log1p/lib/index.js"
import sinh from "@stdlib/math/base/special/sinh/lib/index.js"
import { hypotenuse } from "../kernel"
import {
  buildHalfSpaceKernelMatrix,
  evaluateDirectKernel,
  evaluatePlanePairKernel,
  MAX_SEPARATION_IN_PLANE_HEIGHTS,
  NEAR_PANEL_LENGTHS,
  QUADRATURE_COEFFICIENT_PRODUCTS,
  QUADRATURE_POINT_COUNT,
  type SampledPanel,
  samplePlanePairPanel,
} from "./cross-section-kernel"
import { addHorizontalPanelEntries } from "./cross-section-plane-horizontal"
import {
  buildHorizontalHeightTable,
  buildHorizontalVerticalHeightTable,
  buildVerticalHeightTable,
  evaluateGeneralPointPair,
  type GroupedPlanePanels,
  groupPlanePanels,
  LAST_QUADRATURE_INDEX,
  type PlaneKernelBuffers,
  type PlaneSpacingScale,
  QUADRATURE_PAIR_COUNT,
  sumTransposeTerms,
  type VerticalPairTable,
} from "./cross-section-plane-tables"
import type { BoundaryPanel } from "./cross-section-types"

/** Populate all horizontal-vertical and vertical-horizontal entries together. */
function addHorizontalVerticalEntries({
  matrix,
  panels,
  grouped,
  heightTable,
  buffers,
  scale,
}: {
  matrix: Float64Array[]
  panels: BoundaryPanel[]
  grouped: GroupedPlanePanels
  heightTable: VerticalPairTable
  buffers: PlaneKernelBuffers
  scale: PlaneSpacingScale
}): void {
  const { horizontalGroups, horizontalHeightsMm, verticalGroups } = grouped
  const { lineGapBuffer, lineHorizontalFactor, lineFarState, transposeTerms } =
    buffers
  for (const horizontalGroup of horizontalGroups) {
    const offsets = horizontalGroup.doubleOffsetXMm
    for (const verticalGroup of verticalGroups) {
      const centerDx = horizontalGroup.centerXMm - verticalGroup.centerXMm
      let hasFar = false
      let hasZeroDx = false
      for (let firstNode = 0; firstNode < QUADRATURE_POINT_COUNT; firstNode++) {
        const dx = centerDx + offsets[firstNode] / 2
        lineGapBuffer[firstNode] = dx
        if (
          Math.abs(dx) / scale.planeSpacingMm >
          MAX_SEPARATION_IN_PLANE_HEIGHTS
        ) {
          lineFarState[firstNode] = 1
          hasFar = true
        } else {
          lineFarState[firstNode] = 0
          if (dx === 0) hasZeroDx = true
          const u = (Math.PI * dx) / scale.planeSpacingMm
          lineHorizontalFactor[firstNode] = sinh(u / 2) ** 2
        }
      }
      for (const firstEntry of horizontalGroup.entries) {
        const i = firstEntry.panelIndex
        const isNormalFirst = firstEntry.isNormalField
        const heightBase = firstEntry.heightIndex * heightTable.step
        const horizontalZMm = horizontalHeightsMm[firstEntry.heightIndex]
        let firstStart = 0
        let firstStep = 1
        if (firstEntry.isNegativeTangent) {
          firstStart = LAST_QUADRATURE_INDEX
          firstStep = -1
        }
        for (const secondEntry of verticalGroup.entries) {
          const combinedLength = horizontalGroup.lengthMm + secondEntry.lengthMm
          if (
            Math.abs(centerDx) - combinedLength / 2 >
            scale.maxHorizontalGapMm
          )
            continue
          const j = secondEntry.panelIndex
          const isNormalSecond = secondEntry.isNormalField
          const base =
            heightBase +
            secondEntry.verticalHeightIndex * QUADRATURE_POINT_COUNT
          const isNear =
            hypotenuse(centerDx, horizontalZMm - secondEntry.centerZMm) <
            NEAR_PANEL_LENGTHS * combinedLength
          let secondStart = 0
          let secondStep = 1
          if (secondEntry.isNegativeTangent) {
            secondStart = LAST_QUADRATURE_INDEX
            secondStep = -1
          }
          if (!hasFar && !isNear && !hasZeroDx && !isNormalSecond) {
            let directSum = 0
            if (isNormalFirst) {
              for (let first = 0; first < QUADRATURE_POINT_COUNT; first++) {
                const horizontalFactor =
                  lineHorizontalFactor[firstStart + first * firstStep]
                const coefficientRow = first * QUADRATURE_POINT_COUNT
                for (
                  let second = 0;
                  second < QUADRATURE_POINT_COUNT;
                  second++
                ) {
                  const index = base + secondStart + second * secondStep
                  const denominator =
                    2 * (horizontalFactor + heightTable.sineHalfFactor[index])
                  const sineProduct = heightTable.sineProduct[index]
                  const numerator = denominator + sineProduct
                  const coefficient =
                    QUADRATURE_COEFFICIENT_PRODUCTS[coefficientRow + second]
                  const field =
                    (heightTable.sineSeparation[index] / denominator -
                      heightTable.sineSum[index] / numerator) /
                    scale.fieldScaleMm
                  const potential =
                    log1p(sineProduct / denominator) / (4 * Math.PI)
                  directSum += (coefficient * field) / 4
                  transposeTerms[second * QUADRATURE_POINT_COUNT + first] =
                    (coefficient * potential) / 4
                }
              }
            } else {
              for (let first = 0; first < QUADRATURE_POINT_COUNT; first++) {
                const horizontalFactor =
                  lineHorizontalFactor[firstStart + first * firstStep]
                const coefficientRow = first * QUADRATURE_POINT_COUNT
                for (
                  let second = 0;
                  second < QUADRATURE_POINT_COUNT;
                  second++
                ) {
                  const index = base + secondStart + second * secondStep
                  const denominator =
                    2 * (horizontalFactor + heightTable.sineHalfFactor[index])
                  const potential =
                    log1p(heightTable.sineProduct[index] / denominator) /
                    (4 * Math.PI)
                  const term =
                    (QUADRATURE_COEFFICIENT_PRODUCTS[coefficientRow + second] *
                      potential) /
                    4
                  directSum += term
                  transposeTerms[second * QUADRATURE_POINT_COUNT + first] = term
                }
              }
            }
            matrix[i][j] = directSum
            matrix[j][i] = sumTransposeTerms({ initialSum: 0, transposeTerms })
            continue
          }
          let directSum = 0
          let transposeSum = 0
          if (isNear) {
            directSum = evaluateDirectKernel({
              targetPanel: panels[i],
              sourcePanel: panels[j],
              isNormalField: isNormalFirst,
            })
            transposeSum = evaluateDirectKernel({
              targetPanel: panels[j],
              sourcePanel: panels[i],
              isNormalField: isNormalSecond,
            })
          }
          for (let first = 0; first < QUADRATURE_POINT_COUNT; first++) {
            const firstNode = firstStart + first * firstStep
            for (let second = 0; second < QUADRATURE_POINT_COUNT; second++) {
              const index = base + secondStart + second * secondStep
              const heightGap = heightTable.heightGap[index]
              let oppositeHeightGap = 0
              let oppositeSineSeparation = 0
              if (heightGap !== 0) {
                oppositeHeightGap = -heightGap
                oppositeSineSeparation = -heightTable.sineSeparation[index]
              }
              directSum += evaluateGeneralPointPair({
                dx: lineGapBuffer[firstNode],
                heightGap,
                oppositeHeightGap,
                isFar: lineFarState[firstNode] === 1,
                horizontalFactor: lineHorizontalFactor[firstNode],
                sineHalfFactor: heightTable.sineHalfFactor[index],
                sineSeparation: heightTable.sineSeparation[index],
                oppositeSineSeparation,
                sineSum: heightTable.sineSum[index],
                sineProduct: heightTable.sineProduct[index],
                coefficient:
                  QUADRATURE_COEFFICIENT_PRODUCTS[
                    first * QUADRATURE_POINT_COUNT + second
                  ],
                isNormalFirst,
                isNormalSecond,
                isDiagonal: false,
                isNear,
                scale,
                transposeTerms,
                transposeIndex: second * QUADRATURE_POINT_COUNT + first,
              })
            }
          }
          matrix[i][j] = directSum
          matrix[j][i] = sumTransposeTerms({
            initialSum: transposeSum,
            transposeTerms,
          })
        }
      }
    }
  }
}

/** Populate all vertical-vertical entries by visiting unordered vertical groups once. */
function addVerticalPanelEntries({
  matrix,
  panels,
  grouped,
  heightTable,
  transposeTerms,
  scale,
}: {
  matrix: Float64Array[]
  panels: BoundaryPanel[]
  grouped: GroupedPlanePanels
  heightTable: VerticalPairTable
  transposeTerms: Float64Array
  scale: PlaneSpacingScale
}): void {
  const { verticalGroups } = grouped
  for (
    let firstGroupIndex = 0;
    firstGroupIndex < verticalGroups.length;
    firstGroupIndex++
  ) {
    const firstGroup = verticalGroups[firstGroupIndex]
    for (
      let secondGroupIndex = firstGroupIndex;
      secondGroupIndex < verticalGroups.length;
      secondGroupIndex++
    ) {
      const secondGroup = verticalGroups[secondGroupIndex]
      const centerDx = firstGroup.centerXMm - secondGroup.centerXMm
      const isFar =
        Math.abs(centerDx) / scale.planeSpacingMm >
        MAX_SEPARATION_IN_PLANE_HEIGHTS
      let horizontalFactor = 0
      if (!isFar) {
        const u = (Math.PI * centerDx) / scale.planeSpacingMm
        horizontalFactor = sinh(u / 2) ** 2
      }
      const isSameGroup = firstGroupIndex === secondGroupIndex
      for (
        let firstEntryIndex = 0;
        firstEntryIndex < firstGroup.entries.length;
        firstEntryIndex++
      ) {
        const firstEntry = firstGroup.entries[firstEntryIndex]
        const i = firstEntry.panelIndex
        let secondEntryStart = 0
        if (isSameGroup) secondEntryStart = firstEntryIndex
        for (
          let secondEntryIndex = secondEntryStart;
          secondEntryIndex < secondGroup.entries.length;
          secondEntryIndex++
        ) {
          const secondEntry = secondGroup.entries[secondEntryIndex]
          const combinedLength = firstEntry.lengthMm + secondEntry.lengthMm
          if (
            Math.abs(centerDx) - combinedLength / 2 >
            scale.maxHorizontalGapMm
          )
            continue
          const j = secondEntry.panelIndex
          const isDiagonal = i === j
          const base =
            firstEntry.verticalHeightIndex * heightTable.step +
            secondEntry.verticalHeightIndex * QUADRATURE_PAIR_COUNT
          const isNear =
            hypotenuse(centerDx, firstEntry.centerZMm - secondEntry.centerZMm) <
            NEAR_PANEL_LENGTHS * combinedLength
          let directSum = 0
          let transposeSum = 0
          if (isNear) {
            directSum = evaluateDirectKernel({
              targetPanel: panels[i],
              sourcePanel: panels[j],
              isNormalField: firstEntry.isNormalField,
            })
            if (!isDiagonal) {
              transposeSum = evaluateDirectKernel({
                targetPanel: panels[j],
                sourcePanel: panels[i],
                isNormalField: secondEntry.isNormalField,
              })
            }
          }
          for (let first = 0; first < QUADRATURE_POINT_COUNT; first++) {
            let firstNode = first
            if (firstEntry.isNegativeTangent)
              firstNode = LAST_QUADRATURE_INDEX - first
            for (let second = 0; second < QUADRATURE_POINT_COUNT; second++) {
              let secondNode = second
              if (secondEntry.isNegativeTangent)
                secondNode = LAST_QUADRATURE_INDEX - second
              const index =
                base + firstNode * QUADRATURE_POINT_COUNT + secondNode
              const heightGap = heightTable.heightGap[index]
              let oppositeHeightGap = 0
              let oppositeSineSeparation = 0
              if (heightGap !== 0) {
                oppositeHeightGap = -heightGap
                oppositeSineSeparation = -heightTable.sineSeparation[index]
              }
              directSum += evaluateGeneralPointPair({
                dx: centerDx,
                heightGap,
                oppositeHeightGap,
                isFar,
                horizontalFactor,
                sineHalfFactor: heightTable.sineHalfFactor[index],
                sineSeparation: heightTable.sineSeparation[index],
                oppositeSineSeparation,
                sineSum: heightTable.sineSum[index],
                sineProduct: heightTable.sineProduct[index],
                coefficient:
                  QUADRATURE_COEFFICIENT_PRODUCTS[
                    first * QUADRATURE_POINT_COUNT + second
                  ],
                isNormalFirst: firstEntry.isNormalField,
                isNormalSecond: secondEntry.isNormalField,
                isDiagonal,
                isNear,
                scale,
                transposeTerms,
                transposeIndex: second * QUADRATURE_POINT_COUNT + first,
              })
            }
          }
          matrix[i][j] = directSum
          if (!isDiagonal) {
            matrix[j][i] = sumTransposeTerms({
              initialSum: transposeSum,
              transposeTerms,
            })
          }
        }
      }
    }
  }
}

/** Populate any rows and columns involving oblique panels with the general pair formula. */
function addObliquePanelEntries({
  matrix,
  panels,
  obliqueIndices,
  planeSpacingMm,
}: {
  matrix: Float64Array[]
  panels: BoundaryPanel[]
  obliqueIndices: number[]
  planeSpacingMm: number
}): void {
  if (!obliqueIndices.length) return
  const samples: SampledPanel[] = panels.map((panel) =>
    samplePlanePairPanel({ panel, planeSpacingMm }),
  )
  for (const obliqueIndex of obliqueIndices) {
    const obliqueSample = samples[obliqueIndex]
    for (let j = 0; j < panels.length; j++) {
      matrix[obliqueIndex][j] = evaluatePlanePairKernel({
        target: obliqueSample,
        source: samples[j],
        planeSpacingMm,
      })
      if (j === obliqueIndex) continue
      matrix[j][obliqueIndex] = evaluatePlanePairKernel({
        target: samples[j],
        source: obliqueSample,
        planeSpacingMm,
      })
    }
  }
}

/** Assemble the exact boundary kernel matrix for a half-space or bounded plane-pair region. */
export function buildKernelMatrix({
  panels,
  planeSpacingMm,
}: {
  panels: BoundaryPanel[]
  planeSpacingMm: number
}): Float64Array[] {
  if (!planeSpacingMm) return buildHalfSpaceKernelMatrix(panels)
  const count = panels.length
  const matrix = Array.from({ length: count }, () => new Float64Array(count))
  const grouped = groupPlanePanels({ panels, planeSpacingMm })
  const scale: PlaneSpacingScale = {
    planeSpacingMm,
    fieldScaleMm: 4 * planeSpacingMm,
    zeroSeparationFieldScaleMm: 16 * planeSpacingMm,
    zeroSeparationLogScale: 2 * (planeSpacingMm / Math.PI) ** 2,
    maxHorizontalGapMm: MAX_SEPARATION_IN_PLANE_HEIGHTS * planeSpacingMm,
  }
  const buffers: PlaneKernelBuffers = {
    pairGapBuffer: new Float64Array(QUADRATURE_PAIR_COUNT),
    pairHorizontalFactor: new Float64Array(QUADRATURE_PAIR_COUNT),
    pairFarState: new Uint8Array(QUADRATURE_PAIR_COUNT),
    lineGapBuffer: new Float64Array(QUADRATURE_POINT_COUNT),
    lineHorizontalFactor: new Float64Array(QUADRATURE_POINT_COUNT),
    lineFarState: new Uint8Array(QUADRATURE_POINT_COUNT),
    transposeTerms: new Float64Array(QUADRATURE_PAIR_COUNT),
  }
  const horizontalHeightTable = buildHorizontalHeightTable({
    heightsMm: grouped.horizontalHeightsMm,
    sines: grouped.horizontalSines,
    planeSpacingMm,
  })
  const horizontalVerticalHeightTable = buildHorizontalVerticalHeightTable({
    horizontalHeightsMm: grouped.horizontalHeightsMm,
    horizontalSines: grouped.horizontalSines,
    verticalHeightGroups: grouped.verticalHeightGroups,
    planeSpacingMm,
  })
  const verticalHeightTable = buildVerticalHeightTable({
    verticalHeightGroups: grouped.verticalHeightGroups,
    planeSpacingMm,
  })
  addHorizontalPanelEntries({
    matrix,
    panels,
    grouped,
    heightTable: horizontalHeightTable,
    buffers,
    scale,
  })
  addHorizontalVerticalEntries({
    matrix,
    panels,
    grouped,
    heightTable: horizontalVerticalHeightTable,
    buffers,
    scale,
  })
  addVerticalPanelEntries({
    matrix,
    panels,
    grouped,
    heightTable: verticalHeightTable,
    transposeTerms: buffers.transposeTerms,
    scale,
  })
  addObliquePanelEntries({
    matrix,
    panels,
    obliqueIndices: grouped.obliqueIndices,
    planeSpacingMm,
  })
  return matrix
}
