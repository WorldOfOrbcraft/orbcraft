import type {ContentProfile, LabelledDefinition} from './registry'

/**
 * Vocabulary profiles. They hold no records, only types, relations, kinds and roles,
 * so Earth sites and setting atlases are instances of the same model.
 */
const L = (en: string, zh: string) => ({en, zh})
const kinds = (entries: [string, string, string][], group?: string): LabelledDefinition[] => entries.map(([id, en, zh]) => ({id, label: L(en, zh), ...(group ? {group} : {})}))

/** Shared by every world: places, regions, people, groups, works and the basic relations. */
export const coreProfile: ContentProfile = {
  id: 'core', label: L('Core', '通用'),
  entityTypes: [
    {id: 'place', label: L('Place', '地点'), expects: ['places'], attributes: {elevationM: {kind: 'number', unit: 'm'}}},
    {id: 'region', label: L('Region', '区域'), extends: 'place'},
    {id: 'settlement', label: L('Settlement', '聚落'), extends: 'place', attributes: {population: {kind: 'number', min: 0}}},
    {id: 'landmark', label: L('Landmark', '地标'), extends: 'place'},
    {id: 'person', label: L('Person', '人物'), expects: ['time']},
    {id: 'group', label: L('Group', '群体'), expects: ['time']},
    {id: 'polity', label: L('Polity', '政权'), extends: 'group', attributes: {capital: {kind: 'ref', values: ['place']}, government: {kind: 'string'}}},
    {id: 'organization', label: L('Organization', '组织'), extends: 'group'},
    {id: 'event-topic', label: L('Event topic', '事件专题'), expects: ['time', 'body']},
    {id: 'work', label: L('Work', '作品'), attributes: {published: {kind: 'string'}}},
    {id: 'object', label: L('Object', '物品')},
    {id: 'concept', label: L('Concept', '概念')},
  ],
  relationTypes: [
    {id: 'located-in', label: L('located in', '位于'), inverse: {id: 'contains', label: L('contains', '包含')}, from: ['place', 'group', 'object', 'person'], to: ['place']},
    {id: 'part-of', label: L('part of', '属于'), inverse: {id: 'has-part', label: L('has part', '包括')}},
    {id: 'member-of', label: L('member of', '成员'), inverse: {id: 'has-member', label: L('has member', '成员有')}, to: ['group']},
    {id: 'rules', label: L('rules', '统治'), inverse: {id: 'ruled-by', label: L('ruled by', '受统治于')}},
    {id: 'controls', label: L('controls', '控制'), inverse: {id: 'controlled-by', label: L('controlled by', '受控于')}},
    {id: 'allied-with', label: L('allied with', '结盟'), symmetric: true},
    {id: 'opposes', label: L('opposes', '敌对'), symmetric: true},
    {id: 'successor-of', label: L('successor of', '继承'), inverse: {id: 'predecessor-of', label: L('predecessor of', '前身')}},
    {id: 'parent-of', label: L('parent of', '父母'), inverse: {id: 'child-of', label: L('child of', '子女')}, from: ['person'], to: ['person']},
    {id: 'spouse-of', label: L('spouse of', '配偶'), symmetric: true, from: ['person'], to: ['person']},
    {id: 'sibling-of', label: L('sibling of', '兄弟姐妹'), symmetric: true, from: ['person'], to: ['person']},
    {id: 'participated-in', label: L('participated in', '参与'), inverse: {id: 'had-participant', label: L('had participant', '参与者')}},
    {id: 'founded', label: L('founded', '建立'), inverse: {id: 'founded-by', label: L('founded by', '建立者')}},
    {id: 'destroyed', label: L('destroyed', '摧毁'), inverse: {id: 'destroyed-by', label: L('destroyed by', '被摧毁于')}},
    {id: 'described-in', label: L('described in', '见于'), to: ['work']},
    {id: 'related-to', label: L('related to', '相关'), symmetric: true},
    {id: 'same-as', label: L('same as', '同一'), symmetric: true},
  ],
  roles: /* @__PURE__ */ kinds([
    ['affected', 'affected', '受影响'], ['context', 'context', '背景'], ['source', 'source', '来源'], ['target', 'target', '目标'],
    ['attacker', 'attacker', '进攻方'], ['defender', 'defender', '防守方'], ['ally', 'ally', '盟友'], ['belligerent', 'belligerent', '交战方'],
    ['commander', 'commander', '指挥'], ['victor', 'victor', '胜方'], ['defeated', 'defeated', '败方'], ['signatory', 'signatory', '签署方'],
  ]),
  eventKinds: /* @__PURE__ */ kinds([
    ['founding', 'Founding', '建立'], ['fall', 'Fall', '覆灭'], ['war', 'War', '战争'], ['battle', 'Battle', '战役'], ['campaign', 'Campaign', '战事'],
    ['siege', 'Siege', '围攻'], ['invasion', 'Invasion', '入侵'], ['treaty', 'Treaty', '条约'], ['reign', 'Reign', '在位'], ['migration', 'Migration', '迁徙'],
    ['cataclysm', 'Cataclysm', '灾变'], ['epidemic', 'Epidemic', '疫病'], ['dispersal', 'Dispersal', '扩散'],
  ]),
}

/** Deep time on Earth: taxa, fossils, rock units and Earth-system events. */
export const deepTimeProfile: ContentProfile = {
  id: 'deep-time', label: L('Deep time', '深时'), uses: [coreProfile],
  entityTypes: [
    {id: 'taxon', label: L('Taxon', '分类单元'), attributes: {rank: {kind: 'string'}, scientificName: {kind: 'string', required: true}, extinct: {kind: 'boolean'}}},
    {id: 'fossil-site', label: L('Fossil site', '化石地点'), extends: 'place', attributes: {formation: {kind: 'ref', values: ['rock-unit']}}},
    {id: 'rock-unit', label: L('Rock unit', '岩石地层单位'), extends: 'place'},
    {id: 'specimen', label: L('Specimen', '标本'), attributes: {catalogNumber: {kind: 'string'}, taxon: {kind: 'ref', values: ['taxon']}}},
  ],
  relationTypes: [
    {id: 'descends-from', label: L('descends from', '起源于'), inverse: {id: 'ancestor-of', label: L('ancestor of', '祖先')}, from: ['taxon'], to: ['taxon']},
    {id: 'sister-of', label: L('sister group of', '姐妹群'), symmetric: true, from: ['taxon'], to: ['taxon']},
    {id: 'found-at', label: L('found at', '发现于'), from: ['specimen', 'taxon'], to: ['place']},
  ],
  eventKinds: /* @__PURE__ */ kinds([
    ['extinction', 'Extinction', '灭绝'], ['radiation', 'Radiation', '辐射演化'], ['origin', 'Origin', '起源'], ['climate', 'Climate', '气候'],
    ['volcanic', 'Volcanism', '火山活动'], ['impact', 'Impact', '撞击'], ['sea-level', 'Sea level', '海平面'], ['anoxia', 'Anoxia', '缺氧'], ['bottleneck', 'Bottleneck', '瓶颈'],
  ], 'earth-system'),
  roles: /* @__PURE__ */ kinds([['survivor', 'survivor', '幸存'], ['radiated', 'radiated', '辐射'], ['carrier', 'carrier', '携带者']]),
  metrics: [
    {id: 'genus-loss', label: L('Genus loss', '属损失'), unit: '%', higherIsSevere: true},
    {id: 'species-loss', label: L('Species loss', '种损失'), unit: '%', higherIsSevere: true},
    {id: 'family-loss', label: L('Family loss', '科损失'), unit: '%', higherIsSevere: true},
    {id: 'duration', label: L('Duration', '持续时间'), unit: 'kyr'},
    {id: 'temperature-anomaly', label: L('Temperature anomaly', '温度异常'), unit: '°C'},
  ],
}

/** Human history on Earth: sites, cultures, populations, languages and genetics. */
export const humanHistoryProfile: ContentProfile = {
  id: 'human-history', label: L('Human history', '人类史'), uses: [coreProfile, deepTimeProfile],
  entityTypes: [
    {id: 'archaeological-site', label: L('Archaeological site', '考古遗址'), extends: 'place'},
    {id: 'culture', label: L('Culture', '文化'), extends: 'group'},
    {id: 'population', label: L('Population', '人群'), extends: 'group'},
    {id: 'ethnicity', label: L('Ethnic group', '族群'), extends: 'group'},
    {id: 'language', label: L('Language', '语言'), attributes: {glottocode: {kind: 'string'}}},
    {id: 'religion', label: L('Religion', '宗教')},
    {id: 'haplogroup', label: L('Haplogroup', '单倍群'), attributes: {
      system: {kind: 'enum', values: ['Y-DNA', 'mtDNA'], required: true}, treeVersion: {kind: 'string', required: true}, parent: {kind: 'ref', values: ['haplogroup']}}},
    {id: 'ancestry', label: L('Ancestry component', '祖源成分'), attributes: {definingSamples: {kind: 'refs', values: ['ancient-sample']}, method: {kind: 'string', required: true}}},
    {id: 'ancient-sample', label: L('Ancient DNA sample', '古 DNA 样本'), expects: ['places', 'time'], attributes: {
      site: {kind: 'ref', values: ['place']}, yHaplogroup: {kind: 'ref', values: ['haplogroup']}, mtHaplogroup: {kind: 'ref', values: ['haplogroup']},
      sex: {kind: 'enum', values: ['female', 'male', 'unknown']}, coverage: {kind: 'number', min: 0}}},
  ],
  relationTypes: [
    {id: 'carries', label: L('carries', '携带'), from: ['ancient-sample', 'population'], to: ['haplogroup']},
    {id: 'ancestry-from', label: L('derives ancestry from', '祖源来自'), from: ['population', 'ancient-sample', 'ancestry'], to: ['ancestry', 'population'], attributes: {proportion: {kind: 'number', min: 0, max: 1}}},
    {id: 'speaks', label: L('speaks', '使用语言'), from: ['group'], to: ['language']},
    {id: 'practises', label: L('practises', '信仰'), from: ['group', 'person'], to: ['religion']},
  ],
  eventKinds: /* @__PURE__ */ kinds([['admixture', 'Admixture', '基因混合'], ['cultural-transition', 'Cultural transition', '文化更替']]),
  metrics: [{id: 'population-decline', label: L('Population decline', '人口下降'), unit: '%', higherIsSevere: true}, {id: 'admixture-proportion', label: L('Admixture proportion', '混合比例'), unit: '%'}],
}

/** Fictional settings: peoples, factions, characters, artefacts, deities and wars. */
export const settingProfile: ContentProfile = {
  id: 'setting', label: L('Fictional setting', '虚构设定'), uses: [coreProfile],
  entityTypes: [
    {id: 'continent', label: L('Continent', '大陆'), extends: 'region'},
    {id: 'zone', label: L('Zone', '地区'), extends: 'region'},
    {id: 'fortress', label: L('Fortress', '要塞'), extends: 'place'},
    {id: 'world', label: L('World', '世界'), extends: 'place'},
    {id: 'people', label: L('People', '种族/民族'), extends: 'group'},
    {id: 'faction', label: L('Faction', '势力'), extends: 'group'},
    {id: 'character', label: L('Character', '角色'), extends: 'person'},
    {id: 'deity', label: L('Deity', '神祇'), extends: 'person'},
    {id: 'artefact', label: L('Artefact', '神器'), extends: 'object'},
    {id: 'species', label: L('Species', '物种'), extends: 'group'},
  ],
  relationTypes: [
    {id: 'homeworld-of', label: L('homeworld of', '母星'), inverse: {id: 'has-homeworld', label: L('has homeworld', '母星为')}, from: ['place'], to: ['group']},
    {id: 'worships', label: L('worships', '崇拜'), to: ['deity']},
    {id: 'wields', label: L('wields', '持有'), to: ['object']},
  ],
  eventKinds: /* @__PURE__ */ kinds([['corruption', 'Corruption', '腐化'], ['prophecy', 'Prophecy', '预言'], ['journey', 'Journey', '旅程']]),
}

/**
 * Space and its exploration: bodies, surface features, spacecraft, missions and their events.
 * A site adds its own attributes (measured parameters, catalogue numbers) by defining
 * `celestial-body` or `feature` again in a profile of its own.
 */
export const spaceProfile: ContentProfile = {
  id: 'space', label: L('Space', '太空'), uses: [coreProfile],
  entityTypes: [
    {id: 'celestial-body', label: L('Celestial body', '天体')},
    {id: 'star', label: L('Star', '恒星'), extends: 'celestial-body'},
    {id: 'planet', label: L('Planet', '行星'), extends: 'celestial-body'},
    {id: 'moon', label: L('Moon', '卫星'), extends: 'celestial-body'},
    {id: 'dwarf-planet', label: L('Dwarf planet', '矮行星'), extends: 'celestial-body'},
    {id: 'small-body', label: L('Small body', '小天体'), extends: 'celestial-body'},
    {id: 'asteroid', label: L('Asteroid', '小行星'), extends: 'small-body'},
    {id: 'comet', label: L('Comet', '彗星'), extends: 'small-body'},
    {id: 'spacecraft', label: L('Spacecraft', '航天器'), extends: 'object'},
    {id: 'mission', label: L('Mission', '探测任务'), expects: ['time']},
    {id: 'feature', label: L('Surface feature or site', '地表地貌或地点'), extends: 'place', attributes: {
      featureType: {kind: 'string', label: L('Feature type', '地貌类型')}, diameterKm: {kind: 'number', unit: 'km', min: 0, label: L('Diameter', '直径')}}},
    {id: 'discoverer', label: L('Discoverer', '发现者')},
  ],
  relationTypes: [
    {id: 'orbits', label: L('orbits', '环绕'), inverse: {id: 'orbited-by', label: L('orbited by', '环绕天体')}, from: ['celestial-body'], to: ['celestial-body']},
    {id: 'discovered-by', label: L('discovered by', '发现者'), inverse: {id: 'discovered', label: L('discovered', '发现的天体')}, from: ['celestial-body'], to: ['discoverer', 'person', 'group', 'mission']},
    {id: 'visited-by', label: L('visited by', '探访任务或航天器'), inverse: {id: 'visited', label: L('visited', '探访的天体')}, from: ['celestial-body'], to: ['spacecraft', 'mission']},
    {id: 'feature-of', label: L('surface feature of', '所在天体'), inverse: {id: 'has-feature', label: L('has surface feature', '地表地名')}, from: ['feature'], to: ['celestial-body']},
    {id: 'carries-out', label: L('carries out', '执行任务'), inverse: {id: 'flown-by', label: L('flown by', '执行航天器')}, from: ['spacecraft'], to: ['mission']},
  ],
  eventKinds: /* @__PURE__ */ kinds([
    ['discovery', 'Discovery', '发现'], ['observation', 'Observation', '观测'], ['launch', 'Launch', '发射'], ['departure', 'Departure', '离开'],
    ['arrival', 'Orbit insertion', '进入轨道'], ['flyby', 'Flyby', '飞掠'], ['landing', 'Landing', '着陆'], ['entry', 'Atmospheric entry', '进入大气层'],
    ['impact', 'Impact', '撞击'], ['sample-return', 'Sample return', '样品返回'], ['milestone', 'Milestone', '里程碑'], ['end', 'End of mission', '任务结束'],
  ], 'exploration'),
}

/** Published media and games: releases, expansions and versions as real-world dated events. */
export const releaseProfile: ContentProfile = {
  id: 'release', label: L('Releases', '发行'), uses: [coreProfile],
  entityTypes: [
    {id: 'release', label: L('Release', '发行版本'), extends: 'work', attributes: {version: {kind: 'string'}, platform: {kind: 'string'}}},
    {id: 'expansion', label: L('Expansion', '扩展包'), extends: 'release'},
  ],
  relationTypes: [{id: 'introduced-in', label: L('introduced in', '引入于'), to: ['release']}, {id: 'changed-in', label: L('changed in', '修改于'), to: ['release']}],
  eventKinds: /* @__PURE__ */ kinds([['release', 'Release', '发行'], ['patch', 'Patch', '更新']]),
  roles: /* @__PURE__ */ kinds([['publisher', 'publisher', '发行方']]),
}
