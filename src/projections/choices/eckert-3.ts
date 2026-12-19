import {eckert3Name} from '../../core/names/eckert-3'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const eckert3Choice: ProjectionChoice = /* @__PURE__ */ projectionChoice(eckert3Name, () => import('../by-id/eckert-3'), 0.15915494308912806)
