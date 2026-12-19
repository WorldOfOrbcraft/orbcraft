import {gallPetersName} from '../../core/names/gall-peters'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const gallPetersChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(gallPetersName, () => import('../by-id/gall-peters'), 0.2250790790371673)
