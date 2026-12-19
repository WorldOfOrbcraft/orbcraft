import {satelliteName} from '../../core/names/satellite'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const satelliteChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(satelliteName, () => import('../by-id/satellite'), 0.8660254037821453)
