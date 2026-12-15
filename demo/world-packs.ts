import {registerWorldPack, worldPacks} from '../src/worlds'
import {stellarisWorldPacks} from './stellaris-worlds'

// The library's world packs and the demo's Stellaris classes (a site's own packs: 0.27.0 moved them out of ./worlds).
for (const pack of stellarisWorldPacks) registerWorldPack(pack)
export {worldPacks}
