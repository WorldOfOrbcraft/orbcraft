import {larriveeName} from '../../core/names/larrivee'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const larriveeChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(larriveeName, () => import('../by-id/larrivee'), 0.15915494309140857)
