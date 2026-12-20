import {balthasartName} from '../../core/names/balthasart'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const balthasartChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(balthasartName, () => import('../by-id/balthasart'), 0.24760113711961187)
