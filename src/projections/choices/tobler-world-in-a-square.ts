import {toblerWorldInASquareName} from '../../core/names/tobler-world-in-a-square'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const toblerWorldInASquareChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(toblerWorldInASquareName, () => import('../by-id/tobler-world-in-a-square'), 0.28209479175884056)
