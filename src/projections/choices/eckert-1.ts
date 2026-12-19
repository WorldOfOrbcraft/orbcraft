import {eckert1Name} from '../../core/names/eckert-1'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const eckert1Choice: ProjectionChoice = /* @__PURE__ */ projectionChoice(eckert1Name, () => import('../by-id/eckert-1'), 0.15915494308822176)
