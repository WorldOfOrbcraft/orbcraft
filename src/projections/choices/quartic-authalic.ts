import {quarticAuthalicName} from '../../core/names/quartic-authalic'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const quarticAuthalicChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(quarticAuthalicName, () => import('../by-id/quartic-authalic'), 0.15915494309136816)
