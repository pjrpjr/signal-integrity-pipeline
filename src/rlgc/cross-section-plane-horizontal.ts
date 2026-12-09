/// <reference path="./stdlib-math.d.ts" />
import log1p from "@stdlib/math/base/special/log1p/lib/index.js"
import sinh from "@stdlib/math/base/special/sinh/lib/index.js"
import { hypotenuse } from "../kernel"
import {
  evaluateDirectKernel,
  MAX_SEPARATION_IN_PLANE_HEIGHTS,
  NEAR_PANEL_LENGTHS,
  QUADRATURE_COEFFICIENT_PRODUCTS,
  QUADRATURE_POINT_COUNT,
} from "./cross-section-kernel"
import {
  evaluateGeneralPointPair,
  type GroupedPlanePanels,
  type HorizontalPanelEntry,
  LAST_QUADRATURE_INDEX,
  type PlaneKernelBuffers,
  type PlaneSpacingScale,
  sumTransposeTerms,
  type VerticalPairTable,
} from "./cross-section-plane-tables"
import type { BoundaryPanel } from "./cross-section-types"

/** Evaluate a non-singular horizontal-horizontal pair and its transpose using shared horizontal terms. */
function addFastHorizontalPair({
  matrix,
  firstEntry,
  secondEntry,
  isDiagonal,
  heightGap,
  sineHalfFactor,
  sineSeparation,
  oppositeSineSeparation,
  sineSum,
  sineProduct,
  pairHorizontalFactor,
  transposeTerms,
  fieldScaleMm,
}: {
  matrix: Float64Array[]
  firstEntry: HorizontalPanelEntry
  secondEntry: HorizontalPanelEntry
  isDiagonal: boolean
  heightGap: number
  sineHalfFactor: number
  sineSeparation: number
  oppositeSineSeparation: number
  sineSum: number
  sineProduct: number
  pairHorizontalFactor: Float64Array
  transposeTerms: Float64Array
  fieldScaleMm: number
}): void {
  const i = firstEntry.panelIndex
  const j = secondEntry.panelIndex
  const isNormalFirst = firstEntry.isNormalField
  const isNormalSecond = secondEntry.isNormalField
  let firstStart = 0
  let firstStep = QUADRATURE_POINT_COUNT
  if (firstEntry.isNegativeTangent) {
    firstStart = LAST_QUADRATURE_INDEX * QUADRATURE_POINT_COUNT
    firstStep = -QUADRATURE_POINT_COUNT
  }
  let secondStart = 0
  let secondStep = 1
  if (secondEntry.isNegativeTangent) {
    secondStart = LAST_QUADRATURE_INDEX
    secondStep = -1
  }

  let directSum = 0
  if (isNormalFirst && isNormalSecond) {
    if (heightGap === 0) {
      for (let first = 0; first < QUADRATURE_POINT_COUNT; first++) {
        const rowOffset = firstStart + first * firstStep
        const coefficientRow = first * QUADRATURE_POINT_COUNT
        for (let second = 0; second < QUADRATURE_POINT_COUNT; second++) {
          const factorIndex = rowOffset + secondStart + second * secondStep
          const denominator = 2 * pairHorizontalFactor[factorIndex]
          const numerator = denominator + sineProduct
          const field = (0 - sineSum / numerator) / fieldScaleMm
          const term =
            (QUADRATURE_COEFFICIENT_PRODUCTS[coefficientRow + second] * field) /
            4
          directSum += term
          transposeTerms[second * QUADRATURE_POINT_COUNT + first] = term
        }
      }
    } else {
      for (let first = 0; first < QUADRATURE_POINT_COUNT; first++) {
        const rowOffset = firstStart + first * firstStep
        const coefficientRow = first * QUADRATURE_POINT_COUNT
        for (let second = 0; second < QUADRATURE_POINT_COUNT; second++) {
          const factorIndex = rowOffset + secondStart + second * secondStep
          const denominator =
            2 * (pairHorizontalFactor[factorIndex] + sineHalfFactor)
          const numerator = denominator + sineProduct
          const directFieldTerm = sineSeparation / denominator
          const reflectedFieldTerm = sineSum / numerator
          const coefficient =
            QUADRATURE_COEFFICIENT_PRODUCTS[coefficientRow + second]
          directSum +=
            (coefficient *
              ((directFieldTerm - reflectedFieldTerm) / fieldScaleMm)) /
            4
          transposeTerms[second * QUADRATURE_POINT_COUNT + first] =
            (coefficient *
              ((-directFieldTerm - reflectedFieldTerm) / fieldScaleMm)) /
            4
        }
      }
    }
  } else if (!isNormalFirst && !isNormalSecond) {
    for (let first = 0; first < QUADRATURE_POINT_COUNT; first++) {
      const rowOffset = firstStart + first * firstStep
      const coefficientRow = first * QUADRATURE_POINT_COUNT
      for (let second = 0; second < QUADRATURE_POINT_COUNT; second++) {
        const factorIndex = rowOffset + secondStart + second * secondStep
        const denominator =
          2 * (pairHorizontalFactor[factorIndex] + sineHalfFactor)
        const potential = log1p(sineProduct / denominator) / (4 * Math.PI)
        const term =
          (QUADRATURE_COEFFICIENT_PRODUCTS[coefficientRow + second] *
            potential) /
          4
        directSum += term
        transposeTerms[second * QUADRATURE_POINT_COUNT + first] = term
      }
    }
  } else if (isNormalFirst) {
    for (let first = 0; first < QUADRATURE_POINT_COUNT; first++) {
      const rowOffset = firstStart + first * firstStep
      const coefficientRow = first * QUADRATURE_POINT_COUNT
      for (let second = 0; second < QUADRATURE_POINT_COUNT; second++) {
        const factorIndex = rowOffset + secondStart + second * secondStep
        const denominator =
          2 * (pairHorizontalFactor[factorIndex] + sineHalfFactor)
        const numerator = denominator + sineProduct
        const coefficient =
          QUADRATURE_COEFFICIENT_PRODUCTS[coefficientRow + second]
        const field =
          (sineSeparation / denominator - sineSum / numerator) / fieldScaleMm
        const potential = log1p(sineProduct / denominator) / (4 * Math.PI)
        directSum += (coefficient * field) / 4
        transposeTerms[second * QUADRATURE_POINT_COUNT + first] =
          (coefficient * potential) / 4
      }
    }
  } else {
    for (let first = 0; first < QUADRATURE_POINT_COUNT; first++) {
      const rowOffset = firstStart + first * firstStep
      const coefficientRow = first * QUADRATURE_POINT_COUNT
      for (let second = 0; second < QUADRATURE_POINT_COUNT; second++) {
        const factorIndex = rowOffset + secondStart + second * secondStep
        const denominator =
          2 * (pairHorizontalFactor[factorIndex] + sineHalfFactor)
        const numerator = denominator + sineProduct
        const coefficient =
          QUADRATURE_COEFFICIENT_PRODUCTS[coefficientRow + second]
        const potential = log1p(sineProduct / denominator) / (4 * Math.PI)
        const field =
          (oppositeSineSeparation / denominator - sineSum / numerator) /
          fieldScaleMm
        directSum += (coefficient * potential) / 4
        transposeTerms[second * QUADRATURE_POINT_COUNT + first] =
          (coefficient * field) / 4
      }
    }
  }

  matrix[i][j] = directSum
  if (!isDiagonal)
    matrix[j][i] = sumTransposeTerms({ initialSum: 0, transposeTerms })
}

/** Populate all horizontal-horizontal entries by visiting unordered horizontal groups once. */
export function addHorizontalPanelEntries({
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
  const { horizontalGroups } = grouped
  const { pairGapBuffer, pairHorizontalFactor, pairFarState, transposeTerms } =
    buffers
  const heightCount = heightTable.step
  for (
    let firstGroupIndex = 0;
    firstGroupIndex < horizontalGroups.length;
    firstGroupIndex++
  ) {
    const firstGroup = horizontalGroups[firstGroupIndex]
    const firstOffsets = firstGroup.doubleOffsetXMm
    for (
      let secondGroupIndex = firstGroupIndex;
      secondGroupIndex < horizontalGroups.length;
      secondGroupIndex++
    ) {
      const secondGroup = horizontalGroups[secondGroupIndex]
      const centerDx = firstGroup.centerXMm - secondGroup.centerXMm
      const combinedLength = firstGroup.lengthMm + secondGroup.lengthMm
      if (Math.abs(centerDx) - combinedLength / 2 > scale.maxHorizontalGapMm)
        continue
      const secondOffsets = secondGroup.doubleOffsetXMm
      let hasFar = false
      let hasZeroDx = false
      for (let firstNode = 0; firstNode < QUADRATURE_POINT_COUNT; firstNode++) {
        const firstOffset = firstOffsets[firstNode]
        const rowBase = firstNode * QUADRATURE_POINT_COUNT
        for (
          let secondNode = 0;
          secondNode < QUADRATURE_POINT_COUNT;
          secondNode++
        ) {
          const dx = centerDx + (firstOffset - secondOffsets[secondNode]) / 2
          const factorIndex = rowBase + secondNode
          pairGapBuffer[factorIndex] = dx
          if (
            Math.abs(dx) / scale.planeSpacingMm >
            MAX_SEPARATION_IN_PLANE_HEIGHTS
          ) {
            pairFarState[factorIndex] = 1
            hasFar = true
          } else {
            pairFarState[factorIndex] = 0
            if (dx === 0) hasZeroDx = true
            const u = (Math.PI * dx) / scale.planeSpacingMm
            pairHorizontalFactor[factorIndex] = sinh(u / 2) ** 2
          }
        }
      }
      const nearLimit = NEAR_PANEL_LENGTHS * combinedLength
      const isSameGroup = firstGroupIndex === secondGroupIndex
      for (
        let firstEntryIndex = 0;
        firstEntryIndex < firstGroup.entries.length;
        firstEntryIndex++
      ) {
        const firstEntry = firstGroup.entries[firstEntryIndex]
        const heightRow = firstEntry.heightIndex * heightCount
        let secondEntryStart = 0
        if (isSameGroup) secondEntryStart = firstEntryIndex
        for (
          let secondEntryIndex = secondEntryStart;
          secondEntryIndex < secondGroup.entries.length;
          secondEntryIndex++
        ) {
          const secondEntry = secondGroup.entries[secondEntryIndex]
          const heightPairIndex = heightRow + secondEntry.heightIndex
          const oppositeHeightPairIndex =
            secondEntry.heightIndex * heightCount + firstEntry.heightIndex
          const heightGap = heightTable.heightGap[heightPairIndex]
          const isNear = hypotenuse(centerDx, heightGap) < nearLimit
          const isDiagonal = firstEntry.panelIndex === secondEntry.panelIndex
          if (!hasFar && !isNear && !(heightGap === 0 && hasZeroDx)) {
            addFastHorizontalPair({
              matrix,
              firstEntry,
              secondEntry,
              isDiagonal,
              heightGap,
              sineHalfFactor: heightTable.sineHalfFactor[heightPairIndex],
              sineSeparation: heightTable.sineSeparation[heightPairIndex],
              oppositeSineSeparation:
                heightTable.sineSeparation[oppositeHeightPairIndex],
              sineSum: heightTable.sineSum[heightPairIndex],
              sineProduct: heightTable.sineProduct[heightPairIndex],
              pairHorizontalFactor,
              transposeTerms,
              fieldScaleMm: scale.fieldScaleMm,
            })
            continue
          }
          const i = firstEntry.panelIndex
          const j = secondEntry.panelIndex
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
            const rowBase = firstNode * QUADRATURE_POINT_COUNT
            for (let second = 0; second < QUADRATURE_POINT_COUNT; second++) {
              let secondNode = second
              if (secondEntry.isNegativeTangent)
                secondNode = LAST_QUADRATURE_INDEX - second
              const factorIndex = rowBase + secondNode
              directSum += evaluateGeneralPointPair({
                dx: pairGapBuffer[factorIndex],
                heightGap,
                oppositeHeightGap:
                  heightTable.heightGap[oppositeHeightPairIndex],
                isFar: pairFarState[factorIndex] === 1,
                horizontalFactor: pairHorizontalFactor[factorIndex],
                sineHalfFactor: heightTable.sineHalfFactor[heightPairIndex],
                sineSeparation: heightTable.sineSeparation[heightPairIndex],
                oppositeSineSeparation:
                  heightTable.sineSeparation[oppositeHeightPairIndex],
                sineSum: heightTable.sineSum[heightPairIndex],
                sineProduct: heightTable.sineProduct[heightPairIndex],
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
