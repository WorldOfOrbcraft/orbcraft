import {test, expect} from 'bun:test'
import {mountModules} from '../../dist/orbcraft.js'

test('a failed attachment releases its prerequisites in reverse order', () => {
  const events: string[] = []
  const module = (id: string, requires: string[] = []) => ({
    id, requires,
    attach() {
      events.push('attach ' + id)
      return () => events.push('release ' + id)
    },
  })
  const failing = {id: 'overlay', requires: ['renderer'], attach() {throw Error('overlay unavailable')}}
  expect(() => mountModules({invalidate() {}}, [
    failing, module('renderer', ['viewport']), module('viewport'),
  ])).toThrow('overlay unavailable')
  expect(events).toEqual(['attach viewport', 'attach renderer', 'release renderer', 'release viewport'])
})
