import { fail } from "./diagnostics"
import type {
  ChipPowerDelivery,
  PowerDeliveryNetwork,
  SupplyPowerDelivery,
} from "./power-delivery-types"

/** Bound the size of decks that emit one SPICE branch per ball. */
const MAX_BALLS_PER_RAIL = 1024

/** Fail unless the value is a plain record. */
function checkObject({ path, value }: { path: string; value: unknown }): void {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const prototype = Object.getPrototypeOf(value)
    if (prototype === Object.prototype || prototype === null) return
  }
  fail("electrical_input", `${path} must be a plain object`)
}

/** Require each named value to be a finite positive number. */
function checkPositive({
  path,
  fields,
}: {
  path: string
  fields: Record<string, unknown>
}): void {
  for (const [field, value] of Object.entries(fields)) {
    if (typeof value === "number" && Number.isFinite(value) && value > 0)
      continue
    fail(
      "electrical_input",
      `${path}.${field} must be a finite positive number, got ${String(value)}`,
    )
  }
}

/** Require a positive whole count that can be represented exactly. */
function checkCount({ path, value }: { path: string; value: number }): void {
  if (Number.isSafeInteger(value) && value >= 1) return
  fail(
    "electrical_input",
    `${path} must be a whole number of at least 1 and at most ${Number.MAX_SAFE_INTEGER}, got ${String(value)}`,
  )
}

/** Check a supply's individual components and the equivalent decoupling branches. */
function checkSupply({
  path,
  supply,
}: {
  path: string
  supply: SupplyPowerDelivery
}): void {
  checkObject({ path, value: supply })
  const { regulator, plane, decouplingCapacitors } = supply
  checkObject({ path: `${path}.regulator`, value: regulator })
  checkPositive({
    path: `${path}.regulator`,
    fields: {
      resistanceOhm: regulator.resistanceOhm,
      inductanceH: regulator.inductanceH,
    },
  })
  checkObject({ path: `${path}.plane`, value: plane })
  checkPositive({
    path: `${path}.plane`,
    fields: {
      capacitanceF: plane.capacitanceF,
      seriesResistanceOhm: plane.seriesResistanceOhm,
    },
  })
  if (!Array.isArray(decouplingCapacitors))
    fail("electrical_input", `${path}.decouplingCapacitors must be an array`)
  for (const [i, group] of decouplingCapacitors.entries()) {
    const groupPath = `${path}.decouplingCapacitors[${i}]`
    checkObject({ path: groupPath, value: group })
    const { count, capacitanceF, seriesResistanceOhm, seriesInductanceH } =
      group
    checkCount({ path: `${groupPath}.count`, value: count })
    checkPositive({
      path: groupPath,
      fields: { capacitanceF, seriesResistanceOhm, seriesInductanceH },
    })
    checkPositive({
      path: groupPath,
      fields: {
        capacitanceF: capacitanceF * count,
        seriesResistanceOhm: seriesResistanceOhm / count,
        seriesInductanceH: seriesInductanceH / count,
      },
    })
  }
}

/** Check a chip's declared parts and the values stamped for its parallel vias. */
function checkChip({
  path,
  chip,
}: {
  path: string
  chip: ChipPowerDelivery
}): void {
  checkObject({ path, value: chip })
  const { balls, via, die } = chip
  checkObject({ path: `${path}.balls`, value: balls })
  checkObject({ path: `${path}.via`, value: via })
  checkCount({ path: `${path}.via.count`, value: via.count })
  checkPositive({
    path: `${path}.via`,
    fields: { resistanceOhm: via.resistanceOhm, inductanceH: via.inductanceH },
  })
  for (const role of ["power", "ground"] as const) {
    const ballPath = `${path}.balls.${role}`
    checkCount({ path: ballPath, value: balls[role] })
    if (balls[role] > MAX_BALLS_PER_RAIL)
      fail(
        "electrical_input",
        `${ballPath} must be at most ${MAX_BALLS_PER_RAIL}, got ${balls[role]}`,
      )
    const vias = via.count * balls[role]
    checkCount({ path: `${path}.via.count`, value: vias })
    const field = `${role}SpreadingInductanceH` as const
    let spreading = chip[field]
    if (role === "ground" && spreading === undefined) spreading = 0
    if (
      typeof spreading !== "number" ||
      !Number.isFinite(spreading) ||
      spreading < 0
    )
      fail(
        "electrical_input",
        `${path}.${field} must be a finite number of at least 0, got ${String(spreading)}`,
      )
    checkPositive({
      path: `${path}.via`,
      fields: {
        resistanceOhm: via.resistanceOhm / vias,
        inductanceH: via.inductanceH / vias,
      },
    })
    checkPositive({
      path,
      fields: { [field]: via.inductanceH / vias + spreading },
    })
  }
  if (die === undefined) return
  checkObject({ path: `${path}.die`, value: die })
  checkPositive({
    path: `${path}.die`,
    fields: {
      capacitanceF: die.capacitanceF,
      resistanceOhm: die.resistanceOhm,
    },
  })
}

/** Diagnose invalid board power input before the pipeline starts extraction. */
export function validatePowerDeliveryNetwork(
  network: PowerDeliveryNetwork,
): void {
  checkObject({ path: "powerDelivery", value: network })
  checkObject({ path: "powerDelivery.supplies", value: network.supplies })
  checkObject({ path: "powerDelivery.chips", value: network.chips })
  for (const [name, supply] of Object.entries(network.supplies))
    checkSupply({ path: `powerDelivery.supplies.${name}`, supply })
  for (const [name, chip] of Object.entries(network.chips))
    checkChip({ path: `powerDelivery.chips.${name}`, chip })
}
