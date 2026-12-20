import {smythEqualSurfaceName} from '../../core/names/smyth-equal-surface'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const smythEqualSurfaceChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(smythEqualSurfaceName, () => import('../by-id/smyth-equal-surface'), 0.19947114019522552)
