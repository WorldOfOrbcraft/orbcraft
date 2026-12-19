import {mtFlatPolarQuarticName} from '../../core/names/mt-flat-polar-quartic'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const mtFlatPolarQuarticChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(mtFlatPolarQuarticName, () => import('../by-id/mt-flat-polar-quartic'), 0.19548794788169194)
