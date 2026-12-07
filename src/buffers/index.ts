/**
 * Load and validate IBIS sources, inspect pin references, and convert components to SPICE.
 * Evidence includes the source hash, package matrices and switching waveform truncations.
 */

export {
  assertConverter,
  compileBuffers,
  ibisAssembly,
  validateIbisSources,
} from "./buffers"
export {
  componentSubcircuit,
  DIE_RAIL_CAPACITANCE_FARADS,
  DIE_RAIL_CAPACITANCE_WARNING,
  type DieRailPair,
  dieRailPairs,
  withDieRailElements,
} from "./die-rails"
export { edgeDurationSeconds } from "./edge-duration"
export type {
  InspectedPin,
  InspectedPins,
  PinCapabilities,
  ReferencePorts,
  ReferenceVoltages,
} from "./inspect"
export {
  inspectPins,
  pinCapabilities,
  referenceVoltages,
} from "./inspect"
export {
  type PackageRailBranch,
  packageRailBranch,
  type RailBallCount,
  withParallelRailBalls,
} from "./package-balls"
export { captureIbisSources, loadModelSource, relativeFile } from "./source"
export {
  parseSpiceNetlist,
  type SpiceElement,
  type SpiceElementLetter,
  type SpiceNetlist,
  type SpiceParameters,
  type SpiceSubcircuit,
  sameSpiceName,
  spiceElementWords,
} from "./spice-netlist"
export { spiceNumber } from "./spice-number"
export type {
  AssemblyEntry,
  BufferModeling,
  CompiledIbisComponent,
  IbisSources,
  LoadedModelSource,
  ModelRunDefinition,
  ModelSourceRequest,
  SourceEvidence,
  ValidatedIbisSources,
} from "./types"
