import {expect, test} from 'bun:test'
import {createOrbcraftAgent} from '../../src/agent'

type State = {id:number; radius:number; x:number; y:number; z:number}
type Event = {kind:string; timeS:number; incoming:State[]; outgoing:State[]; fragments:State[]}
type Body = {radius:number; startS?:number; endS?:number; track:[number,number,number,number][]}

const close = (a:number,b:number) => Math.abs(a-b) < 1e-7
const pointAt = (body:Body,time:number,state:State) => body.track.some(p =>
  close(p[0],time) && close(p[1],state.x) && close(p[2],state.y) && close(p[3],state.z))
const matching = (bodies:Body[],time:number,state:State) => bodies.filter(body =>
  close(body.radius,state.radius) && pointAt(body,time,state))

async function playback(mode:string, samples:number, bodies:object[], extra:object = {}) {
  const agent = createOrbcraftAgent(), durationS = 2
  const result = await agent.call('inspect',{collision:{mode,samples,bodies,durationS,span:40,snapshots:true,...extra}})
  if (!result.ok) throw Error(result.message)
  const collision = result.collision as {ref:string;events:Event[]}
  const evaluated = await agent.call('eval',{from:collision.ref,sample:'all'})
  if (!evaluated.ok) throw Error(evaluated.message)
  const inspected = await agent.call('inspect',{topic:'scene'})
  if (!inspected.ok) throw Error(inspected.message)
  const scene = inspected.scene as {bodies:Body[]}
  const time = (event:Event) => event.timeS / durationS * ((samples-1)*Math.max(1,Math.round(96/samples))/24)
  return {events:collision.events, bodies:scene.bodies, time}
}

const pair = [-5,5].map((z,i) => ({name:`original ${i}`,color:i ? '#99bbff' : '#ffddaa',
  radius:1,massKg:1,z,vz:-z}))

test('fragment born and destroyed between the only two snapshots retains its entire life',async()=>{
  const third = {name:'C',color:'#aaffaa',radius:1,massKg:1,x:-0.04,y:3.5,z:1.65}
  const {events,bodies,time} = await playback('shatter',2,[...pair,third],{fragments:'keep',minFragmentMassKg:0})
  expect(events.map(e=>e.kind)).toEqual(['shatter','shatter'])
  const [birth,death] = events
  const short = bodies.filter(b=>close(b.startS??0,time(birth)) && close(b.endS??0,time(death)))
  expect(short).toHaveLength(1)
  expect(short[0].track).toHaveLength(2)
  expect(birth.fragments.some(s=>pointAt(short[0],time(birth),s))).toBe(true)
  expect(death.incoming.some(s=>pointAt(short[0],time(death),s))).toBe(true)
})

for (const samples of [2,3]) for (const mode of ['bounce','merge','shatter']) {
  test(`${mode} playback uses contact time and centres with ${samples} snapshots`,async()=>{
    const {events,bodies,time} = await playback(mode,samples,pair)
    expect(events).toHaveLength(1)
    const event = events[0], t = time(event)
    expect(event.kind).toBe(mode)
    expect(t).toBeGreaterThan(0)
    expect(event.incoming).toHaveLength(2)
    for (const state of event.incoming) {
      const before = matching(bodies,t,state)
      expect(before.length).toBeGreaterThan(0)
      if (mode !== 'bounce') expect(before.some(body => close(body.endS ?? -1,t))).toBe(true)
    }
    const produced = mode === 'shatter' ? event.fragments : event.outgoing
    expect(produced.length).toBeGreaterThan(0)
    for (const state of produced) {
      const after = matching(bodies,t,state)
      expect(after.length).toBeGreaterThan(0)
      if (mode !== 'bounce') {
        const born = after.find(body => close(body.startS ?? 0,t))
        expect(born).toBeDefined()
        // A body born at contact must not have a fabricated pre-contact path.
        expect(born!.track.some(point => point[0] < t - 1e-7)).toBe(false)
      }
    }
  })
}

test('secondary bounces within one sample interval retain both contact centres',async()=>{
  const chain = [0,5,12].map((x,i) => ({name:`chain ${i}`,color:'#aabbcc',massKg:1,radius:1,x,vx:i ? 0 : 10}))
  const {events,bodies,time} = await playback('bounce',2,chain)
  expect(events.length).toBeGreaterThanOrEqual(2)
  expect(events[1].timeS).toBeGreaterThan(events[0].timeS)
  for (const event of events.slice(0,2)) {
    expect(event.incoming).toHaveLength(2)
    expect(event.outgoing).toHaveLength(2)
    for (const state of [...event.incoming,...event.outgoing])
      expect(matching(bodies,time(event),state).length).toBeGreaterThan(0)
  }
})
