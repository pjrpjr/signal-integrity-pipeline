import { simulation } from "@tscircuit/core"
import { Fragment, type JSX } from "react"
import type { TransientChannelSimulationPlanInput } from "../../src/pipeline"
import { renderCoreBoard } from "../support/core-render"
import { source as switchingIbis } from "./switching"

/** Eight data lanes, like one DDR byte lane. */
export const SSN_LANE_COUNT = 8
const LANE_COUNT = SSN_LANE_COUNT
const BIT_RATE = "800Mbps"
/** Pad-to-pad length and spacing of the straight top-layer data traces. */
const TRACE_LENGTH_MM = 25
const LANE_PITCH_MM = 0.8
const TRACE_WIDTH_MM = 0.2
/** Place each termination resistor just beyond the receiver pads. */
const TERMINATION_OFFSET_MM = 2.5
/** Board width without terminations, and the extra width that keeps the resistors on the board. */
const BOARD_WIDTH_MM = 32
const TERMINATION_BOARD_EXTRA_MM = 10
/** Every other resistor sits this much further out. */
const TERMINATION_STAGGER_MM = 2
/** An 0402 resistor's pads sit half a millimetre either side of its center. */
const TERMINATION_PAD_OFFSET_MM = 0.5
/** Keep the supply and ground pads outside the data channel. */
const RAIL_PAD_OFFSET_MM = 4
const GROUND_PIN = "9"
const POWER_PIN = "10"
const CLAMP_PIN = "11"
const CLAMP_LABEL = "CLAMP"
const RETURN_PIN = "12"
const RETURN_LABEL = "VSSQ"

const lanes = Array.from({ length: LANE_COUNT }, (_, index) => ({
  pin: String(index + 1),
  name: `DQ${index}`,
  y: (index - (LANE_COUNT - 1) / 2) * LANE_PITCH_MM,
}))
const pads = [
  ...lanes,
  { pin: GROUND_PIN, name: "GND", y: -RAIL_PAD_OFFSET_MM },
  { pin: POWER_PIN, name: "VDD", y: RAIL_PAD_OFFSET_MM },
]
const pinLabels = Object.fromEntries(pads.map(({ pin, name }) => [pin, name]))
const references = {
  pullup: "VDD",
  pulldown: "GND",
  powerClamp: "VDD",
  groundClamp: "GND",
}
const asset = {
  project_relative_path: "ssn-byte-lane.ibs",
  url: "./ssn-byte-lane.ibs",
  mimetype: "text/plain",
}

// Reuse the original 1.5 V switching tables and give the power and ground pins
// nonzero package resistance and inductance so the die nodes are observable.
const byteLaneIbis = switchingIbis
  .replace("R_pkg 0 0 0", "R_pkg 0.05 0.05 0.05")
  .replace("L_pkg 0 0 0", "L_pkg 0.5n 0.5n 0.5n")
  .replace(
    "1 DQ driver\n2 VDD POWER\n3 VSS GND",
    `${lanes.map(({ pin, name }) => `${pin} ${name} data`).join("\n")}
${GROUND_PIN} GND GND
${POWER_PIN} VDD POWER
[Model Selector] data
driver Data output
receiver Data input`,
  )
  .replace(
    "[End]",
    `[Model] receiver
Model_type Input
C_comp 1p 1p 1p
[Voltage Range] 1.5 1.5 1.5
[End]`,
  )

/** A lossless two-pin matrix with a vendor capacitor directly across the die rails. */
const COUPLED_RAILS = `[Define Package Model] rail_pair
[Manufacturer] Test
[OEM] Test
[Description] Synthetic coupled die rails
[Number Of Pins] 2
[Pin Numbers]
${POWER_PIN}
${GROUND_PIN}
[Model Data]
[Inductance Matrix] Full_matrix
[Row] ${POWER_PIN}
0.5n 0.05n
[Row] ${GROUND_PIN}
0.5n
[Capacitance Matrix] Full_matrix
[Row] ${POWER_PIN}
1p -0.3p
[Row] ${GROUND_PIN}
1p
[End Model Data]
[End Package Model]
[End]`

/** One end of the byte lane shares a package supply and ground across all eight data pins. */
function ByteLaneChip({
  name,
  x,
  sharedClamp,
  pullupClamps,
  separateReturn,
}: {
  name: "TX" | "RX"
  x: number
  sharedClamp: boolean
  pullupClamps: boolean
  separateReturn: boolean
}): JSX.Element {
  let model = "driver"
  if (name === "RX") model = "receiver"
  const chipPads = [...pads]
  const chipLabels = { ...pinLabels }
  const chipReferences = { ...references }
  const connections: Record<string, string> = {
    GND: "net.GND",
    VDD: "net.VDD",
  }
  if (pullupClamps) chipReferences.groundClamp = "VDD"
  if (sharedClamp) {
    chipPads.push({
      pin: CLAMP_PIN,
      name: CLAMP_LABEL,
      y: RAIL_PAD_OFFSET_MM + 1,
    })
    chipLabels[CLAMP_PIN] = CLAMP_LABEL
    chipReferences.powerClamp = CLAMP_LABEL
    chipReferences.groundClamp = CLAMP_LABEL
    connections[CLAMP_LABEL] = "net.VDD"
  }
  if (separateReturn) {
    chipPads.push({
      pin: RETURN_PIN,
      name: RETURN_LABEL,
      y: -RAIL_PAD_OFFSET_MM - 1,
    })
    chipLabels[RETURN_PIN] = RETURN_LABEL
    connections[RETURN_LABEL] = "net.VSSQ"
  }
  return (
    <>
      <chip
        name={name}
        pcbX={x}
        pinLabels={chipLabels}
        connections={connections}
        footprint={
          <footprint>
            {chipPads.map(({ pin, y }) => (
              <Fragment key={pin}>
                <smtpad
                  portHints={[`pin${pin}`]}
                  pcbX={0}
                  pcbY={y}
                  width={0.4}
                  height={0.4}
                  shape="rect"
                />
              </Fragment>
            ))}
          </footprint>
        }
      />
      {sharedClamp && (
        <trace
          from={`.${name} > .VDD`}
          to={`.${name} > .${CLAMP_LABEL}`}
          pcbPath={[`.${name} > .VDD`, `.${name} > .${CLAMP_LABEL}`]}
        />
      )}
      <via
        name={`GND_${name}`}
        pcbX={x}
        pcbY={-RAIL_PAD_OFFSET_MM}
        fromLayer="top"
        toLayer="bottom"
        holeDiameter={0.15}
        outerDiameter={0.3}
        connectsTo={`.${name} > .GND`}
      />
      <simulation.ibismodel
        componentRef={`.${name}`}
        ibisModelAsset={asset}
        ibisComponentName="fixture"
        ibisPinNameToPortLabel={chipLabels}
        ibisPinNameToModelName={Object.fromEntries(
          lanes.map(({ pin }) => [pin, model]),
        )}
        ibisPinNameToReferencePortLabels={Object.fromEntries(
          lanes.map(({ pin }) => {
            if (separateReturn && (name === "RX" || pin !== lanes[0].pin))
              return [
                pin,
                {
                  ...chipReferences,
                  pulldown: RETURN_LABEL,
                  groundClamp: RETURN_LABEL,
                },
              ]
            return [pin, chipReferences]
          }),
        )}
      />
    </>
  )
}

/** Drive the first lanes with a shared bit pattern and park the remaining lanes low. */
export interface SsnByteLaneOptions {
  /** How many lanes, from DQ0 upward, toggle together (0 to 8, default 8). */
  switchingLaneCount?: number
  /** Bits every switching lane sends at the same time (default "0101"). */
  pattern?: string
  /** Bits the other lanes hold (default "0"). */
  quietPattern?: string
  /** A resistor of this many ohms from every receiver pin to ground, as a known load (default none). */
  terminationOhm?: number
  /** Give both clamps the same dedicated power pin. */
  sharedClamp?: boolean
  /** Use the pullup pin for both clamps, exercising overlapping roles. */
  pullupClamps?: boolean
  /** Use a 0.25 V return net distinct from the copper reference ground. */
  separateReturn?: boolean
  /** Use a lossless matrix that couples the package power and return rails. */
  coupledRails?: boolean
}

/** One termination resistor from a receiver data pin to ground. */
function Termination({
  lane,
  index,
  y,
  ohm,
}: {
  lane: string
  index: number
  y: number
  ohm: number
}): JSX.Element {
  // Stagger neighbouring resistors so their courtyards do not overlap.
  const x =
    TRACE_LENGTH_MM / 2 +
    TERMINATION_OFFSET_MM +
    (index % 2) * TERMINATION_STAGGER_MM
  return (
    <>
      <resistor
        name={`RTERM_${lane}`}
        resistance={ohm}
        footprint="0402"
        pcbX={x}
        pcbY={y}
        connections={{ pin2: "net.GND" }}
      />
      <via
        name={`GND_RTERM_${lane}`}
        pcbX={x + TERMINATION_PAD_OFFSET_MM}
        pcbY={y}
        fromLayer="top"
        toLayer="bottom"
        holeDiameter={0.15}
        outerDiameter={0.3}
        connectsTo={`.RTERM_${lane} > .pin2`}
      />
      <trace
        from={`.RX > .${lane}`}
        to={`.RTERM_${lane} > .pin1`}
        pcbPath={[`.RX > .${lane}`, `.RTERM_${lane} > .pin1`]}
        width={TRACE_WIDTH_MM}
      />
    </>
  )
}

/** Render straight top-layer traces above a common ground plane. */
export default function SsnByteLane({
  switchingLaneCount = LANE_COUNT,
  pattern = "0101",
  quietPattern = "0",
  terminationOhm,
  sharedClamp = false,
  pullupClamps = false,
  separateReturn = false,
}: SsnByteLaneOptions): JSX.Element {
  let width = BOARD_WIDTH_MM
  if (terminationOhm !== undefined) width += TERMINATION_BOARD_EXTRA_MM
  return (
    <board
      width={width}
      height={12}
      layers={4}
      thickness={1.6}
      fabricatorPreset="jlcpcb_standard"
      schematicDisabled
      routeRemaining={false}
      isViaInPadAllowed
    >
      <ByteLaneChip
        name="TX"
        x={-TRACE_LENGTH_MM / 2}
        sharedClamp={sharedClamp}
        pullupClamps={pullupClamps}
        separateReturn={separateReturn}
      />
      <ByteLaneChip
        name="RX"
        x={TRACE_LENGTH_MM / 2}
        sharedClamp={sharedClamp}
        pullupClamps={pullupClamps}
        separateReturn={separateReturn}
      />
      <net name="GND" />
      <net name="VDD" />
      {separateReturn && (
        <>
          <net name="VSSQ" />
          <voltagesource
            name="RETURN_BIAS"
            voltage={0.25}
            connections={{ pin1: "net.VSSQ", pin2: "net.GND" }}
          />
          <voltagesource
            name="SUPPLY"
            voltage={1.5}
            connections={{ pin1: "net.VDD", pin2: "net.VSSQ" }}
          />
          <trace
            from=".TX > .VSSQ"
            to=".RX > .VSSQ"
            pcbPath={[".TX > .VSSQ", ".RX > .VSSQ"]}
          />
        </>
      )}
      {lanes.map(({ name, y }, index) => {
        if (terminationOhm === undefined) return null
        return (
          <Fragment key={name}>
            <Termination lane={name} index={index} y={y} ohm={terminationOhm} />
          </Fragment>
        )
      })}
      <copperpour name="RETURN" layer="inner1" connectsTo="net.GND" unbroken />
      <trace
        from=".TX > .VDD"
        to=".RX > .VDD"
        pcbPath={[".TX > .VDD", ".RX > .VDD"]}
      />
      {lanes.map(({ name }) => (
        <Fragment key={name}>
          <trace
            from={`.TX > .${name}`}
            to={`.RX > .${name}`}
            pcbPath={[`.TX > .${name}`, `.RX > .${name}`]}
            width={TRACE_WIDTH_MM}
          />
        </Fragment>
      ))}
      <simulation.pcbtransientchannelsimulation
        name="BYTE_LANE"
        bitRate={BIT_RATE}
      >
        {lanes.map(({ name }, index) => {
          let lanePattern = quietPattern
          if (index < switchingLaneCount) lanePattern = pattern
          return (
            <Fragment key={name}>
              <simulation.pcbdriverreceiverchannel
                name={name}
                driverRef={`.TX > .${name}`}
                receiverRef={`.RX > .${name}`}
                pattern={lanePattern}
              />
            </Fragment>
          )
        })}
      </simulation.pcbtransientchannelsimulation>
    </board>
  )
}

/** Supply the core-rendered board and its in-repo models for native simulation. */
export async function renderSsnByteLane(
  options: SsnByteLaneOptions = {},
): Promise<TransientChannelSimulationPlanInput> {
  let ibis = byteLaneIbis
  if (options.sharedClamp === true)
    ibis = ibis
      .replace(
        "[Model Selector]",
        `${CLAMP_PIN} ${CLAMP_LABEL} POWER\n[Model Selector]`,
      )
      .replaceAll(
        "[Voltage Range] 1.5 1.5 1.5",
        "[Voltage Range] 1.5 1.5 1.5\n[GND Clamp Reference] 1.5 1.5 1.5\n[POWER Clamp Reference] 1.5 1.5 1.5",
      )
  if (options.pullupClamps === true)
    ibis = ibis.replaceAll(
      "[Voltage Range] 1.5 1.5 1.5",
      "[Voltage Range] 1.5 1.5 1.5\n[GND Clamp Reference] 1.5 1.5 1.5",
    )
  if (options.coupledRails === true && options.sharedClamp === true)
    ibis = ibis.replace(
      "[Model Selector]",
      `[Pin Mapping] pulldown_ref pullup_ref gnd_clamp_ref power_clamp_ref
${lanes.map(({ pin }) => `${pin} GND PWR PWR PWR`).join("\n")}
${GROUND_PIN} GND NC GND NC
${POWER_PIN} NC NC NC PWR
${CLAMP_PIN} NC NC NC PWR
[Model Selector]`,
    )
  if (options.separateReturn === true)
    ibis = ibis.replace(
      "[Model Selector]",
      `${RETURN_PIN} ${RETURN_LABEL} GND\n[Model Selector]`,
    )
  if (options.coupledRails === true)
    ibis = ibis
      .replace("[Package]", "[Package Model] rail_pair\n[Package]")
      .replace("[End]", COUPLED_RAILS)
  return {
    circuitJson: await renderCoreBoard({
      tree: <SsnByteLane {...options} />,
      keepDrcErrors: options.separateReturn === true,
    }),
    ibisSources: { [asset.project_relative_path]: ibis },
    captureDrivers: true,
  }
}
