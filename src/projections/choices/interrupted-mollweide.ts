import {interruptedMollweideName} from '../../core/names/interrupted-mollweide'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const interruptedMollweideChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(interruptedMollweideName, () => import('../by-id/interrupted-mollweide'))
