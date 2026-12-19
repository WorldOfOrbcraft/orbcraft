import {hyperellipticalName} from '../../core/names/hyperelliptical'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const hyperellipticalChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(hyperellipticalName, () => import('../by-id/hyperelliptical'), 0.1833895856167301)
