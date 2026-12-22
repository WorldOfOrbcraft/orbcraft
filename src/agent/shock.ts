import {benchmarkSolution, cellCentres, createBenchmarkTube, exactCellAverages, profileErrors,
  runShockTube, SHOCK_TUBE_BENCHMARKS, shockTubeBenchmark, stateFields,
  type ShockTubeBenchmarkId, type ShockTubeField} from '../physics/impact/shockTube'
import {AgentFault, fields, record, type AgentData} from './contracts'
import {agentProfile} from './profile'

/** Run a bounded SI shock-tube benchmark and compare with cell-averaged Riemann data. */
export function inspectShock(input: unknown): AgentData {
  record(input, 'shock')
  fields(input, ['benchmark', 'profile', 'cells', 'fields'], 'shock')
  if (typeof input.benchmark !== 'string' || !SHOCK_TUBE_BENCHMARKS.some(b => b.id === input.benchmark))
    throw new AgentFault('invalid_input', 'Unknown shock benchmark')
  const {mode} = agentProfile(input.profile)
  const cells = input.cells === undefined ? (mode === 'offline' ? 256 : 96) : input.cells
  if (typeof cells !== 'number' || !Number.isInteger(cells) || cells < 16 || cells > 512)
    throw new AgentFault('invalid_input', 'cells must be an integer in 16..512')
  if (input.fields !== undefined && typeof input.fields !== 'boolean')
    throw new AgentFault('invalid_input', 'fields must be a boolean')

  const benchmark = shockTubeBenchmark(input.benchmark as ShockTubeBenchmarkId)
  const order = mode === 'offline' ? 2 : 1
  const maxSteps = 4096
  const run = runShockTube(createBenchmarkTube(benchmark, cells), {endTime: benchmark.endTime, order,
    scheme: 'hllc', cfl: .5, maxSteps, leftBoundary: benchmark.leftBoundary, rightBoundary: benchmark.rightBoundary})
  const numeric = stateFields(run.state)
  const exact = exactCellAverages(benchmarkSolution(benchmark), {cells, length: benchmark.length,
    discontinuity: benchmark.discontinuity, time: run.state.time})
  const keys: ShockTubeField[] = ['density', 'velocity', 'pressure', 'momentum', 'energy']
  const errors = Object.fromEntries(keys.map(key => {
    const error = profileErrors(numeric[key], exact[key], run.state.dx)
    return [key, {...error, relativeL1: exact[key].some(value => value !== 0) ? error.relativeL1 : null}]
  }))
  const bounds = Object.fromEntries(keys.map(key => [key, {min: Math.min(...numeric[key]), max: Math.max(...numeric[key])}]))
  const arrays = (values: typeof numeric) => Object.fromEntries(keys.map(key => [key, Array.from(values[key])]))
  return {shock: {
    benchmark: benchmark.id, title: benchmark.title, pattern: benchmark.pattern, profile: mode, cells,
    model: 'one-dimensional ideal-gas Euler equations', scheme: 'hllc', order, cfl: .5,
    maxSteps, steps: run.steps, ok: run.ok, reason: run.reason ?? null,
    timeS: run.state.time, targetTimeS: benchmark.endTime, dxM: run.state.dx,
    boundaries: {left: benchmark.leftBoundary, right: benchmark.rightBoundary},
    units: {position: 'm', time: 's', density: 'kg/m^3', velocity: 'm/s', pressure: 'Pa',
      momentum: 'kg/(m^2 s)', energy: 'J/m^3', conservation: 'per unit cross-sectional area'},
    diagnostics: {bounds, errors, initialTotals: run.initialTotals, finalTotals: run.finalTotals,
      netInflow: run.netInflow, conservationError: run.conservationError,
      reference: 'Exact infinite-domain Riemann solution, cell-averaged with 32 midpoint samples; boundary reflections are not represented.',
      errorUnits: 'L1: field unit times m; L2: field unit times sqrt(m); Linf: field unit; relativeL1: dimensionless'},
    ...(input.fields ? {fields: {x: Array.from(cellCentres(run.state)), numeric: arrays(numeric), exact: arrays(exact)}} : {})
  }}
}
