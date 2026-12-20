import {expect,test} from 'bun:test'
import {STEFAN_BOLTZMANN} from '../../src/physics/contract'
import {
  STANDARD_PRESSURE_PA,WATER_PHASE,applyHeat,boilingPoint,checkPhaseGraph,checkPhaseMaterial,enthalpyAt,heatBetween,
  phaseMaterial,phaseNode,phaseThresholds,pressureRange,quasiStaticMeltDepth,radiativeBoundaryPower,radiativeEquilibriumK,
  seriesConductance,slabConductance,stateFromEnthalpy,stefanNumber,stepPhaseGraph,stablePhaseTimestep,
  thermalInventory,vaporPressure
} from '../../src/physics/impact/phase'
import type {PhaseGraph,PhaseNode} from '../../src/physics/impact/phase'

const W = WATER_PHASE
const node = (temperatureK: number, massKg = 1, extra: Partial<Parameters<typeof phaseNode>[0]> = {}) => phaseNode({massKg, material: W, temperatureK, ...extra})
const totalH = (nodes: readonly PhaseNode[]) => nodes.reduce((sum, n) => sum + n.massKg * n.enthalpyJPerKg, 0)
const temp = (n: PhaseNode) => stateFromEnthalpy(n.material, n.enthalpyJPerKg, n.pressurePa).temperatureK

// 1. materials
test('a phase material is validated, frozen and a copy of its spec', () => {
  const spec = {solidHeatCapacityJPerKgK: 900, liquidHeatCapacityJPerKgK: 1200, vaporHeatCapacityJPerKgK: 800, meltingK: 1500, fusionJPerKg: 4e5, boilingReferenceK: 3000, vaporizationJPerKg: 5e6, specificGasConstantJPerKgK: 150}
  const m = phaseMaterial(spec)
  expect(Object.isFrozen(m)).toBe(true)
  expect(m.boilingReferencePa).toBe(STANDARD_PRESSURE_PA)
  expect(m.name).toBe('material')
  expect(Object.isFrozen(spec)).toBe(false)
  expect(checkPhaseMaterial(spec)).toEqual([])
  expect(checkPhaseMaterial({...spec, boilingReferenceK: 1000})).toEqual(['boilingReferenceK must exceed meltingK'])
  expect(checkPhaseMaterial({...spec, criticalK: 2000})).toEqual(['criticalK must exceed boilingReferenceK'])
  expect(checkPhaseMaterial({...spec, fusionJPerKg: -1, meltingK: NaN}).length).toBe(2)
  expect(() => phaseMaterial({...spec, fusionJPerKg: 0})).toThrow(/fusionJPerKg/)
})

// 2. pressure-dependent boiling
test('boiling point follows pressure and is exact at the reference point', () => {
  expect(boilingPoint(W)).toBeCloseTo(373.15, 10)
  expect(boilingPoint(W, 2 * STANDARD_PRESSURE_PA)).toBeGreaterThan(boilingPoint(W))
  expect(boilingPoint(W, .5 * STANDARD_PRESSURE_PA)).toBeLessThan(boilingPoint(W))
  // IAPWS steam table: 393.4 K at 2 atm (202.65 kPa), 354.5 K at 50 kPa, 319 K at 10.13 kPa. The model is within a few kelvin.
  expect(Math.abs(boilingPoint(W, 202650) - 393.4)).toBeLessThan(1)
  expect(Math.abs(boilingPoint(W, 50000) - 354.5)).toBeLessThan(1.5)
  expect(Math.abs(boilingPoint(W, 10132.5) - 319)).toBeLessThan(3)
  expect(boilingPoint(W, 0)).toBeNaN(); expect(boilingPoint(W, -5)).toBeNaN(); expect(boilingPoint(W, NaN)).toBeNaN()
})

test('vapour pressure inverts the boiling point and the liquid range is bounded', () => {
  for (const p of [2e3, 1e4, STANDARD_PRESSURE_PA, 1e6, 1e7]) expect(vaporPressure(W, boilingPoint(W, p))).toBeCloseTo(p, 4 - Math.log10(p) + 6)
  expect(vaporPressure(W, 0)).toBeNaN()
  const {minPa, maxPa} = pressureRange(W)
  expect(minPa).toBeCloseTo(vaporPressure(W, W.meltingK), 6)
  expect(minPa).toBeGreaterThan(100); expect(minPa).toBeLessThan(2000)
  expect(maxPa).toBeGreaterThan(1e7); expect(maxPa).toBeLessThan(5e7)
  expect(() => phaseThresholds(W, minPa * .9)).toThrow(/no liquid/)
  expect(() => phaseThresholds(W, maxPa * 1.1)).toThrow(/no liquid/)
  expect(phaseThresholds(W, minPa * 1.01).boilK).toBeGreaterThan(W.meltingK)
  expect(phaseThresholds(W, maxPa * .99).boilK).toBeLessThan(W.criticalK!)
  expect(() => phaseThresholds(W, NaN)).toThrow()
})

// 3. reversible enthalpy with two plateaus
test('enthalpy has two latent plateaus whose widths are the latent heats', () => {
  const th = phaseThresholds(W)
  expect(enthalpyAt(W, {temperatureK: 273.15})).toBe(0)
  expect(enthalpyAt(W, {temperatureK: 273.15, latentFraction: 1})).toBe(W.fusionJPerKg)
  expect(enthalpyAt(W, {temperatureK: 273.15, latentFraction: .5})).toBe(W.fusionJPerKg / 2)
  expect(enthalpyAt(W, {temperatureK: th.boilK, latentFraction: 1}) - enthalpyAt(W, {temperatureK: th.boilK, latentFraction: 0})).toBeCloseTo(W.vaporizationJPerKg, 6)
  expect(enthalpyAt(W, {temperatureK: 253.15})).toBeCloseTo(-20 * W.solidHeatCapacityJPerKgK, 9)
  expect(enthalpyAt(W, {temperatureK: 323.15})).toBeCloseTo(W.fusionJPerKg + 50 * W.liquidHeatCapacityJPerKgK, 9)
  expect(enthalpyAt(W, {temperatureK: 273.15, latentFraction: 1.5})).toBeNaN()
  expect(enthalpyAt(W, {temperatureK: -1})).toBeNaN()
  expect(enthalpyAt(W, {temperatureK: NaN})).toBeNaN()
})

test('enthalpy to state and back is the identity across both plateaus and pressures', () => {
  for (const pressure of [3e3, 5e4, STANDARD_PRESSURE_PA, 5e6]) {
    const th = phaseThresholds(W, pressure), lo = -W.solidHeatCapacityJPerKgK * W.meltingK + 1, hi = th.boilEndJPerKg + 1e6
    let last = -Infinity
    for (let i = 0; i <= 400; i++) {
      const h = lo + (hi - lo) * i / 400
      const s = stateFromEnthalpy(W, h, pressure)
      expect(s.enthalpyJPerKg).toBe(h)
      expect(s.solidFraction + s.liquidFraction + s.vaporFraction).toBeCloseTo(1, 12)
      expect(s.temperatureK).toBeGreaterThanOrEqual(last)
      last = s.temperatureK
      const again = enthalpyAt(W, {temperatureK: s.temperatureK, latentFraction: s.phase === 'melting' ? s.liquidFraction : s.phase === 'boiling' ? s.vaporFraction : s.phase === 'vapor' ? 1 : s.phase === 'liquid' && s.temperatureK === th.meltK ? 1 : 0}, pressure)
      expect(Math.abs(again - h)).toBeLessThan(1e-6 * Math.max(1, Math.abs(h)))
    }
  }
})

test('state labels, plateau temperatures and fractions', () => {
  const th = phaseThresholds(W)
  expect(stateFromEnthalpy(W, -1000).phase).toBe('solid')
  const melting = stateFromEnthalpy(W, W.fusionJPerKg * .25)
  expect(melting).toMatchObject({phase: 'melting', temperatureK: 273.15, solidFraction: .75, liquidFraction: .25, vaporFraction: 0})
  expect(stateFromEnthalpy(W, W.fusionJPerKg + 1000).phase).toBe('liquid')
  const boiling = stateFromEnthalpy(W, th.boilStartJPerKg + W.vaporizationJPerKg * .4)
  expect(boiling.phase).toBe('boiling'); expect(boiling.temperatureK).toBeCloseTo(th.boilK, 12)
  expect(boiling.liquidFraction).toBeCloseTo(.6, 12); expect(boiling.vaporFraction).toBeCloseTo(.4, 12)
  expect(stateFromEnthalpy(W, th.boilEndJPerKg + 2010 * 50)).toMatchObject({phase: 'vapor', vaporFraction: 1})
  expect(stateFromEnthalpy(W, th.boilEndJPerKg + 2010 * 50).temperatureK).toBeCloseTo(th.boilK + 50, 9)
  expect(stateFromEnthalpy(W, -1e9).temperatureK).toBe(0)
  expect(stateFromEnthalpy(W, NaN).temperatureK).toBeNaN()
  // a lower pressure boils sooner, with a lower plateau
  expect(phaseThresholds(W, 2e4).boilK).toBeLessThan(th.boilK)
  expect(phaseThresholds(W, 2e4).boilStartJPerKg).toBeLessThan(th.boilStartJPerKg)
})

// 4. heat budgets
test('heat from cold ice to hot steam is the sum of five legs and is antisymmetric', () => {
  const q = heatBetween(W, {temperatureK: 253.15}, {temperatureK: 473.15})
  expect(q).toBeCloseTo(2090 * 20 + 333550 + 4186 * 100 + 2.256e6 + 2010 * 100, 6)
  expect(heatBetween(W, {temperatureK: 473.15}, {temperatureK: 253.15})).toBeCloseTo(-q, 6)
  // the same trip at 2 atm has a hotter, longer liquid leg
  expect(heatBetween(W, {temperatureK: 253.15}, {temperatureK: 473.15}, 202650)).toBeGreaterThan(q - 2010 * 20)
  expect(heatBetween(W, {temperatureK: 300}, {temperatureK: NaN})).toBeNaN()
})

test('applyHeat lands on a plateau, passes through it and returns on cooling', () => {
  const start = {temperatureK: 263.15}
  const q = heatBetween(W, start, {temperatureK: 273.15}) // ice to its melting point
  const half = applyHeat(W, start, q + W.fusionJPerKg / 2)
  expect(half.phase).toBe('melting'); expect(half.temperatureK).toBe(273.15); expect(half.liquidFraction).toBeCloseTo(.5, 12)
  const hot = applyHeat(W, half, W.fusionJPerKg / 2 + W.liquidHeatCapacityJPerKgK * 30)
  expect(hot.phase).toBe('liquid'); expect(hot.temperatureK).toBeCloseTo(303.15, 9)
  const back = applyHeat(W, hot, -(W.fusionJPerKg / 2 + W.liquidHeatCapacityJPerKgK * 30))
  expect(back.enthalpyJPerKg).toBeCloseTo(half.enthalpyJPerKg, 6); expect(back.liquidFraction).toBeCloseTo(.5, 12)
})

// 5. links
test('conductance helpers', () => {
  expect(slabConductance(3, 2, .5)).toBe(12)
  expect(slabConductance(3, 2, 0)).toBeNaN(); expect(slabConductance(-1, 2, 1)).toBeNaN()
  expect(seriesConductance(6, 3)).toBeCloseTo(2, 12)
  expect(seriesConductance(5)).toBe(5)
  expect(seriesConductance(4, 0)).toBe(0)
  expect(seriesConductance()).toBeNaN(); expect(seriesConductance(1, -1)).toBeNaN(); expect(seriesConductance(1, Infinity)).toBeNaN()
})

// 6. radiative boundary
test('radiative boundary power vanishes at equilibrium and has the Stefan–Boltzmann scale', () => {
  const dark = {areaM2: 2, emissivity: .8, environmentK: 3}
  expect(radiativeBoundaryPower(dark, 3)).toBeCloseTo(0, 12)
  expect(radiativeBoundaryPower(dark, 1000)).toBeCloseTo(-.8 * STEFAN_BOLTZMANN * 2 * (1000 ** 4 - 3 ** 4), 3)
  expect(radiativeBoundaryPower(dark, 3.01)).toBeLessThan(0); expect(radiativeBoundaryPower(dark, 2)).toBeGreaterThan(0)
  const lit = {areaM2: 1, emissivity: .9, environmentK: 0, absorbedWm2: 340}
  const eq = radiativeEquilibriumK(lit)
  expect(eq).toBeCloseTo((340 / (.9 * STEFAN_BOLTZMANN)) ** .25, 9)
  expect(radiativeBoundaryPower(lit, eq)).toBeCloseTo(0, 6)
  expect(radiativeEquilibriumK({areaM2: 1, emissivity: 0, environmentK: 4})).toBeNaN()
  expect(radiativeBoundaryPower({areaM2: 1, emissivity: 0, environmentK: 4, absorbedWm2: 10}, 500)).toBe(10)
})

// 7. stable timestep
test('stable timestep is the smallest capacity over conductance, scaled by safety', () => {
  const a = node(300, 2), b = node(300, 10)
  const graph: PhaseGraph = {nodes: [a, b], links: [{a: 0, b: 1, conductanceWpK: 50}]}
  const cMin = 2010 // steam is the smallest heat capacity of water
  expect(stablePhaseTimestep(graph, 1)).toBeCloseTo(2 * cMin / 50, 9)
  expect(stablePhaseTimestep(graph)).toBeCloseTo(cMin / 50, 9)
  expect(stablePhaseTimestep({nodes: [a, b], links: []})).toBe(Infinity)
  // two links at one node add up
  const three: PhaseGraph = {nodes: [a, b, node(300, 100)], links: [{a: 0, b: 1, conductanceWpK: 50}, {a: 0, b: 2, conductanceWpK: 150}]}
  expect(stablePhaseTimestep(three, 1)).toBeCloseTo(2 * cMin / 200, 9)
  // a hot radiating node adds 4εσA·T³ to its conductance
  const hot = node(1000, 1, {boundary: {areaM2: 1, emissivity: 1, environmentK: 0}})
  expect(stablePhaseTimestep({nodes: [hot], links: []}, 1)).toBeCloseTo(cMin / (4 * STEFAN_BOLTZMANN * 1000 ** 3), 9)
  expect(() => stablePhaseTimestep(graph, 0)).toThrow(/safety/)
  expect(() => stablePhaseTimestep(graph, 1.5)).toThrow(/safety/)
})

// 8. conservative step
test('graph validation names the problem; stepping an invalid graph throws', () => {
  const bad: PhaseGraph = {nodes: [node(300), {...node(300), massKg: 0}], links: [{a: 0, b: 5, conductanceWpK: 1}, {a: 1, b: 1, conductanceWpK: 1}, {a: 0, b: 1, conductanceWpK: -2}]}
  const issues = checkPhaseGraph(bad)
  expect(issues.some(s => /node 1: massKg/.test(s))).toBe(true)
  expect(issues.some(s => /link 0: node index/.test(s))).toBe(true)
  expect(issues.some(s => /link 1: connects a node to itself/.test(s))).toBe(true)
  expect(issues.some(s => /link 2: conductanceWpK/.test(s))).toBe(true)
  expect(() => stepPhaseGraph(bad, 1)).toThrow(/invalid phase graph/)
  expect(() => stepPhaseGraph({nodes: [node(300)], links: []}, -1)).toThrow(/dtS/)
  expect(() => stepPhaseGraph({nodes: [node(300)], links: []}, 1, {maxSubsteps: 0})).toThrow(/maxSubsteps/)
  expect(checkPhaseGraph({nodes: [{...node(300), pressurePa: 1}], links: []})[0]).toMatch(/no liquid/)
})

test('conduction between two nodes conserves enthalpy and ends at the mass-weighted temperature', () => {
  const graph: PhaseGraph = {nodes: [node(350, 1), node(290, 3)], links: [{a: 0, b: 1, conductanceWpK: 20}]}
  const before = totalH(graph.nodes), snapshot = JSON.stringify(graph)
  const r = stepPhaseGraph(graph, 5e4)
  expect(JSON.stringify(graph)).toBe(snapshot) // input untouched
  expect(r.truncated).toBe(false); expect(r.elapsedS).toBe(5e4)
  expect(Math.abs(totalH(r.nodes) - before)).toBeLessThan(1e-9 * Math.abs(before))
  expect(temp(r.nodes[0])).toBeCloseTo((350 + 3 * 290) / 4, 4); expect(temp(r.nodes[1])).toBeCloseTo((350 + 3 * 290) / 4, 4)
  expect(r.ledger.absorbedJ).toBe(0); expect(r.ledger.emittedJ).toBe(0)
  expect(Math.abs(r.ledger.enthalpyChangeJ)).toBeLessThan(1e-6)
  expect(r.ledger.conductedJ).toBeGreaterThan(0)
  expect(r.graph.links).toBe(graph.links)
})

test('a network conserves total enthalpy through melting and boiling and keeps a maximum principle', () => {
  const nodes = [node(200, 2), node(273.15, 1, {latentFraction: .5}), node(373.15, 4, {latentFraction: .3}), node(900, .5), node(150, 6), node(320, 3)]
  const links = [[0, 1, 30], [1, 2, 80], [2, 3, 15], [3, 4, 7], [4, 5, 60], [5, 0, 25], [1, 5, 40]].map(([a, b, g]) => ({a, b, conductanceWpK: g}))
  const graph: PhaseGraph = {nodes, links}, before = totalH(nodes), tMin = Math.min(...nodes.map(temp)), tMax = Math.max(...nodes.map(temp))
  const dt = stablePhaseTimestep(graph)
  let current = graph
  for (let i = 0; i < 40; i++) {
    const r = stepPhaseGraph(current, dt * 7.3)
    current = r.graph
    for (const n of current.nodes) { expect(temp(n)).toBeGreaterThanOrEqual(tMin - 1e-9); expect(temp(n)).toBeLessThanOrEqual(tMax + 1e-9) }
  }
  expect(Math.abs(totalH(current.nodes) - before)).toBeLessThan(1e-10 * Math.max(1, Math.abs(before)) + 1e-3)
  // the hot corner has boiled off into the others: no node is hotter than it started
  expect(Math.max(...current.nodes.map(temp))).toBeLessThan(tMax)
})

test('a melting node stays on the plateau while its neighbour pours heat in', () => {
  const ice = node(273.15, 100), reservoir = node(300, 1e9)
  let graph: PhaseGraph = {nodes: [ice, reservoir], links: [{a: 0, b: 1, conductanceWpK: 100}]}
  const steps: number[] = []
  for (let i = 0; i < 10; i++) {
    graph = stepPhaseGraph(graph, 500).graph
    steps.push(stateFromEnthalpy(W, graph.nodes[0].enthalpyJPerKg).liquidFraction)
    const s = stateFromEnthalpy(W, graph.nodes[0].enthalpyJPerKg)
    if (s.phase === 'melting') expect(s.temperatureK).toBe(273.15)
  }
  expect(steps[0]).toBeGreaterThan(0); expect(steps[0]).toBeLessThan(1)
  for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeGreaterThanOrEqual(steps[i - 1])
  // 100 W/K · 26.85 K for 500 s, over the fusion heat, is the melted fraction after the first interval
  expect(steps[0]).toBeCloseTo(100 * 26.85 * 500 / (100 * W.fusionJPerKg), 3)
})

test('a boiling node absorbs the vaporisation heat at a pressure-dependent temperature', () => {
  for (const pressure of [STANDARD_PRESSURE_PA, 2e4]) {
    const water = node(300, 1, {pressurePa: pressure}), reservoir = node(700, 1e9, {pressurePa: pressure})
    let graph: PhaseGraph = {nodes: [water, reservoir], links: [{a: 0, b: 1, conductanceWpK: 2}]}
    const tb = phaseThresholds(W, pressure).boilK
    let sawBoiling = false
    for (let i = 0; i < 400 && stateFromEnthalpy(W, graph.nodes[0].enthalpyJPerKg, pressure).phase !== 'vapor'; i++) {
      graph = stepPhaseGraph(graph, 200).graph
      const s = stateFromEnthalpy(W, graph.nodes[0].enthalpyJPerKg, pressure)
      if (s.phase === 'boiling') { sawBoiling = true; expect(s.temperatureK).toBeCloseTo(tb, 9) }
    }
    expect(sawBoiling).toBe(true)
    expect(stateFromEnthalpy(W, graph.nodes[0].enthalpyJPerKg, pressure).phase).toBe('vapor')
  }
})

test('a radiating node closes its energy ledger and never passes its equilibrium temperature', () => {
  const boundary = {areaM2: 4, emissivity: .9, environmentK: 20, absorbedWm2: 50}
  const eq = radiativeEquilibriumK(boundary)
  const n = node(1500, 50, {boundary})
  let graph: PhaseGraph = {nodes: [n], links: []}
  let absorbed = 0, emitted = 0
  const before = totalH(graph.nodes)
  for (let i = 0; i < 6; i++) {
    const r = stepPhaseGraph(graph, 2e5)
    graph = r.graph; absorbed += r.ledger.absorbedJ; emitted += r.ledger.emittedJ
    expect(Math.abs(r.ledger.closureErrorJ)).toBeLessThan(1e-9 * Math.abs(r.ledger.enthalpyChangeJ) + 1e-3)
    expect(temp(graph.nodes[0])).toBeGreaterThanOrEqual(eq - 1e-9)
  }
  expect(Math.abs(totalH(graph.nodes) - before - (absorbed - emitted))).toBeLessThan(1e-9 * Math.abs(before) + 1e-3)
  expect(temp(graph.nodes[0])).toBeLessThan(1500)
  expect(emitted).toBeGreaterThan(absorbed)
})

test('a cold radiating node warms to its equilibrium and stops, even with one huge step', () => {
  const boundary = {areaM2: 1, emissivity: 1, environmentK: 0, absorbedWm2: 1361 / 4}
  const eq = radiativeEquilibriumK(boundary)
  expect(eq).toBeGreaterThan(200); expect(eq).toBeLessThan(300)
  const r = stepPhaseGraph({nodes: [node(10, 1, {boundary})], links: []}, 1e9)
  expect(temp(r.nodes[0])).toBeCloseTo(eq, 3)
  expect(temp(r.nodes[0])).toBeLessThanOrEqual(eq + 1e-9)
  const again = stepPhaseGraph(r.graph, 1e6)
  expect(Math.abs(again.ledger.enthalpyChangeJ)).toBeLessThan(10)
})

test('a node radiating to an environment at the melting point freezes no further than the top of the plateau', () => {
  // equilibrium at the melting point: cooling liquid stops at fraction 1 (just liquid), not part-way through the plateau
  const boundary = {areaM2: 1, emissivity: 1, environmentK: 273.15}
  const r = stepPhaseGraph({nodes: [node(300, 1, {boundary})], links: []}, 1e9)
  expect(r.nodes[0].enthalpyJPerKg).toBeCloseTo(W.fusionJPerKg, 3)
})

test('zero time, truncation and long idle steps', () => {
  const graph: PhaseGraph = {nodes: [node(350), node(290)], links: [{a: 0, b: 1, conductanceWpK: 5}]}
  const zero = stepPhaseGraph(graph, 0)
  expect(zero.substeps).toBe(0); expect(zero.nodes.map(n => n.enthalpyJPerKg)).toEqual(graph.nodes.map(n => n.enthalpyJPerKg))
  expect(zero.nodes[0]).not.toBe(graph.nodes[0])
  const cut = stepPhaseGraph(graph, 1e6, {maxSubsteps: 3})
  expect(cut.truncated).toBe(true); expect(cut.substeps).toBe(3); expect(cut.elapsedS).toBeLessThan(1e6); expect(cut.elapsedS).toBeGreaterThan(0)
  // an isolated node with no boundary takes one substep however long
  expect(stepPhaseGraph({nodes: [node(300)], links: []}, 1e12).substeps).toBe(1)
})

// 9. inventory
test('the inventory splits enthalpy into sensible and latent parts and counts mass by phase', () => {
  const nodes = [node(250, 2), node(273.15, 4, {latentFraction: .25}), node(320, 1), node(373.15, 2, {latentFraction: .5}), node(500, 1)]
  const inv = thermalInventory(nodes)
  expect(inv.massKg).toBe(10)
  expect(inv.solidKg).toBeCloseTo(2 + 3, 12); expect(inv.liquidKg).toBeCloseTo(1 + 1 + 1 + 0, 12); expect(inv.vaporKg).toBeCloseTo(1 + 1, 12)
  expect(inv.solidKg + inv.liquidKg + inv.vaporKg).toBeCloseTo(inv.massKg, 12)
  expect(inv.fusionStoredJ).toBeCloseTo(W.fusionJPerKg * 5, 6) // liquid and vapour mass
  expect(inv.vaporizationStoredJ).toBeCloseTo(W.vaporizationJPerKg * 2, 6)
  expect(inv.sensibleJ + inv.fusionStoredJ + inv.vaporizationStoredJ).toBeCloseTo(inv.enthalpyJ, 3)
  expect(inv.enthalpyJ).toBeCloseTo(totalH(nodes), 6)
  expect(thermalInventory([])).toMatchObject({massKg: 0, enthalpyJ: 0})
})

// 10. analytic check of the front
test('Stefan number and quasi-static melt depth', () => {
  expect(stefanNumber(4186, 10, 333550)).toBeCloseTo(.12549, 4)
  expect(stefanNumber(4186, -1, 333550)).toBeNaN(); expect(stefanNumber(0, 1, 1)).toBeNaN()
  const spec = {conductivityWpmK: .6, densityKgM3: 1000, latentJPerKg: 333550, wallK: 278.15, meltK: 273.15}
  expect(quasiStaticMeltDepth(spec, 0)).toBe(0)
  expect(quasiStaticMeltDepth({...spec, wallK: 270}, 100)).toBe(0)
  expect(quasiStaticMeltDepth(spec, 4e4)).toBeCloseTo(4 * quasiStaticMeltDepth(spec, 1e4) / 2, 12) // √t
  expect(quasiStaticMeltDepth({...spec, densityKgM3: 0}, 1)).toBeNaN()
})

test('the enthalpy chain reproduces the quasi-static melt front at a small Stefan number', () => {
  const k = .6, rho = 1000, dx = 2e-3, area = 1, cells = 40, wallK = 278.15
  expect(stefanNumber(W.liquidHeatCapacityJPerKgK, wallK - W.meltingK, W.fusionJPerKg)).toBeLessThan(.1)
  const nodes: PhaseNode[] = [node(wallK, 1e9)] // an isothermal wall: a reservoir too heavy to cool
  for (let i = 0; i < cells; i++) nodes.push(node(273.15, rho * area * dx))
  const links = [{a: 0, b: 1, conductanceWpK: slabConductance(k, area, dx / 2)}]
  for (let i = 1; i < cells; i++) links.push({a: i, b: i + 1, conductanceWpK: slabConductance(k, area, dx)})
  let graph: PhaseGraph = {nodes, links}
  const depth = (g: PhaseGraph) => g.nodes.slice(1).reduce((sum, n) => sum + Math.min(1, Math.max(0, n.enthalpyJPerKg / W.fusionJPerKg)) * dx, 0)
  let time = 0
  const checks = [1e4, 2.5e4, 5e4]
  for (const t of checks) {
    graph = stepPhaseGraph(graph, t - time).graph; time = t
    const reference = quasiStaticMeltDepth({conductivityWpmK: k, densityKgM3: rho, latentJPerKg: W.fusionJPerKg, wallK, meltK: W.meltingK}, t)
    expect(depth(graph) / reference).toBeGreaterThan(.93); expect(depth(graph) / reference).toBeLessThan(1.02)
  }
  // the melt front is the only place with a partial fraction: ahead of it every cell is still ice at the melting point
  const last = graph.nodes.at(-1)!
  expect(last.enthalpyJPerKg).toBe(0)
})
