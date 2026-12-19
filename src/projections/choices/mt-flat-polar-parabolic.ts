import {mtFlatPolarParabolicName} from '../../core/names/mt-flat-polar-parabolic'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const mtFlatPolarParabolicChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(mtFlatPolarParabolicName, () => import('../by-id/mt-flat-polar-parabolic'), 0.17190698617421973)
