import { fail } from "./diagnostics"
import type {
  ChipPowerDelivery,
  PowerDeliveryNetwork,
  SupplyPowerDelivery,
} from "./power-delivery-types"

/** One named numeric field and the rule it must follow. */
interface FieldCheck {
  path: string
  value: unknown
  rule: "positive" | "nonnegative" | "count"
}

/** True when `value` follows `rule`; counts are safe whole numbers of at least one. */
function follows({ value, rule }: Omit<FieldCheck, "path">): boolean {
  if (typeof value !== "number" || !Number.isFinite(value)) return false
  if (rule === "count") return Number.isSafeInteger(value) && value >= 1
  if (rule === "nonnegative") return value >= 0
  return value > 0
}

/** The plain-English form of a rule for diagnostics. */
function ruleText(rule: FieldCheck["rule"]): string {
  if (rule === "count") return "a whole number of at least 1"
  if (rule === "nonnegative") return "a finite number of at least 0"
  return "a finite positive number"
}

/** Fail on the first field that breaks its rule, naming its path. */
function checkFields(checks: readonly FieldCheck[]): void {
  for (const { path, value, rule } of checks) {
    if (follows({ value, rule })) continue
    fail(
      "electrical_input",
      `powerDelivery.${path} must be ${ruleText(rule)}, got ${String(value)}`,
    )
  }
}

/** Fail unless `value` is an object, naming its path. */
function checkObject({ path, value }: { path: string; value: unknown }): void {
  if (typeof value === "object" && value !== null) return
  fail("electrical_input", `powerDelivery.${path} must be an object`)
}

/** Field checks of one supply network. */
function supplyChecks({
  name,
  supply,
}: {
  name: string
  supply: SupplyPowerDelivery
}): FieldCheck[] {
  const path = `supplies.${name}`
  checkObject({ path: `${path}.regulator`, value: supply.regulator })
  checkObject({ path: `${path}.plane`, value: supply.plane })
  if (!Array.isArray(supply.decouplingCapacitors))
    fail(
      "electrical_input",
      `powerDelivery.${path}.decouplingCapacitors must be an array`,
    )
  const groups = supply.decouplingCapacitors.flatMap(
    (group, i): FieldCheck[] => [
      {
        path: `${path}.decouplingCapacitors[${i}].count`,
        value: group.count,
        rule: "count",
      },
      {
        path: `${path}.decouplingCapacitors[${i}].capacitanceF`,
        value: group.capacitanceF,
        rule: "positive",
      },
      {
        path: `${path}.decouplingCapacitors[${i}].seriesResistanceOhm`,
        value: group.seriesResistanceOhm,
        rule: "positive",
      },
      {
        path: `${path}.decouplingCapacitors[${i}].seriesInductanceH`,
        value: group.seriesInductanceH,
        rule: "positive",
      },
    ],
  )
  return [
    {
      path: `${path}.regulator.resistanceOhm`,
      value: supply.regulator.resistanceOhm,
      rule: "positive",
    },
    {
      path: `${path}.regulator.inductanceH`,
      value: supply.regulator.inductanceH,
      rule: "positive",
    },
    {
      path: `${path}.plane.capacitanceF`,
      value: supply.plane.capacitanceF,
      rule: "positive",
    },
    {
      path: `${path}.plane.seriesResistanceOhm`,
      value: supply.plane.seriesResistanceOhm,
      rule: "positive",
    },
    ...groups,
  ]
}

/** Field checks of one chip's balls, vias and optional die decoupling. */
function chipChecks({
  name,
  chip,
}: {
  name: string
  chip: ChipPowerDelivery
}): FieldCheck[] {
  const path = `chips.${name}`
  checkObject({ path: `${path}.balls`, value: chip.balls })
  checkObject({ path: `${path}.via`, value: chip.via })
  const checks: FieldCheck[] = [
    { path: `${path}.balls.power`, value: chip.balls.power, rule: "count" },
    { path: `${path}.balls.ground`, value: chip.balls.ground, rule: "count" },
    { path: `${path}.via.count`, value: chip.via.count, rule: "count" },
    {
      path: `${path}.via.resistanceOhm`,
      value: chip.via.resistanceOhm,
      rule: "positive",
    },
    {
      path: `${path}.via.inductanceH`,
      value: chip.via.inductanceH,
      rule: "positive",
    },
    {
      path: `${path}.powerSpreadingInductanceH`,
      value: chip.powerSpreadingInductanceH,
      rule: "nonnegative",
    },
  ]
  if (chip.groundSpreadingInductanceH !== undefined)
    checks.push({
      path: `${path}.groundSpreadingInductanceH`,
      value: chip.groundSpreadingInductanceH,
      rule: "nonnegative",
    })
  if (chip.die === undefined) return checks
  checkObject({ path: `${path}.die`, value: chip.die })
  checks.push(
    {
      path: `${path}.die.capacitanceF`,
      value: chip.die.capacitanceF,
      rule: "positive",
    },
    {
      path: `${path}.die.resistanceOhm`,
      value: chip.die.resistanceOhm,
      rule: "positive",
    },
  )
  return checks
}

/**
 * Check the shape and values of a power-delivery network before it is stamped:
 * resistances, inductances and capacitances finite and positive (spreading
 * inductances may be 0), counts safe whole numbers of at least 1. A failure
 * names the field, such as `powerDelivery.chips.U1.via.count`.
 */
export function validatePowerDeliveryNetwork(
  network: PowerDeliveryNetwork,
): void {
  checkObject({ path: "supplies", value: network.supplies })
  checkObject({ path: "chips", value: network.chips })
  for (const [name, supply] of Object.entries(network.supplies)) {
    checkObject({ path: `supplies.${name}`, value: supply })
    checkFields(supplyChecks({ name, supply }))
  }
  for (const [name, chip] of Object.entries(network.chips)) {
    checkObject({ path: `chips.${name}`, value: chip })
    checkFields(chipChecks({ name, chip }))
  }
}
