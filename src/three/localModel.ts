import * as THREE from 'three'
import {lcg} from '../core/random'
import {resolveQuality, type QualityOptions} from '../core/quality'
import type {LocalModelRecipe} from './recipes'

export type {LocalModelRecipe}

/**
 * Planet-local model in metres: a ring segment, station, ship, irregular body, debris or rift from a recipe. The host controls
 * scene scale and lighting. Carries no work data; the recipe is the host's.
 */
export function createLocalModel(recipe: LocalModelRecipe, seed: number, quality?: QualityOptions) {
  const group = new THREE.Group()
  group.name = recipe.shape
  const segments = resolveQuality(quality).sphereSegments
  const material = new THREE.MeshStandardMaterial({color: recipe.color, flatShading: true, side: THREE.DoubleSide})
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>([material])
  const random = lcg(seed)
  function mesh(geometry: THREE.BufferGeometry, surface: THREE.Material = material) {
    geometries.add(geometry)
    materials.add(surface)
    const object = new THREE.Mesh(geometry, surface)
    group.add(object)
    return object
  }
  if (recipe.shape === 'ring-segment') {
    const arc = THREE.MathUtils.degToRad(recipe.arcDegrees)
    const parts = recipe.damage ? 8 : 1
    for (let i = 0; i < parts; i++) {
      const span = arc / parts * (1 - recipe.damage * random())
      const geometry = new THREE.RingGeometry(recipe.innerRadiusM, recipe.innerRadiusM + recipe.radialWidthM,
        Math.max(3, Math.ceil(segments * span / Math.PI)), 1, i * arc / parts, span)
      mesh(geometry).rotation.x = -Math.PI / 2
      if (recipe.shielded) {
        const shield = new THREE.MeshBasicMaterial({color: '#aabfff', transparent: true, opacity: .3, side: THREE.DoubleSide, depthWrite: false})
        const field = mesh(geometry, shield)
        field.rotation.x = -Math.PI / 2
        field.position.y = recipe.radialWidthM * .2
      }
    }
  } else if ('modules' in recipe) {
    const [width, height, depth] = recipe.dimensionsM
    const box = new THREE.BoxGeometry()
    mesh(box).scale.set(width * .65, height * .32, depth * .62)
    for (let i = 0; i < recipe.modules; i++) {
      const part = mesh(box)
      const angle = 2 * Math.PI * i / recipe.modules
      if (recipe.shape === 'ship') {
        part.position.set((Math.floor(i / 2) / Math.max(1, Math.ceil(recipe.modules / 2) - 1) - .5) * width * .8, 0, (i % 2 ? 1 : -1) * depth * .3)
      } else {
        part.position.set(width * .4 * Math.cos(angle), height * .35 * Math.sin(angle), 0)
        part.rotation.z = angle
      }
      part.scale.set(width * .2, height * .3, depth * .4)
    }
    if (recipe.shielded) mesh(new THREE.SphereGeometry(1, segments, segments / 2),
      new THREE.MeshBasicMaterial({color: '#abbcff', transparent: true, opacity: .16, depthWrite: false})).scale.set(width * .6, height * .58, depth * .6)
  } else {
    const [width, height, depth] = recipe.dimensionsM
    const rock = new THREE.IcosahedronGeometry(1, Math.min(3, Math.floor(segments / 64)))
    const positions = rock.getAttribute('position')
    const phase = random() * Math.PI * 2
    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i), y = positions.getY(i), z = positions.getZ(i)
      const radius = .85 + .15 * Math.sin(3*x + phase) * Math.cos(4*y - 2*z)
      positions.setXYZ(i, radius*x, radius*y, radius*z)
    }
    rock.computeVertexNormals()
    for (let i = 0; i < Math.max(1, recipe.fragments); i++) {
      const part = mesh(rock)
      if (!recipe.fragments) part.scale.set(width/2, height/2, depth/2)
      else {
        const size = .045 + random() * .14
        part.scale.set(width * size, height * size, depth * size)
        part.position.set((random() - .5) * width, (random() - .5) * height, (random() - .5) * depth)
        part.rotation.set(random()*Math.PI, random()*Math.PI, 0)
      }
    }
    if (recipe.shape === 'rift') {
      const glow = new THREE.MeshBasicMaterial({color: recipe.color, transparent: true, opacity: .7, depthWrite: false})
      mesh(new THREE.OctahedronGeometry(1), glow).scale.set(width * .26, height * .52, depth * .18)
    }
  }
  return Object.assign(group, {dispose() {
    group.removeFromParent()
    group.clear()
    for (const geometry of geometries) geometry.dispose()
    for (const surface of materials) surface.dispose()
    geometries.clear()
    materials.clear()
  }})
}

/** @deprecated 0.27.0: renamed `createLocalModel` (same implementation). Removed in 0.28. */
export const createStellarisGeometry = createLocalModel
