import {expect, test} from 'bun:test'
import * as three from '../../src/three'
import * as geometry from '../../src/three/localModel'
import type {LocalModelRecipe, StellarObjectRecipe} from '../../src/three'

// lib-ip2-0270 gave the generic names; the work-named aliases were removed in 0.29.0.
test('createLocalModel is the only name; the old alias is gone', () => {
  expect(geometry.createLocalModel).toBe(three.createLocalModel)
  expect('createStellarisGeometry' in three).toBe(false)
  expect('createStellarisGeometry' in geometry).toBe(false)
  const recipe: LocalModelRecipe = {kind: 'geometry', shape: 'station', dimensionsM: [100, 40, 100], modules: 4, shielded: true, color: '#889'}
  const model = three.createLocalModel(recipe, 3)
  expect(model.children.length).toBe(6)
  model.dispose()
})

test('the stellar recipe type has its generic name', () => {
  const recipe: StellarObjectRecipe = {kind: 'stellar', appearance: 'pulsar', color: '#9cf'}
  expect(three.createStellarObject(recipe, 1).name).toBe('stellar:pulsar')
})
