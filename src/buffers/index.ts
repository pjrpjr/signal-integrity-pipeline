/**
 * Load and validate IBIS sources, inspect pin references, and convert components to SPICE.
 * Evidence includes the source hash, package matrices and switching waveform truncations.
 */

export {
  assertConverter,
  type BufferPackageOptions,
  compileBuffers,
  ibisAssembly,
  validateIbisSources,
} from "./buffers"
export {
  DIE_RAIL_CAPACITANCE_FARADS,
  DIE_RAIL_CAPACITANCE_WARNING,
  type DieDecoupling,
  type DieRailPair,
  dieRailPairs,
  type PackageRails,
  packageRails,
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
export { captureIbisSources, loadModelSource, relativeFile } from "./source"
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
