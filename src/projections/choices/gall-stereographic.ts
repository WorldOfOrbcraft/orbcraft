import {gallStereographicName} from '../../core/names/gall-stereographic'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const gallStereographicChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(gallStereographicName, () => import('../by-id/gall-stereographic'))
