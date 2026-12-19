import {azimuthalEquidistantName} from '../../core/names/azimuthal-equidistant'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const azimuthalEquidistantChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(azimuthalEquidistantName, () => import('../by-id/azimuthal-equidistant'))
