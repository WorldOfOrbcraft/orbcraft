import {gallIsographicName} from '../../core/names/gall-isographic'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const gallIsographicChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(gallIsographicName, () => import('../by-id/gall-isographic'))
