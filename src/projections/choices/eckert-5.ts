import {eckert5Name} from '../../core/names/eckert-5'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const eckert5Choice: ProjectionChoice = /* @__PURE__ */ projectionChoice(eckert5Name, () => import('../by-id/eckert-5'), 0.15915494309062733)
