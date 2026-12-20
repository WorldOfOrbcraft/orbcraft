import {putninsP5pName} from '../../core/names/putnins-p5p'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const putninsP5pChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(putninsP5pName, () => import('../by-id/putnins-p5p'), 0.15915494308725206)
