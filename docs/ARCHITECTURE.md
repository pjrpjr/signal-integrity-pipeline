# Signal-integrity pipeline architecture

`RoutedPipelineSolver` is the public entry. It consumes Circuit JSON source records
from RFC #28. `pipeline/signals.ts` (`prepareChannelSimulationById`) groups channel simulations and derives
private settings and native declarations, one channel simulation per planning step. The lowered
transient records are private and never appear in the input Circuit JSON.

The stack retains Circuit JSON validation, physical stackup and stimulus helpers, IBIS asset loading and the ngspice adapter.
Declare transient channels in Circuit JSON. Signal preparation validates endpoint topology, selected IBIS capabilities,
timing, pseudo-random binary sequence (PRBS) patterns and declared aggressor states.
TransientChannelSimulationPlanSolver lowers each declared channel simulation into immutable inputs for copper geometry extraction and channel netlist generation.
Ideal wires, named nets and internal pin ties form the source groups used by SPICE.
A named net can span the extracted traces connecting its own contacts, including multipoint ideal junctions.
Channel planning and netlist generation use the same receiver graph. Its paths traverse ideal junctions, extracted traces and series passives.
Rail shunts and differential terminations stay outside those paths, including terminations attached by both copper and ideal wires.
Each extracted trace keeps both physical contacts. The netlist stage checks their selected models and detects signal contacts tied to ground.
Removing an extracted trace or series passive from the receiver graph must disconnect its two ends.
An alternate path reports the physical contacts and distinguishes an entirely routed loop from a bypass through ideal wiring.
`CopperGeometryExtractionSolver` models scoped traces, vias, reference pours, and pad contacts. It groups wires into sections with consistent nearby copper and reference surfaces.
`TransmissionLineRlgcSolver` screens nearby wire pairs for coupling and calculates per-unit-length RLGC matrices for each coupled group.
Planning validates the package matrices for the mapped pins and records any capacitance sign conversion and the source SHA-256. The package converter accepts scalar `[Pin]` and `[Package]` values and local lumped `[Define Package Model]` matrices with pipe comments. External `.pkg` lookup and distributed package sections are unsupported.

Physical pins in one merged package rail group share a board node. The channel netlist maps physical pins to one converter port when they share both a board node and a die node. The converter retains the physical branches and reduces parallel lossless inductors to an equivalent branch. `ChannelNetlistSolver` asks the IBIS converter for package-fed die rails. The converter leaves out the ideal die voltage sources and reports the board and die nodes. Using those nodes, `buffers/die-rails.ts` stamps an assumed `DIE_RAIL_CAPACITANCE_FARADS` capacitor across each distinct power and return pair fed through package inductance to stabilize the transient solve. IBIS 4.x provides no measured value for this capacitance. Scalar shunt capacitance uses the buffer’s pulldown reference, and a coupled package with separate ground banks uses circuit ground for its shared matrix reference.
The internal `ChannelNetlistSolver` uses the planner's lowered experiment for timing, allocates SPICE nodes and compiles one IBIS model per step through `@tscircuit/ibis-to-spice`. It publishes the node map, ideal electrical elements and compiled buffers with the IBIS assembly evidence.
`ChannelNetworkAssemblySolver` uses the copper geometry, extracted RLGC matrices and channel netlist to assemble a coupled ladder with via and oblique corrections and emit a SPICE deck.
Planning validates the shape and derived numeric stamps for optional `powerDelivery` before extraction. During channel netlist compilation, `simulation/power-delivery-rails.ts` uses the converter's rail metadata to apply the configured ball count to each physical pin. The converter stamps the equivalent package for non-default ball counts. The pipeline adds caller-supplied die decoupling or the assumed die capacitor using the converter's die nodes. At assembly, `simulation/power-delivery.ts` connects each active terminal to its board source or return through the vias. A terminal used by several pins or roles has one board connection and one power current probe. The via branch represents the parallel vias across all of the terminal's balls. Spreading inductance applies per connected terminal. Assembly records the resolved settings and bindings in `evidence.powerDelivery`. Rail probes carry units and a reference node, and the transient and Workbench signal views select driver and receiver voltage probes.

```mermaid
flowchart LR
  source["Circuit JSON SI records"] --> plan["pipeline: channel planning and declared aggressor states<br/>buffers: package admission, unlisted-pin hierarchy and passivity"]
  modelSources["IBIS sources"] --> plan
  plan --> manifest["Transient channel simulation plan manifest"]
  plan --> traceContacts["pipeline: trace contacts"]
  traceContacts --> sections["board: copper scope, straight sections and reference planes"]
  traceContacts --> groups["simulation: ideal source groups"]
  groups --> receiverPaths["pipeline: routed receiver paths"]
  sections --> fields["rlgc: quasi-TEM cross-sections and pair screening"]
  receiverPaths --> package["buffers + simulation: allocate board nodes and read package topology from the converter"]
  modelSources --> package
  package --> ports["simulation: group physical pins with shared board and die nodes"]
  ports --> netlist["buffers + simulation: compile the channel netlist, including package rails, die capacitance, probes and sources"]
  sections --> network["simulation: coupled ladders, via and oblique corrections, one deck"]
  delivery["optional power-delivery network input"] -->|"validate shape and stamp values"| plan
  delivery -->|"set ball counts and die decoupling"| netlist
  netlist -->|"converter rail metadata"| pdn["simulation: power-delivery deck binds rail pins, adds vias, plane capacitors and regulator"]
  pdn --> network
  fields --> network
  netlist --> network
  network --> transient["simulation: one native ngspice transient per channel simulation"]
  transient --> output["pipeline: captures and the sealed artifact ledger"]
  plan -->|"no channel simulations"| output
```

Module boundaries remain enforced by `check:modules`: modules import one another
through their index, never internals; imports are acyclic; only adapters import
Node facilities. Domain modules return owned artifacts. The pipeline ledger
rejects path collisions and seals files in sorted order. Channel simulations have separate
artifact prefixes.

`board` owns board validation, the copper scope, route sections and board drawings;
`buffers` owns vendor source bytes, pin/model selection and package assembly;
`extraction` owns cross-section field solves, route lines, pair coupling and matrix
checks; `simulation` owns declarations, electrical sources, node identity, the routed
deck and ngspice; `observation` reads native ngspice vectors; `solver` validates
native runs. `adapters` supplies explicit filesystem/process IO.

`buffers/package-model.ts` parses local IBIS package definitions;
`package-matrix.ts` validates the complete matrices and reduces unused floating
pins; `coupled-package.ts` emits the coupled lumped pi circuit. Admission runs
during channel simulation planning, before extraction. Assembly records selected matrices,
original self terms, unused pins, merged rail associations and the termination policy.
Unlisted pins follow the IBIS scalar hierarchy or implicit merged rail bus rules.
Core only checks declaration/model bindings, capabilities and routing. The converter still
supplies die buffers with its package omitted; the pipeline must then realize
the selected vendor package.

Tests use TSX for board reproductions. Synthetic engine responses exercise parsing
and drawing only; they are never claimed as native solver evidence.

The runtime imports the shared circuit-json schemas. Local validation must build the sibling RFC branch until circuit-json#983 is released. No absolute local dependency links are committed. TSX tests and examples use the built core directly.

Core#5286 emits JLC preset plating (0.018 mm), preserving explicit imported stackup plating; routed vias require it. RFC pours request ground escape routing with `unbroken`; the differential example uses manual paths and retains its original autorouter reproduction. Branched routes and cycles remain unsupported.

## RLGC in the routed pipeline

`TransmissionLineRlgcSolver` calls `calculateRlgc` for each unique routed cross-section. The route network consumes the resulting capacitance, inductance and loss coefficients when distributing electrical energy across cells. The routed root publishes its artifacts once all channel simulation stages complete.

## Routed coupling

`board` admits candidate nets within the requested scope radius, which defaults to 32 mm.
`extraction/route-coupling.ts` solves parallel pairs before assembling final
cross-sections; either normalized mutual C or L at least 0.5% retains the pair.
The selected scope and omitted pairs are recorded.

```mermaid
flowchart LR
  board[Physical routed copper] --> cap[Board candidate-net admission and reference slicing]
  cap --> pair[Extraction solved parallel pair screen]
  pair --> field[Extraction retained 2D cross-sections]
  field --> ladder[Simulation route-arc energy assembly]
  ladder --> native[Guarded serial native transient]
  native --> verdict[Candidate capture, unqualified]
```

## Inspectable routed compiler

Stage classes live with their domain knowledge. The plan solver calls
`prepareChannelSimulationById` once per channel simulation. Each planned
channel simulation is passed through the same six static top-level stages. The entire
`pipelineDef` exists before planning starts; no step creates stages at runtime.
`RoutedStageSolver` steps each domain algorithm across all planned channel simulations in
order, one domain item per step, and publishes an immutable array in planning
order. It is a `BaseSolver`, with no nested pipeline or child debugger rows.
The single `routedStages` tuple supplies the debugger order, tests, artifact
manifest and generated docs below.
Regenerate with `bun scripts/document-routed-stages.ts`.

<!-- routed-stages:start -->
| # | Stage solver |
|---|---|
| 1 | TransientChannelSimulationPlanSolver |
| 2 | CopperGeometryExtractionSolver |
| 3 | TransmissionLineRlgcSolver |
| 4 | ChannelNetlistSolver |
| 5 | ChannelNetworkAssemblySolver |
| 6 | ChannelTransientAnalysisSolver |

```mermaid
flowchart LR
  s0["TransientChannelSimulationPlanSolver<br/>Plan one transient channel simulation per step"]
  s1["CopperGeometryExtractionSolver<br/>All planned channel simulations, one item per step"]
  s2["TransmissionLineRlgcSolver<br/>All planned channel simulations, one item per step"]
  s3["ChannelNetlistSolver<br/>Compile one IBIS model per step"]
  s4["ChannelNetworkAssemblySolver<br/>All planned channel simulations, one item per step"]
  s5["ChannelTransientAnalysisSolver<br/>All planned channel simulations, one item per step"]
  s0 --> s1
  s1 --> s2
  s2 --> s3
  s3 --> s4
  s4 --> s5
  s5 <-->|"await RunSolver"| engine["local native ngspice"]
```

```mermaid
stateDiagram-v2
  [*] --> TransientChannelSimulationPlanSolver
  TransientChannelSimulationPlanSolver --> CopperGeometryExtractionSolver: all channel simulations completed
  CopperGeometryExtractionSolver --> TransmissionLineRlgcSolver: all channel simulations completed
  TransmissionLineRlgcSolver --> ChannelNetlistSolver: all channel simulations completed
  ChannelNetlistSolver --> ChannelNetworkAssemblySolver: all channel simulations completed
  ChannelNetworkAssemblySolver --> ChannelTransientAnalysisSolver: all channel simulations completed
  ChannelTransientAnalysisSolver --> [*]
  TransientChannelSimulationPlanSolver --> failed: invalid channel simulation input, including undeclared aggressors
  CopperGeometryExtractionSolver --> failed
  TransmissionLineRlgcSolver --> failed
  ChannelNetlistSolver --> failed
  ChannelNetworkAssemblySolver --> failed
  ChannelTransientAnalysisSolver --> failed
  failed --> [*]
```
<!-- routed-stages:end -->

`TransmissionLineRlgcSolver` owns its geometry-keyed BEM cache; completed snapshots contain
numeric coefficients without Maps or frequency callbacks. `routedSimulation`,
its bulk `extractRoutes` loop and caller-owned field cache are deleted. Segmentation
and ladder generators retain one canonical algorithm, also drained by existing
numerical primitive callers. Network stepping creates one route run's cells;
its final step assembles the coupled global matrices, oblique/via terms and deck.
One BEM solve is atomic. Route-arc energies store the nonzero entries integrated
from common slices across the R/L/skin/C/dielectric matrices. A non-dominant
shunt can require a dense modal realization.

Coupled series resistance uses a normalized reciprocal multiport. For
`S = diag(sqrt(Rii))`, its auxiliary node voltages are `x = S I`, its
unit-diagonal conductance matrix is `S^-1 R S^-1`, and opposite VCCS stamps
enforce `V = R I`. This congruence preserves signed mutual resistance and
passivity without dense inversion. Uncoupled rows use ordinary resistors.
The former zero-volt sensors and series CCVS chains lost numerical accuracy
at near-zero Foster voltages on large, weakly anchored neighbour networks.
Replacing that realization deliberately changes routed deck bytes and their
pins; field coefficients, loss poles, topology and solver tolerances stay fixed.

Causal skin loss is one coupled layer, not nine. Every Foster pole scales the
same matrix, so `Z(s) = z(s) S`. Rows without mutual terms keep scalar R || L pole
stages. Coupled rows share one normalized multiport: a series VCCS carries
`I = x / sqrt(Sii)`, the auxiliary KCL is `sum_j Sn_ij u_j = V / sqrt(Sii)`, and a
grounded unit Foster stage sequence gives `u = z(s) x`. The former per-pole multiports
and `K` layers stacked nine copies of the coupling graph, which caused 8.9M LU fill
on the DDR3 deck. Those auxiliary rows have no diagonal, so routed decks set
`pivrel=0.1`. `klu_refactor` reuses the pivots chosen on the first transient
iteration, and the default `1e-3` lets the first time point fail. The profiling that
found this is in PR #84.

Completed domain values are copied and frozen. Only the root folds the six stages'
`Produced` artifacts into `ArtifactLedger`; runtime timings stay in `stats`.
Original assumptions, coupling decisions, reference omissions, external ports,
model provenance, node maps, via/oblique policies and deck evidence remain visible.

The site's `Step` input starts at 0 for the initial board, then synchronizes to
stages 1–6, matching table rows 01–06. Entering a number
selects that retained stage until the next pipeline advance. Each flat stage
retains its last completed channel simulation's domain solver and final drawing; selecting
an earlier stage never recomputes it. Each domain solver draws its physical input
before its first step. Stage wrappers construct that domain solver when the inputs are ready,
and root transitions preview the incoming immutable input before the next step.
Fields preview the first physical cross-section without solving coefficients.
Pending transients show the board with probe marks and empty plot axes; curves
appear only after complete samples arrive. Future stages whose inputs are
incomplete draw the selected copper in neutral grey, and a problem with no planned
channel simulations shows the whole board with one quiet line. Values outside 0–6 are clamped silently; clicking
a table row also selects that stage. Selection lives in fixture component state.
The page starts with this input and the debugger; local asset loading remains,
while only blocking load, backend and solver errors appear inline.

Every stage draws in board millimetres, y up, inside one fixed camera per problem
(`routeView`): the selected copper and its endpoint parts (a large package only near
the copper), plus a pane slot on the side that brings the camera nearest 1.6:1. Every
stage and every failure shares that camera; failure reasons are written in the pane.
Nets are coloured by electrical connectivity, one hue per net, and a differential
channel's two legs are two shades of one hue. Channels, bit periods and pairs come from
`simulation_pcb_driver_receiver_channel` records. Copper keeps its real width, and its layer is in the stroke: top solid, inner
layers hollow, bottom dimmed. Each stage draws what it produced:

| Stage | Board | Pane |
|---|---|---|
| Transient channel simulation plan | selected nets, drivers as dots, receivers as rings | each net's routed length, to scale |
| Sections | sections in two tones of the net's hue, the route cut this step cased white, uncut copper grey | the same partition unrolled per net |
| Fields | solved copper coloured by Z0, an amber cut at the slice on screen | that slice's stack at one mm scale, Z0 of selected conductors, coupling bands sized by k, the Z0 scale |
| Channel netlist | compiled parts outlined, ▶ at drivers and ◁ at receivers along the trace | each net with its buffer glyphs |
| Network | coupling bands between parallel sections (width grows with k), cell ticks, modelled vias | cells and coupling unrolled per net |
| Transient | probe marks | an eye folded every two bit periods when the capture is long, else the window from the first activity; IBIS Vinl–Vinh of single-ended receivers as a band; above six far-end probes an envelope plus the worst curve; amber hatching while ngspice runs |

Only Z0 values, axis ticks, strip names and lengths, and a failure reason are written;
silkscreen text never reaches the picture. Every net, mark and curve carries its net
label, so the site can link them on hover.

`src/board/board-picture.ts` puts the real board under that drawing. `circuit-to-svg`
renders a dimmed top view (soldermask, pads, silkscreen lines) of only the records
near the camera, through a `viewport` equal to it. The overlay is graphics-debug's own
SVG, cropped by `viewBox` to the camera frame it finds in that SVG, so objects outside
the camera never move it. Both layers are letterboxed in the same box. The site
stacks the two layers; ctrl/⌘ + wheel zooms 1–20× and dragging pans, and after a
pause the visible region is re-rendered with labels at the same size. Hovering a
labelled object dims the others and names it. Stage drawings are cached per solver
state. Only the site, scripts and tests import the module, so `circuit-to-svg` stays a
development dependency outside the library bundle. Display sampling caps object counts;
numerical inputs and native samples remain complete.

`ChannelTransientAnalysisSolver` awaits one `solver.invoke` call in `_stepAsync`. Its
self-contained `.save` + `.tran` deck keeps KLU and Gear in native batch ngspice.
Native batch emits ASCII raw vectors (`SPICE_ASCIIRAWFILE=1`). Diagnostics, finite
samples, start and final simulated time are checked before publishing a capture.
Errors leave the stage failed without partial output. Native adapter instances
share a process queue and set OMP_NUM_THREADS=1. Large DDR3 transients remain
unverified. Completion is candidate evidence without independent convergence
qualification.

Async stepping uses solver-utils PR #62 at `127f17012c7c391005254993864b26801f418249`
through an integrity-locked pkg.pr.new URL. Switch to a release after #62 ships.

```mermaid
flowchart LR
  subgraph planner["TransientChannelSimulationPlanSolver"]
    packages["Validate IBIS package matrices"] --> prepare["Prepare channel and aggressor states"]
    prepare --> traces["Identify extracted trace contacts"]
    traces --> groups["Group ideal source contacts"]
    groups --> paths["Map ordered driver-to-receiver paths"]
  end
  board["Circuit JSON and channel declarations"] --> planner
  ibis["IBIS sources"] --> planner
  planner --> geometry["CopperGeometryExtractionSolver"]
  geometry --> transmissionLineRlgc["TransmissionLineRlgcSolver"]
  planner -->|Scoped board, trace contacts, receiver paths, supplies, passives, reference, run controls and IBIS sources| netlist["ChannelNetlistSolver (internal)"]
  netlist --> checks["Allocate nodes and check channel contacts and paths"]
  checks --> spice["Compile one IBIS model per step"]
  spice --> netlistOutput["Channel netlist and IBIS assembly"]
  geometry --> network["ChannelNetworkAssemblySolver"]
  transmissionLineRlgc --> network
  netlistOutput --> network
  network --> deck["SPICE deck"]
  deck --> transient["ChannelTransientAnalysisSolver"]
  transient --> capture["Raw-vector capture"]
  planner --> manifest["Transient channel simulation plan manifest"]
```

```mermaid
stateDiagram-v2
  [*] --> Ready
  Ready --> Planned: TransientChannelSimulationPlanSolver
  Planned --> GeometryReady: CopperGeometryExtractionSolver
  GeometryReady --> FieldsReady: TransmissionLineRlgcSolver
  Planned --> NetlistReady: compile the only model and publish in one step
  Planned --> CompilingModels: initialize a multi-model netlist and compile its first model
  CompilingModels --> CompilingModels: compile the next IBIS model
  CompilingModels --> NetlistReady: compile the final model and publish the netlist and IBIS assembly
  Planned --> Failed: invalid experiment or IBIS sources, missing contacts or reference, unsupported route or soldermask, or model 0 conversion failed
  CompilingModels --> Failed: IBIS conversion failed
  GeometryReady --> Failed: invalid cross-section geometry or material options
  Ready --> Failed: invalid input, conflicting IBIS model selections, invalid package matrices or undeclared aggressors
  FieldsReady --> NetworkReady: channel netlist and copper geometry available
  NetlistReady --> NetworkReady: routed RLGC matrices and copper geometry available
  NetworkReady --> DeckReady: ChannelNetworkAssemblySolver
  NetworkReady --> Failed: invalid network inputs
  DeckReady --> CaptureReady: ChannelTransientAnalysisSolver completes ngspice and reads the raw vectors
  DeckReady --> Failed: ngspice or capture parsing failed
  CaptureReady --> [*]
  Failed --> [*]
```

## 2D RLGC calculation

The internal `calculateRlgc` function in `src/rlgc/` calculates the per-unit-length matrices in input conductor order.
Capacitance (with dielectrics and in vacuum) is in F/m, external inductance is in H/m and DC resistance is in Ω/m.
For frequency `f` in Hz, multiply the dielectric loss coefficient (F/m) by `2πf` for conductance in S/m.
Multiply the skin resistance coefficient (Ω/m/√Hz) by `√f` for the high-frequency skin contribution in Ω/m.
The calculation also returns the conductor-only skin coefficient, obtained with fixed reference planes.

Interfaces in a half-space extend by the requested number of cross-section spans. Between two reference planes, padding is measured in the lateral field decay length (plane spacing divided by π). Each shielded region is limited to 3072 boundary panels before dense matrix allocation.

```mermaid
flowchart LR
  crossSection["Cross-section geometry"] --> panels["Plan and build boundary panels"]
  panels --> fields["Calculate electrostatic fields and loss coefficients"]
  fields --> matrices["Check reciprocity and passivity"]
  matrices --> coefficients["Per-unit-length matrices"]
```

```mermaid
stateDiagram-v2
  [*] --> CrossSectionReady
  CrossSectionReady --> Meshed: valid geometry and panel budget
  CrossSectionReady --> CalculationFailed: invalid geometry, options or panel budget
  Meshed --> CoefficientsReady: finite, reciprocal and passive matrices
  Meshed --> CalculationFailed: singular, nonfinite, nonreciprocal or nonpassive matrices
  CoefficientsReady --> [*]
  CalculationFailed --> [*]
```

The native adapter waits for the executable to exit. The legacy caller-specified timeout and its dedicated diagnostic were removed. IBIS source validation continues to check paths and reject non-IBIS data. The previous byte-size limit was removed.

### Cosmos development backend

`vite.config.ts` installs `createSolverMiddleware` in Cosmos's Vite renderer.
The Cosmos UI listens on 127.0.0.1:5000; the renderer and API listen on
127.0.0.1:5050. The plugin's config hook overrides Cosmos 6's inline wildcard
host. The renderer URL is explicitly IPv4 loopback, matching the API's Host and
Origin checks. `createHttpSolver` is a browser-safe adapter inside `adapters`;
it adds no Node imports to the fixture graph.

```mermaid
stateDiagram-v2
  [*] --> validate: POST /api/run-solver
  validate --> rejected: invalid JSON / solver / paths / flags / origin
  validate --> queued: accepted request
  queued --> running: single slot available
  running --> completed: result and output files
  running --> failed: native error
  completed --> [*]: release slot and clean temp directory
  failed --> [*]: release slot and clean temp directory
  rejected --> [*]
```

Version probes share the queue, and the existing native adapter enforces
OMP_NUM_THREADS=1. The request cannot override tools or cwd. Local asset reads
are limited to the four known example IBIS filenames under `IBIS_MODEL_DIR`
and the AM3352 DDR3 sample board. `SI_DDR3_BOARD` selects an override at startup.
The backend resolves asset paths and reads the files at runtime.
