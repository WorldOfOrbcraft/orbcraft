import {transverseMercatorName} from '../../core/names/transverse-mercator'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const transverseMercatorChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(transverseMercatorName, () => import('../by-id/transverse-mercator'), 0.15915494309269113)
