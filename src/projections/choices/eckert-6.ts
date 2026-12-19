import {eckert6Name} from '../../core/names/eckert-6'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const eckert6Choice: ProjectionChoice = /* @__PURE__ */ projectionChoice(eckert6Name, () => import('../by-id/eckert-6'), 0.18044255551634136)
