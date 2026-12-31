import { sbSelect, setAction, fileChanged, toggleFormat } from './sets.js'
import { $, $$, btn, choices, close, copy, dialog, esc, formats, notify } from './ui.js'
import {
  drawNodes,
  fallbackOptions,
  get,
  kindNames,
  login,
  picked,
  profiles,
  render,
  sources,
  state,
} from './views.js'

const modal = $('#modal')
const cancel = btn('close', '取消')
let source,
  picking,
  preview,
  policyGroups,
  sending = false
async function api(action, data = {}) {
  const res = await fetch('/api/' + action, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-squall': '1' },
    body: JSON.stringify(data),
  })
  const body = await res.json().catch(() => ({ error: '响应异常，请检查云函数部署与请求大小' }))
  if (!res.ok || body.error) {
    if (res.status === 401 && action !== 'login') {
      if (state.dirty) throw new Error('登录已过期，请先复制未保存的内容，再刷新登录')
      signOut()
    }
    throw new Error(body.error)
  }
  return body
}
function signOut() {
  close()
  source = picking = preview = null
  Object.assign(state, {
    items: [],
    sb: 'auto',
    draft: null,
    dirty: false,
    page: 'profiles',
    tab: 'groups',
  })
  login()
}
const allowed = () => !state.dirty || confirm('离开将丢弃本次修改，确定继续？')
function show() {
  render()
  if ($('#rows')) drawNodes()
}
function choose(p, tab = 'groups', dirty = false) {
  Object.assign(state, { page: 'profiles', tab, draft: p ? structuredClone(p) : null, dirty })
  show()
}
function upsert(row) {
  const index = state.items.findIndex((i) => i.id === row.id)
  if (index < 0) state.items.push(row)
  else state.items[index] = row
}
async function init() {
  const { items } = await api('list')
  state.items = items
  choose(profiles()[0])
}
$('#root').addEventListener('submit', async (e) => {
  e.preventDefault()
  const form = e.target
  form.querySelector('button').disabled = true
  try {
    await api('login', { key: form.elements.key.value })
    await init()
  } catch (error) {
    login(error.message)
  }
})
window.addEventListener('beforeunload', (e) => {
  if (state.dirty) {
    e.preventDefault()
    e.returnValue = true
  }
})
function mark() {
  state.dirty = true
  $('#dirty').textContent = '未保存'
}
function sourceForm(type) {
  source.type = type
  const remote = type === 'remote'
  dialog(
    source.id ? '编辑来源' : '添加来源',
    `
    <div class="switch">${Object.entries(kindNames)
      .map(([k, v]) => btn('type', v, null, k === type ? 'active' : '', k))
      .join('')}</div>
    <label>来源名称<input id="sourceName" maxlength="64" value="${esc(source.name)}" placeholder="例如 亚太线路"></label>
    ${
      remote
        ? `<label>订阅地址<input type="password" autocomplete="off" id="input" value="${esc(source.remote)}" placeholder="https://…"></label>
      <div class="pair"><label>缓存时间（分钟）<input id="ttl" type="number" min="5" max="10080" value="${source.ttl}"></label>
      <label>User-Agent<input id="ua" value="${esc(source.ua)}" maxlength="180"></label></div>
      <small>订阅被拉取时按需更新。仅接受公网 HTTPS 地址。</small>`
        : `${type === 'file' ? '<label>载入本地文件<input id="file" type="file" accept=".yaml,.yml,.json,.txt,.conf,.list"></label>' : ''}
      <label>${type === 'file' ? '文件内容' : '粘贴节点或配置'}<textarea id="input" spellcheck="false" placeholder="每行一条节点 URI，或粘贴 YAML / JSON">${esc(source.text)}</textarea></label>
      <small>支持 Clash、sing-box、Base64 和 URI，最多 2 MiB。只提取节点。</small>`
    }`,
    cancel + btn('saveSource', '解析并保存', 'check', 'primary')
  )
}
function readSource() {
  source.name = $('#sourceName').value.trim()
  if (source.type === 'remote') {
    source.remote = $('#input').value.trim()
    source.ttl = Number($('#ttl').value)
    source.ua = $('#ua').value.trim()
  } else source.text = $('#input').value
}
function beginSource(type, old = {}, input = '') {
  source = {
    id: old.id,
    rev: old.rev,
    name: old.name || '',
    remote: type === 'remote' ? input : '',
    text: type === 'remote' ? '' : input,
    ttl: old.ttl || 360,
    ua: old.ua || 'clash.meta',
  }
  sourceForm(type)
}
function showIssues(s) {
  dialog(
    '已保留 ' + s.nodes.length + ' 个节点',
    `<p>跳过 ${s.skipped.length} 项</p><pre>${esc(s.skipped.slice(0, 80).join('\n'))}</pre>`
  )
}
function makeGroup(i) {
  return { name: i === 1 ? '代理' : '策略组 ' + i, mode: 'select', include: '', exclude: '', picks: [] }
}
function startPicking(index) {
  const g = state.draft.groups[index]
  picking = { index, values: new Map(g.picks.map((k) => [k.id, k.keys ? new Set(k.keys) : 'all'])) }
  dialog(
    '选择节点',
    `<p>选择“全部”会自动跟随上游增减。手选节点按名称与协议跟踪。</p>
    <input type="search" id="filter" aria-label="搜索节点" placeholder="筛选节点名称或协议">
    <div id="pool"></div>`,
    cancel + btn('apply', '应用选择', 'check', 'primary'),
    'wide'
  )
  pool()
}
function pool() {
  const query = $('#filter').value.trim().toLowerCase()
  $('#pool').innerHTML = sources()
    .map((s) => {
      const mode = picking.values.get(s.id)
      const nodes = s.nodes.filter((n) => (n.name + ' ' + n.type).toLowerCase().includes(query))
      const open = query || mode instanceof Set
      return `<details ${open ? 'open' : ''} data-id="${s.id}"><summary>${esc(s.name)} <span>${s.nodes.length} 个</span>
      <strong>${mode === 'all' ? '已选全部' : mode?.size ? '已选 ' + mode.size : '未选'}</strong></summary>
      <div class="selectTools">${btn('all', '全部', null, mode === 'all' ? 'tint' : '', s.id)}
        ${btn('none', '清空', null, '', s.id)}${query ? btn('filtered', '选中匹配项', null, '', s.id) : ''}</div>
      <div class="checks">${nodes.map((n) => `<label><input type="checkbox" data-source="${s.id}" value="${n.key}" ${mode === 'all' || mode?.has(n.key) ? 'checked' : ''}>${esc(n.name)} <small>${esc(n.type)}</small></label>`).join('') || '<small>未找到匹配项</small>'}</div></details>`
    })
    .join('')
}
function ruleImport() {
  policyGroups = []
  const targets = [...state.draft.groups.map((g) => g.name), 'DIRECT', 'REJECT']
  dialog(
    '导入分流规则',
    `<label>将所有导入的条件指向<select id="to">${choices(
      targets.map((k) => [k, k]),
      $('#target').value
    )}</select></label>
    <div class="row"><select id="ruleSource" aria-label="从订阅源提取规则">${choices(sources().map((s) => [s.id, s.name]))}</select>
    ${btn('extract', '读取来源规则', 'cloud')}</div>
    <div id="policies"></div>
    <label>或使用规则文件<input id="file" type="file" accept=".yaml,.yml,.json,.txt,.list,.conf"></label>
    <textarea id="input" spellcheck="false" placeholder="域名 / CIDR 列表、Clash rules 或 payload、sing-box route.rules"></textarea>
    <small>追加到末尾，忽略原有目标、兜底与不支持的条件。导入后请检查顺序。</small>`,
    cancel + btn('addRules', '追加规则', 'plus', 'primary')
  )
}
function append(text) {
  state.draft.rules = [state.draft.rules.trimEnd(), text].filter(Boolean).join('\n')
  $('#rules').value = state.draft.rules
  $('#rules').scrollTop = $('#rules').scrollHeight
  mark()
}
async function previewConfig(format) {
  preview = null
  if ($('#linkSb')) $('#linkSb').value = state.sb
  dialog(
    '预览配置',
    `<div class="row"><select aria-label="预览格式" id="format">${choices(formats, format)}</select>
    ${format === 'singbox' ? sbSelect('previewSb', state.sb) : ''}
    <small id="previewCount"></small></div>
    <div id="previewWarnings"></div>
    <pre>正在生成…</pre>`,
    btn('copyOutput', '复制内容', 'copy') + btn('download', '下载配置', 'down', 'primary'),
    'wide'
  )
  const output = $('#modal pre')
  const actions = $$('#modal .foot button')
  actions.forEach((b) => (b.disabled = true))
  try {
    const result = await api('preview', { ...state.draft, format, sb: state.sb })
    if (!output.isConnected) return
    preview = result
    $('#previewCount').textContent = '合并去重后 ' + result.count + ' 个节点'
    $('#previewWarnings').innerHTML = result.warnings
      .map((w) => `<p class="warn">${esc(w)}</p>`)
      .join('')
    output.textContent = result.output
    actions.forEach((b) => (b.disabled = false))
  } catch (e) {
    if (!output.isConnected) return
    output.hidden = true
    throw e
  }
}
async function act(action, arg) {
  const p = state.draft
  const g = p?.groups[arg]
  const item = get(arg)
  if (action.startsWith('set'))
    return setAction(action, item, api, (row) => {
      upsert(row)
      show()
    })
  switch (action) {
    case 'bind':
      append(['RULE-SET', $('#bindSet').value, $('#bindTarget').value].join(','))
      break
    case 'logout':
      if (allowed()) {
        await api('logout')
        signOut()
      }
      break
    case 'goto':
      state.page = arg
      show()
      break
    case 'tab':
      state.tab = arg
      show()
      break
    case 'open':
      if (allowed()) choose(item)
      break
    case 'close':
      close()
      break
    case 'new': {
      if (!sources().length) return beginSource('remote')
      if (!allowed()) break
      const first = makeGroup(1)
      if (sources().length === 1) first.picks = [{ id: sources()[0].id }]
      choose({ name: '我的订阅', groups: [first], rules: '', fallback: first.name }, 'groups', true)
      $('#name').select()
      break
    }
    case 'clone': {
      const { name, groups, rules, fallback } = p
      choose({ name: name + ' 副本', groups, rules, fallback }, 'groups', true)
      break
    }
    case 'save': {
      const saved = await api('profile', p)
      upsert(saved)
      choose(saved, p.id ? state.tab : 'links')
      notify('已保存，订阅链接将使用最新配置')
      break
    }
    case 'remove':
      if (
        !confirm(
          '确定删除「' + item.name + '」？' + (item.kind === 'profile' ? '所有订阅链接将立即失效。' : '')
        )
      )
        break
      if (
        item.kind === 'source' &&
        p?.groups.some((x) => x.picks.some((k) => k.id === item.id)) &&
        state.dirty
      )
        throw Error('请先从编辑中的方案移除此来源')
      await api('remove', { id: item.id, rev: item.rev })
      state.items = state.items.filter((i) => i.id !== arg)
      if (item.kind === 'profile') choose(profiles()[0])
      else show()
      notify('已删除')
      break
    case 'pause':
    case 'resume':
    case 'rotate': {
      if (
        action !== 'resume' &&
        !confirm(
          action === 'pause'
            ? '确定暂停所有格式的订阅？'
            : '确定重置？之前发出的所有订阅链接将永久失效。'
        )
      )
        break
      const next = await api('publish', { id: p.id, rev: p.rev, change: action })
      upsert(next)
      choose(next, 'links')
      notify('已更新订阅状态')
      break
    }
    case 'copy': {
      await api('preview', { ...p, format: arg === 'auto' ? 'clash' : arg, sb: state.sb })
      const { path } = await api('link', { id: p.id })
      const url = new URL(path, location.origin)
      if (arg !== 'auto') url.searchParams.set('format', arg)
      if (['auto', 'singbox'].includes(arg) && state.sb !== 'auto') url.searchParams.set('sb', state.sb)
      await copy(url.href)
      break
    }
    case 'add':
    case 'file':
    case 'manual':
      beginSource(action === 'add' ? 'remote' : action)
      break
    case 'edit':
      beginSource(item.type, item, (await api('input', { id: item.id })).input)
      break
    case 'type':
      readSource()
      sourceForm(arg)
      break
    case 'refresh':
    case 'saveSource': {
      let s
      if (action === 'refresh') s = await api('refresh', { id: arg })
      else {
        readSource()
        const { id, rev, name, type, ua, ttl, remote, text } = source
        if (!name) throw Error('请填写来源名称')
        if (!(type === 'remote' ? remote : text.trim())) throw Error('请填写订阅地址或节点内容')
        s = await api('source', {
          id,
          rev,
          name,
          type,
          ua,
          ttl,
          input: type === 'remote' ? remote : text,
        })
        close()
      }
      upsert(s)
      show()
      if (s.skipped.length) showIssues(s)
      else notify('已载入 ' + s.nodes.length + ' 个节点')
      break
    }
    case 'issues':
      showIssues(item)
      break
    case 'more':
      drawNodes(Number(arg))
      break
    case 'group':
      if (p.groups.length >= 24) throw Error('每个方案最多 24 个组')
      p.groups.push(makeGroup(p.groups.length + 1))
      mark()
      show()
      $$('.groupTop input').at(-1).select()
      break
    case 'ungroup':
      if (p.fallback === g.name) p.fallback = p.groups.find((x) => x !== g).name
      p.groups.splice(Number(arg), 1)
      mark()
      show()
      break
    case 'pick':
      startPicking(arg)
      break
    case 'all':
    case 'none':
    case 'filtered': {
      const el = $('details[data-id="' + arg + '"]')
      if (action === 'all') picking.values.set(arg, 'all')
      if (action === 'none') picking.values.delete(arg)
      if (action === 'filtered') {
        const keys = new Set($$('input[data-source="' + arg + '"]').map((el) => el.value))
        picking.values.set(arg, keys)
      }
      pool()
      if (el.open) $('details[data-id="' + arg + '"]').open = true
      break
    }
    case 'apply':
      p.groups[picking.index].picks = Array.from(picking.values.entries())
        .filter(([, v]) => v === 'all' || v.size)
        .map(([id, v]) => (v === 'all' ? { id } : { id, keys: [...v] }))
      close()
      mark()
      show()
      break
    case 'append': {
      const v = $('#value').value.trim()
      if (!v || v.includes(',')) throw Error('请填写单个匹配值')
      append([$('#op').value, v, $('#target').value].join(','))
      $('#value').value = ''
      break
    }
    case 'import':
      ruleImport()
      break
    case 'extract': {
      if ($('#input').value && !confirm('用来源规则替换当前导入框中的内容？')) break
      const result = await api('sourceRules', { id: $('#ruleSource').value })
      if (!modal.open) break
      policyGroups = result.groups
      $('#policies').innerHTML =
        `<label>选择原策略<select id="policy">${choices(policyGroups.map((g, i) => [String(i), g.name + ' · ' + g.text.split('\n').length + ' 条']))}</select></label>
        <small>已跳过 ${result.skipped} 条兜底或不兼容规则。这是一份快照，不会自动更新。</small>`
      $('#input').value = policyGroups[0].text
      $('#file').value = ''
      break
    }
    case 'addRules': {
      const { text, skipped } = await api('rules', { raw: $('#input').value, target: $('#to').value })
      append(text)
      close()
      notify('追加 ' + text.split('\n').length + ' 条，跳过 ' + skipped + ' 项')
      break
    }
    case 'preview': {
      const used = p.rules
        .split('\n')
        .map((x) => x.split(',').map((y) => y.trim()))
        .filter((x) => x[0].toUpperCase() === 'RULE-SET')
        .map((x) => x[1])
      const only = state.items.filter(
        (i) => i.kind === 'ruleset' && i.behavior === 'sing-only' && used.includes(i.name)
      )
      if (only.some((i) => i.minimum === 5) && state.sb === 'auto') state.sb = '1.14'
      await previewConfig(only.length ? 'singbox' : 'clash')
      break
    }
    case 'copyOutput':
      await copy(preview.output)
      break
    case 'download': {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([preview.output], { type: preview.mime }))
      a.download = p.name + '.' + preview.ext
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 3000)
      break
    }
  }
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]')
  if (!b || sending) return
  sending = true
  b.disabled = true
  if (modal.open) $('#modal .error').textContent = ''
  try {
    await act(b.dataset.act, b.dataset.arg)
  } catch (e) {
    notify(e.message, true)
  } finally {
    sending = false
    b.disabled = false
  }
})
document.addEventListener('input', (e) => {
  const el = e.target,
    v = el.value,
    p = state.draft
  if (el.id === 'filter') return pool()
  if (['search', 'origin'].includes(el.id)) return drawNodes()
  if (el.dataset.field) {
    const i = el.closest('.group').dataset.index
    const group = p.groups[i],
      field = el.dataset.field
    if (field === 'name' && group.name === p.fallback) p.fallback = v
    group[field] = v
    $('#fallback').innerHTML = fallbackOptions(p)
    $('#picked' + i).innerHTML = picked(group)
    mark()
  } else if (['name', 'rules', 'fallback'].includes(el.id)) {
    p[el.id] = v
    mark()
    if (state.tab === 'links') $('.content').innerHTML = '<p>请先保存方案，再复制订阅链接。</p>'
  }
})
document.addEventListener('change', async (e) => {
  const el = e.target
  try {
    if (el.dataset.field === 'name') {
      const old = el.defaultValue.trim(),
        name = el.value.trim()
      const p = state.draft
      if (
        old &&
        name &&
        old !== name &&
        !['DIRECT', 'REJECT'].includes(old) &&
        !p.groups.some((g) => g.name.trim() === old)
      ) {
        p.rules = p.rules
          .split('\n')
          .map((line) => {
            const parts = line.split(',')
            if (!line.trimStart().startsWith('#') && parts[2]?.trim() === old) parts[2] = name
            return parts.join(',')
          })
          .join('\n')
      }
      el.defaultValue = el.value
    }
    if (el.id === 'policy') $('#input').value = policyGroups[Number(el.value)].text
    if (el.id === 'ruleSource') {
      if ($('#policy')) $('#input').value = ''
      $('#policies').replaceChildren()
    }
    if (el.id === 'file' && el.files[0]) {
      const f = el.files[0]
      if (f.size > 2 * 1024 * 1024) throw Error('文件超过 2 MiB')
      $('#input').value = await f.text()
      $('#policies')?.replaceChildren()
      if ($('#sourceName') && !$('#sourceName').value)
        $('#sourceName').value = f.name.replace(/\.[^.]+$/, '')
    }
    if (el.id === 'setUpload' && el.files[0]) await fileChanged(el.files[0])
    if (el.id === 'setFormat') toggleFormat()
    if (el.id === 'linkSb' || el.id === 'previewSb') state.sb = el.value
    if (el.id === 'format' || el.id === 'previewSb') {
      await previewConfig($('#format').value)
    }
    if (el.dataset.source) {
      const src = get(el.dataset.source)
      let keys = picking.values.get(src.id)
      if (keys === 'all') keys = new Set(src.nodes.map((n) => n.key))
      keys ||= new Set()
      if (el.checked) keys.add(el.value)
      else keys.delete(el.value)
      picking.values.set(src.id, keys)
      el.closest('details').querySelector('strong').textContent = '已选 ' + keys.size
      el.closest('details').querySelector('button').classList.remove('tint')
    }
  } catch (e) {
    notify(e.message, true)
  }
})
modal.addEventListener('cancel', () => modal.replaceChildren())
init().catch((e) => login(e.message === '请重新登录' ? '' : e.message))
