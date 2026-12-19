import {winkelTripelName} from '../../core/names/winkel-tripel'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const winkelTripelChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(winkelTripelName, () => import('../by-id/winkel-tripel'), 0.17593864083760524)
