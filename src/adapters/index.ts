/**
 * adapters — the `/node` entry. The only module allowed to import node:*.
 * Owns: createNativeSolver (ngspice temp workdir lifecycle, execFile, output collection)
 * and loadIbisSources (project file reads and caller-provided fetching).
 * Imports: kernel, solver (types), buffers (IbisSources), board (CircuitJson).
 * Package export "./node" points straight here — no src/node.ts pass-through.
 */

export { loadIbisSources } from "./ibis-fs"
export { createNativeSolver, type NativeSolverOptions } from "./native-solver"
