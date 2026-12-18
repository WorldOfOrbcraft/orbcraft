import type {AtlasFocus} from './globe'

interface WaterScene {
  name:[string,string]
  /** Compact title for hosts with a list of destinations. */
  short:[string,string]
  initialStage?:string
  focus:AtlasFocus
  by:string
  note:[string,string]
  /** Distinguishes modern DEM experiments from registered historical reconstructions. */
  experiment?:boolean
  observation?:boolean
}

export const waterScenes={
  messinian:{
    short:['地中海干涸','Messinian drawdown'],initialStage:'msc-first-lowstand',
    name:['墨西拿期地中海','Messinian Mediterranean'],
    focus:{longitude:15,latitude:37,span:51},by:'TISC · M0',
    note:['TISC 模型的地中海水域。年代为模型时刻，配准误差约数十公里。',
      'Mediterranean waters in the TISC model. Ages are model times. Registration uncertainty is tens of kilometres.'],
  },
  paratethys:{
    short:['副特提斯巨湖','Paratethys megalake'],initialStage:'regression-maximum',
    name:['副特提斯湖','Paratethys'],
    focus:{longitude:39,latitude:45,span:60},by:'Palcu et al. · 2021',
    note:['根据论文重建图提取，原图每像素约 3 公里。最大扩张图没有唯一年代，低水位只适用于中央盆地。',
      'Digitised from a reconstruction at ~3 km per pixel. The maximum has no unique age. Low water level refers to the central basin only.'],
  },
  agassiz:{
    short:['阿加西冰湖','Lake Agassiz'],
    name:['阿加西—奥吉布韦冰湖','Agassiz–Ojibway'],
    focus:{longitude:-92,latitude:53,bounds:[-110,45.6,-73.4,60.2]},by:'GSC · Open File 1574',
    note:['按加拿大地质调查局 2003 年图幅追踪冰坝湖的扩张与汇合。图上年代沿用当时校准值，末期泄水时间仍有争议。仅有范围，没有统一湖面高度。',
      'Ice-dammed lakes from the 2003 Geological Survey of Canada maps. Calendar ages follow the original calibration. The drainage date is debated. Extents only, no uniform water level.'],
  },
  bonneville:{
    short:['博纳维尔湖','Lake Bonneville'],
    name:['博纳维尔湖 · 大盐湖','Bonneville · Great Salt Lake'],
    focus:{longitude:-112.94,latitude:40.35,bounds:[-114.65,37.65,-111.2,42.85]},by:'UGRC · Chen & Maloof · Austermann et al.',
    note:['最高湖面沿实测古岸线划定。洪水后的普罗沃阶段由地壳回弹模型重建。2016 年激光雷达显示大盐湖现存的南、北两臂，水面高度不同。',
      'The surveyed high shoreline predates the flood. A rebound model reconstructs the subsequent Provo stage. In the 2016 lidar survey, the two arms of Great Salt Lake had different water levels.'],
  },
  megachad:{
    short:['巨乍得湖','Lake Mega-Chad'],
    name:['巨乍得湖 · 博代莱洼地','Mega-Chad · Bodélé'],
    focus:{longitude:15.65,latitude:14.3,span:10,vertical:9.5},by:'Armitage et al. · 2015 / ETOPO',
    experiment:true,
    note:['现代地形实验。325 米时南北连通。降至 286 米时，仅显示仍与乍得湖相连的南盆地，分离后北盆地的水位不详。',
      'Modern relief experiment. At 325 m the basins connect. At 286 m only the southern lake is mapped. The level in the isolated northern basin is unknown.'],
  },
  aral:{
    short:['咸海退缩','Aral Sea'],
    name:['咸海 · 卫星观测','Aral Sea · satellite record'],
    focus:{longitude:59.85,latitude:45.36,bounds:[58.05,43.75,61.7,46.95]},by:'EC JRC/Google · GSW 1.4',
    observation:true,
    note:['逐年汇总 Landsat 观测。图示常年水域轮廓经过简化，填补了部分小空隙。轮廓之外可能有季节性积水或缺测。各类面积来自原始分类，不能与图示面积相加。',
      'Annual Landsat classifications. The permanent-water outline is simplified and fills small holes. Seasonal water and gaps in coverage may lie outside it. Class areas are separate from the mapped total.'],
  },
  juye:{
    short:['东居延海复水','East Juyan Lake'],
    name:['东居延海 · 卫星观测','East Juyan Lake · satellite record'],
    focus:{longitude:101.2675,latitude:42.29,bounds:[101.19,42.235,101.345,42.345]},by:'EC JRC/Google · GSW v1.4',observation:true,
    note:['在同一湖床内分别标出常年水、季节性水和缺测区。未观测到水的年份仍可能有缺测。',
      'Annual permanent and seasonal water share a fixed lakebed boundary. Unobserved areas remain unknown even in years with no detected water.'],
  },
} satisfies Record<string,WaterScene>
export type WaterMode=keyof typeof waterScenes
export function waterScene(key:string):WaterScene|undefined {
  return Object.hasOwn(waterScenes,key)?waterScenes[key as WaterMode]:undefined
}
