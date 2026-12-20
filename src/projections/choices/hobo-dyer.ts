import {hoboDyerName} from '../../core/names/hobo-dyer'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const hoboDyerChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(hoboDyerName, () => import('../by-id/hobo-dyer'), 0.20061041531747736)
