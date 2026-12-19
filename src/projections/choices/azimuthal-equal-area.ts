import {azimuthalEqualAreaName} from '../../core/names/azimuthal-equal-area'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const azimuthalEqualAreaChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(azimuthalEqualAreaName, () => import('../by-id/azimuthal-equal-area'))
