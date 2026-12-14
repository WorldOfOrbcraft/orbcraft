const language = document.querySelector<HTMLSelectElement>('#language')!
const list = document.querySelector('#list')!
const status = document.querySelector('#status')!
const labels: Record<string,string> = {en:'English', zh:'简体中文', fr:'Français', es:'Español', ja:'日本語'}
const group = (lang:string) => lang.split('-')[0]
try {
  const response = await fetch('./projects.json')
  if (!response.ok) throw Error('HTTP ' + response.status)
  const projects: {lang:string;pack:string;path:string;name:string}[] = await response.json()
  const locales = new Set(projects.map(project => group(project.lang)))
  const order = [...new Set(['en', 'zh', ...Array.from(locales).sort()])]
  for (const lang of order.filter(lang => locales.has(lang))) {
    language.add(new Option(labels[lang] ?? new Intl.DisplayNames([lang], {type:'language'}).of(lang), lang))
  }
  function render() {
    list.replaceChildren()
    const packs = new Map<string,HTMLUListElement>()
    const selected = projects.filter(project => group(project.lang) === language.value)
    for (const project of selected) {
      if (!packs.has(project.pack)) {
        const section = document.createElement('section')
        const heading = document.createElement('h2')
        const items = document.createElement('ul')
        heading.textContent = project.pack
        section.append(heading, items)
        list.append(section)
        packs.set(project.pack, items)
      }
      const item = document.createElement('li')
      const link = document.createElement('a')
      link.href = project.path
      link.download = ''
      link.lang = project.lang
      link.textContent = project.name
      item.append(link)
      packs.get(project.pack)!.append(item)
    }
    status.textContent = selected.length + ' projects · 项目'
  }
  language.addEventListener('change', render)
  render()
} catch (error) { status.textContent = 'Could not load projects · 目录加载失败 · ' + (error instanceof Error ? error.message : String(error)) }
