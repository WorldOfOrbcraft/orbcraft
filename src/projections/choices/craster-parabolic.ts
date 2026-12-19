import {crasterParabolicName} from '../../core/names/craster-parabolic'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const crasterParabolicChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(crasterParabolicName, () => import('../by-id/craster-parabolic'), 0.1628675039644285)
