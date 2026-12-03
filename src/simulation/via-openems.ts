import type { LayerRef, PcbVia } from "circuit-json"
import type { BoardStackup, ReferenceSurface } from "../board"
import { hypotenuse, type Snapshot } from "../kernel"

/** JLC 1 mm coupon dielectric thickness and nominal relative permittivity. */
const DIELECTRIC_PROFILE = [
  [0.0994, 4.1],
  [0.25, 4.23],
  [0.2028, 4.4],
  [0.25, 4.23],
  [0.0994, 4.1],
] as const
/** Fabrication and polygon tessellation tolerance in millimetres. */
const DIMENSION_TOLERANCE_MM = 0.002
/** Dielectric model tolerance around the coupon's laminate values. */
const PERMITTIVITY_TOLERANCE = 0.05
/** Coupon geometry and extracted excess terms from docs/OPENEMS-VIA.md. */
const COUPON = {
  drillMm: 0.1,
  platingMm: 0.018,
  stitchMm: 0.65,
  padRangeMm: [0.2, 0.3],
  stitchRangeMm: [0.5, 2.5],
  small: { openingMm: 0.3, seriesNh: 0.572, barrelFf: 178.5 },
  large: { openingMm: 0.6, seriesNh: 0.64, barrelFf: 115.1 },
} as const
/** Physical return-loop inductance per mm per unit change of log distance. */
const RETURN_INDUCTANCE_PER_MM = 0.2e-9
/** Share of the smaller return term measured as mutual L for a common stitch. */
const SHARED_RETURN_FRACTION = 0.66
/** Spacing that brackets the measured pair pitch, in mm. */
const PAIR_PITCH_RANGE_MM = [0.7, 0.9] as const
/** The paired coupons have longer shared-return paths than the single-via coupon. */
const PAIR_MINIMUM_STITCH_MM = 1.35

/** Validated band of launch-layer, plating, and reference-return geometries. */
interface ViaGeometry {
  stackup: Snapshot<BoardStackup>
  via: Snapshot<PcbVia>
  stitch: Snapshot<PcbVia>
  distanceMm: number
  antipadMm: number
  fromLayer: LayerRef
  toLayer: LayerRef
  references: readonly Snapshot<ReferenceSurface>[]
  ground: ReadonlySet<string>
}

/** Excess series inductance includes the explicit local return path. */
interface ViaCalibration {
  seriesH: number
  barrelF: number
}

/** Match the dimensions that dominate the coupon's excess field response. */
export function calibrateVia({
  stackup,
  via,
  stitch,
  distanceMm,
  antipadMm,
  fromLayer,
  toLayer,
  references,
  ground,
}: ViaGeometry): ViaCalibration | undefined {
  const connectedLayers = new Set([fromLayer, toLayer])
  const referencesAreCouponPlanes =
    references.length === 2 &&
    references.some(({ layer }) => layer === "inner1") &&
    references.some(({ layer }) => layer === "inner4") &&
    references.every(({ sourceNetId }) => ground.has(sourceNetId))
  if (
    !connectedLayers.has("top") ||
    !connectedLayers.has("bottom") ||
    !referencesAreCouponPlanes ||
    Math.abs(via.hole_diameter - COUPON.drillMm) > DIMENSION_TOLERANCE_MM ||
    Math.abs(stitch.hole_diameter - COUPON.drillMm) > DIMENSION_TOLERANCE_MM ||
    via.outer_diameter < COUPON.padRangeMm[0] - DIMENSION_TOLERANCE_MM ||
    via.outer_diameter > COUPON.padRangeMm[1] + DIMENSION_TOLERANCE_MM ||
    distanceMm < COUPON.stitchRangeMm[0] ||
    distanceMm > COUPON.stitchRangeMm[1] ||
    stackup.copperLayers.length !== 6 ||
    stackup.dielectrics.length !== DIELECTRIC_PROFILE.length ||
    Math.abs((stackup.viaPlatingMm ?? 0) - COUPON.platingMm) >
      DIMENSION_TOLERANCE_MM
  )
    return
  const { small, large } = COUPON
  if (
    antipadMm < small.openingMm - DIMENSION_TOLERANCE_MM ||
    antipadMm > large.openingMm + DIMENSION_TOLERANCE_MM ||
    !stackup.copperLayers.every(({ name, zMinMm, zMaxMm }) => {
      let thicknessMm = 0.0152
      if (name === "top" || name === "bottom") thicknessMm = 0.035
      return Math.abs(zMaxMm - zMinMm - thicknessMm) <= DIMENSION_TOLERANCE_MM
    }) ||
    !stackup.dielectrics.every((layer, index) => {
      const [thickness, er] = DIELECTRIC_PROFILE[index]
      return (
        Math.abs(layer.zMaxMm - layer.zMinMm - thickness) <=
          DIMENSION_TOLERANCE_MM &&
        Math.abs((layer.relativePermittivity ?? 0) - er) <=
          PERMITTIVITY_TOLERANCE
      )
    })
  )
    return
  const planeDepthMm = stackup.copperLayers
    .filter(({ name }) => name === "inner1" || name === "inner4")
    .map(({ zMinMm, zMaxMm }) => (zMaxMm + zMinMm) / 2)
  const logDistanceRatio = Math.log(
    (COUPON.drillMm + 2 * distanceMm) / (COUPON.drillMm + 2 * COUPON.stitchMm),
  )
  const returnDifferenceH =
    RETURN_INDUCTANCE_PER_MM *
    (planeDepthMm[1] - planeDepthMm[0]) *
    logDistanceRatio
  const fraction = Math.max(
    0,
    Math.min(
      1,
      (antipadMm - small.openingMm) / (large.openingMm - small.openingMm),
    ),
  )
  return {
    seriesH:
      (small.seriesNh + fraction * (large.seriesNh - small.seriesNh)) * 1e-9 +
      returnDifferenceH,
    barrelF:
      (small.barrelFf + fraction * (large.barrelFf - small.barrelFf)) * 1e-15,
  }
}

/** A calibrated series inductor eligible for measured common-return coupling. */
export interface ViaCouplingCandidate {
  tag: string
  via: Snapshot<PcbVia>
  stitch: PcbVia["pcb_via_id"]
  distanceMm: number
  returnH: number
  seriesH: number
}

/** Emit the coupling only for unambiguous pairs within the measured pitch range. */
export function coupleOpenEmsVias(
  vias: readonly ViaCouplingCandidate[],
): string[] {
  const candidates = vias.filter(
    ({ distanceMm }) => distanceMm >= PAIR_MINIMUM_STITCH_MM,
  )
  const pairs = candidates.map((via) =>
    candidates.filter((other) => {
      if (other === via || other.stitch !== via.stitch) return false
      const pitchMm = hypotenuse(
        via.via.x - other.via.x,
        via.via.y - other.via.y,
      )
      return (
        pitchMm >= PAIR_PITCH_RANGE_MM[0] && pitchMm <= PAIR_PITCH_RANGE_MM[1]
      )
    }),
  )
  const lines: string[] = []
  for (const [index, via] of candidates.entries()) {
    const [other] = pairs[index]
    if (pairs[index].length !== 1) continue
    const otherIndex = candidates.indexOf(other)
    if (otherIndex <= index || pairs[otherIndex].length !== 1) continue
    const mutualH =
      SHARED_RETURN_FRACTION * Math.min(via.returnH, other.returnH)
    const coefficient = mutualH / Math.sqrt(via.seriesH * other.seriesH)
    lines.push(
      `K${via.tag}${other.tag} L${via.tag} L${other.tag} ${coefficient}`,
    )
  }
  return lines
}
