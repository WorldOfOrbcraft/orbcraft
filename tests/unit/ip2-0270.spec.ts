import {expect, test} from 'bun:test'
import * as three from '../../src/three'
import * as geometry from '../../src/three/localModel'
import type {StellarisGeometryRecipe, StellarisStellarRecipe} from '../../src/three/recipes'
import type {LocalModelRecipe, StellarObjectRecipe} from '../../src/three'

// lib-ip2-0270 (docs/ip-0270.md): the generic names, and the work-named ones kept as aliases until 0.28.
test('createStellarisGeometry is createLocalModel under its old name', () => {
  expect(three.createStellarisGeometry).toBe(three.createLocalModel)
  expect(geometry.createStellarisGeometry).toBe(geometry.createLocalModel)
  expect(geometry.createLocalModel).toBe(three.createLocalModel)
  const recipe: LocalModelRecipe = {kind: 'geometry', shape: 'station', dimensionsM: [100, 40, 100], modules: 4, shielded: true, color: '#889'}
  const old: StellarisGeometryRecipe = recipe
  const model = three.createStellarisGeometry(old, 3)
  const same = three.createLocalModel(recipe, 3)
  expect(model.children.length).toBe(same.children.length)
  expect(model.children.length).toBe(6)
  model.dispose(); same.dispose()
})

test('the stellar recipe type has its generic name; the old one is the same type', () => {
  const recipe: StellarObjectRecipe = {kind: 'stellar', appearance: 'pulsar', color: '#9cf'}
  const old: StellarisStellarRecipe = recipe
  expect(three.createStellarObject(old, 1).name).toBe('stellar:pulsar')
})
