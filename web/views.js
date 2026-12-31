import { sbSelect, setPage } from './sets.js'
import { $, btn, choices, esc, icon, formats, brand, search, time } from './ui.js'
import { selected } from './selection.js'

export const kindNames = { remote: '上游订阅', file: '静态文件', manual: '自定义节点' }
export const kindIcons = { remote: 'cloud', file: 'file', manual: 'code' }
export const state = {
  items: [],
  sb: 'auto',
  page: 'profiles',
  tab: 'groups',
  draft: null,
  dirty: false,
}
export const sources = () => state.items.filter((i) => i.kind === 'source')
export const profiles = () => state.items.filter((i) => i.kind === 'profile')
export const get = (id) => state.items.find((i) => i.id === id)
const status = (yes) => `<span class="badge ${yes ? 'ok' : ''}">${yes ? '已发布' : '已暂停'}</span>`
const stat = (v, t) => `<strong>${v}</strong> ${t}`
const empty = (s) => `<div class="nothing">${s}</div>`

export function login(msg = '') {
  $('#root').innerHTML = `<div class="gateway"><section class="login">
    <div class="scenery">${brand}</div>
    <form id="login">
      <h1>登录工作空间</h1><p>管理订阅源、节点和分流规则。</p>
      <label>管理密钥<div class="password">${icon('key')}<input name="key" type="password" autocomplete="current-password" placeholder="SQUALL_ADMIN_TOKEN" required></div></label>
      <div class="error" role="alert">${esc(msg)}</div>
      <button class="primary" type="submit">进入 Squall ${icon('arrow')}</button>
    </form></section></div>`
}
const titles = { profiles: '订阅方案', sources: '订阅源', nodes: '节点库', sets: '规则集' }
export function render() {
  const { page, draft, dirty } = state
  const saved = profiles(),
    all = sources()
  const nodes = all.reduce((n, s) => n + s.nodes.length, 0)
  const sets = state.items.filter((i) => i.kind === 'ruleset')
  const actions =
    page === 'sets'
      ? btn('setNew', '添加规则集', 'plus', 'primary')
      : page === 'profiles'
        ? btn('new', '新建方案', 'plus', 'primary')
        : btn('manual', '自定义节点', 'code') + btn('add', '添加来源', 'plus', 'primary')
  $('#root').innerHTML = `<header><div class="wrap header">
    ${brand}
    <nav>${Object.entries(titles)
      .map(([v, k]) =>
        btn(
          'goto',
          k,
          { profiles: 'stack', sources: 'cloud', nodes: 'nodes', sets: 'rule' }[v],
          v === page ? 'active' : '',
          v
        )
      )
      .join('')}</nav>
    <div class="tools"><a class="square quiet" href="https://github.com/zephyr-roc/squall" aria-label="GitHub" title="GitHub" target="_blank" rel="noreferrer">${icon('github')}</a>
      ${btn('logout', '退出登录', 'out', 'square quiet')}</div>
    </div></header>
    <main class="wrap">
      <div class="row pageTitle"><div><h1>${titles[page]}</h1>
        <p>${stat(saved.length, '个方案')}<i>·</i>${stat(all.length, '个来源')}<i>·</i>${stat(nodes, '个节点')}</p></div>
        <div class="tools">${actions}</div></div>
      ${
        page === 'sets'
          ? setPage(sets)
          : !all.length
            ? welcome()
            : page === 'sources'
              ? sourceTable(all)
              : page === 'nodes'
                ? nodeTable(all)
                : !draft
                  ? welcome()
                  : `<div class="workspace">
      <aside><h4>我的方案 <span>${saved.length}</span></h4>
      ${!draft.id ? `<button class="profile active">${icon('stack')}<div>新建方案<small>尚未保存</small></div></button>` : ''}
      ${saved
        .map(
          (
            p
          ) => `<button data-act="open" data-arg="${p.id}" class="profile ${p.id === draft.id ? 'active' : ''}">
        ${icon('stack')}<div>${esc(p.name)}<small>${p.groups.length} 个策略组 · ${p.enabled ? '已发布' : '已暂停'}</small></div></button>`
        )
        .join('')}
      </aside>
      <section class="panel">
        <div class="editorTop row"><div class="nameRow"><input id="name" value="${esc(draft.name)}" placeholder="输入方案名称" maxlength="64" aria-label="方案名称">
          ${draft.id ? status(draft.enabled) : ''}<span id="dirty">${dirty ? '未保存' : ''}</span></div>
          <div class="tools">${btn('preview', '预览', 'code') + btn('save', '保存方案', 'check', 'primary')}</div></div>
        <div class="tabs">${[
          ['groups', '节点组合'],
          ['rules', '分流规则'],
          ['links', '订阅链接'],
        ]
          .map(([v, t]) => btn('tab', t, null, state.tab === v ? 'active' : '', v))
          .join('')}</div>
        <div class="content">${state.tab === 'groups' ? groups(draft) : state.tab === 'rules' ? rules(draft) : links(draft)}</div>
        ${
          draft.id
            ? `<div class="row bottom"><small>上次保存于 ${time(draft.updated)}</small><div class="tools">
        ${btn('clone', '复制方案', 'copy', 'quiet') + btn('remove', '删除方案', 'trash', 'quiet danger', draft.id)}</div></div>`
            : ''
        }
      </section></div>`
      }
    </main>`
}

function welcome() {
  const has = sources().length
  return `<section class="welcome"><div>
    <h2>${has ? '组合你的第一个订阅方案' : '从第一个订阅源开始'}</h2>
    <p>${has ? '从已有来源选择节点，按使用场景分组。保存后即可复制订阅链接。' : '添加上游链接、上传配置文件，或直接粘贴节点。不同来源的节点可以在同一个方案里使用。'}</p>
    <div class="tools">${has ? btn('new', '新建方案', 'plus', 'primary') : btn('add', '添加来源', 'plus', 'primary') + btn('file', '上传文件', 'up')}</div>
    </div><div class="scene"></div></section>`
}
function sourceTable(all) {
  return `<section class="panel">${all
    .map(
      (s) => `<div class="row source">
    <div class="identity"><span class="tile">${icon(kindIcons[s.type])}</span><div><h3>${esc(s.name)}</h3>
      <small>${kindNames[s.type]} · ${s.format} · ${s.nodes.length} 个节点</small></div></div>
    <div class="detail"><small>${time(s.lastGood)} ${s.type === 'remote' ? '同步' : '录入'}</small>
      ${s.type === 'remote' ? `<small>缓存 ${s.ttl} 分钟${s.stale ? ' · 更新失败' : ''}</small>` : ''}
      ${s.skipped.length ? btn('issues', '跳过 ' + s.skipped.length + ' 项', null, 'quiet danger', s.id) : ''}</div>
    <div class="tools">${s.type === 'remote' ? btn('refresh', '更新', 'refresh', 'square', s.id) : ''}
      ${btn('edit', '编辑', 'edit', 'square', s.id) + btn('remove', '删除', 'trash', 'square danger', s.id)}</div>
    </div>`
    )
    .join('')}</section>`
}
function nodeTable(all) {
  return `<section class="panel"><div class="toolbar">${search('搜索名称或协议')}
    <select id="origin" aria-label="来源">${choices([['', '全部来源'], ...all.map((s) => [s.id, s.name])], '')}</select></div>
    <div id="rows"></div></section>`
}
export function drawNodes(limit = 100) {
  const text = $('#search').value.trim().toLowerCase(),
    id = $('#origin').value
  const rows = sources()
    .filter((s) => !id || s.id === id)
    .flatMap((s) =>
      s.nodes.filter((n) => (n.name + ' ' + n.type).toLowerCase().includes(text)).map((n) => [s, n])
    )
  $('#rows').innerHTML =
    rows
      .slice(0, limit)
      .map(
        ([s, n]) => `<div class="nodeLine">
    <span class="protocol">${esc(n.type)}</span><div>${esc(n.name)}</div><small>${esc(s.name)}</small>
    ${btn('edit', '编辑来源', 'edit', 'square quiet', s.id)}</div>`
      )
      .join('') +
    (!rows.length
      ? empty('没有符合条件的节点')
      : limit < rows.length
        ? `<div class="more">${btn('more', '显示更多（剩余 ' + (rows.length - limit) + '）', null, '', limit + 100)}</div>`
        : '')
}
function groups(p) {
  return `<div class="row intro"><p>一个组可以同时使用多个来源。组名可直接用于分流规则。</p>${btn('group', '添加组', 'plus')}</div>
    ${p.groups
      .map(
        (g, i) => `<div class="group" data-index="${i}">
      <div class="groupTop"><span class="number">${String(i + 1).padStart(2, '0')}</span>
        <input data-field="name" maxlength="64" aria-label="组名" placeholder="策略组名称" value="${esc(g.name)}">
        <select data-field="mode" aria-label="选择方式">${choices(
          [
            ['select', '手动选择'],
            ['url-test', '自动测速'],
          ],
          g.mode
        )}</select>
        ${p.groups.length > 1 ? btn('ungroup', '移除策略组', 'trash', 'square quiet danger', i) : ''}</div>
      <div class="picked" id="picked${i}">${picked(g)}</div>
      <div class="pair">
        <label>包含关键词<input data-field="include" value="${esc(g.include)}" placeholder="例如 香港, HK" maxlength="300"></label>
        <label>排除关键词<input data-field="exclude" value="${esc(g.exclude)}" placeholder="例如 到期, 剩余" maxlength="300"></label>
      </div>
      <div class="row"><small>多个关键词用逗号分隔，匹配任一项</small>${btn('pick', '选择节点', 'nodes', '', i)}</div></div>`
      )
      .join('')}
    <label class="fallback">默认策略<select id="fallback">${fallbackOptions(p)}</select></label>`
}
export function fallbackOptions(p) {
  return choices([...p.groups.map((g) => [g.name, g.name]), ['DIRECT', 'DIRECT']], p.fallback)
}
export function picked(g) {
  const all = sources(),
    list = selected(g, all)
  return `<strong class="${list.length ? '' : 'warn'}">${list.length} 个匹配</strong>${
    g.picks
      .map((k) => {
        const item = get(k.id)
        return `<span class="chip">${esc(item?.name || '来源已删除')} · ${k.keys ? k.keys.length + ' 个' : '全部'}</span>`
      })
      .join('') || '<small>尚未选择来源</small>'
  }`
}
function rules(p) {
  const sets = state.items.filter((i) => i.kind === 'ruleset' && i.enabled)
  const targets = [...p.groups.map((g) => g.name), 'DIRECT', 'REJECT']
  const types = [
    'DOMAIN-SUFFIX',
    'DOMAIN',
    'DOMAIN-KEYWORD',
    'IP-CIDR',
    'IP-CIDR6',
    'DST-PORT',
    'SRC-PORT',
    'PROCESS-NAME',
    'NETWORK',
  ]
  return `<div class="row intro"><p>按从上到下的顺序匹配，第一条命中的规则生效。</p>${btn('import', '导入规则', 'up')}</div>
    <div class="bind">${
      sets.length
        ? `<select id="bindSet" aria-label="托管规则集">${choices(sets.map((s) => [s.name, s.name]))}</select>
      <select id="bindTarget" aria-label="规则集目标策略">${choices(targets.map((k) => [k, k]))}</select>
      ${btn('bind', '引用规则集', 'link')}`
        : `<small>可单独托管和同步规则集，并在这里引用。</small>${btn('goto', '管理规则集', 'rule', '', 'sets')}`
    }</div>
    <div class="builder">
      <select id="op" aria-label="规则类型">${choices(types.map((k) => [k, k]))}</select>
      <input id="value" aria-label="匹配值" placeholder="example.org">
      <select id="target" aria-label="目标策略">${choices(targets.map((k) => [k, k]))}</select>
      ${btn('append', '添加规则', 'plus', 'square')}</div>
    <textarea spellcheck="false" id="rules" aria-label="规则列表" placeholder="DOMAIN-SUFFIX,example.org,DIRECT&#10;DOMAIN-KEYWORD,ads,REJECT">${esc(p.rules)}</textarea>
    <small>每行一条，支持 # 注释。兜底规则由默认策略生成。</small>
    <label class="fallback">默认策略<select id="fallback">${fallbackOptions(p)}</select></label>`
}
function links(p) {
  if (!p.id || state.dirty) return empty('保存方案后即可生成并复制订阅链接。')
  return `<div class="row intro"><p>持有链接的人能读取节点凭据，请妥善保管。</p>
    ${btn(p.enabled ? 'pause' : 'resume', p.enabled ? '暂停订阅' : '恢复订阅', null, p.enabled ? '' : 'primary')}</div>
    ${
      !p.enabled
        ? empty('订阅已暂停，所有格式的链接均已停用。')
        : `<div class="versionBar">${sbSelect('linkSb', state.sb)}<small>自动识别根据客户端的 User-Agent 选择版本，无法识别时使用 1.13。</small></div>` +
          [['auto', '自动识别'], ...formats]
            .map(
              ([f, t]) => `<div class="row link">
        <div><h3>${t}</h3><small>${['provider', 'base64', 'uri'].includes(f) ? '仅节点' : '节点、策略组与规则'}</small></div>
        ${btn('copy', '复制链接', 'copy', '', f)}</div>`
            )
            .join('')
    }
    <div class="row reset"><small>重置后，所有旧链接将永久失效。</small>${btn('rotate', '重置链接', 'refresh', 'quiet danger')}</div>`
}
