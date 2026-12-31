const icons = {
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M6 18 18 6',
  check: 'm5 12 4 4L19 6',
  copy: 'M9 9h11v12H9zM15 5V3H4v12h2',
  edit: 'm14 6 4 4M4 20l4-1L20 7l-4-4L4 15z',
  trash: 'M4 7h16M9 7V4h6v3m-9 0 1 14h10l1-14M10 11v6m4-6v6',
  out: 'M10 4H4v16h6m-1-8h12m-5 5 5-5-5-5',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  refresh: 'M20 10a8 8 0 0 0-14-3L3 10m0-6v6h6m-5 4a8 8 0 0 0 14 3l3-3m0 6v-6h-6',
  cloud: 'M7 19h10a5 5 0 0 0 1-10 7 7 0 0 0-13 2 4.2 4.2 0 0 0 2 8Z',
  code: 'm7 7-5 5 5 5m10-10 5 5-5 5m-3-13-4 16',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.1M3 12h.1M3 18h.1',
  stack: 'm12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
  nodes: 'M9 3h6v6H9zM3 16h6v5H3zm12 0h6v5h-6zm-3-7v4m-6 3v-3h12v3',
  rule: 'M6 4v16m6-16v16m6-16v16M3 8h6m0 8h6m0-6h6',
  link: 'm9 15 6-6m-5-2 2-2a5 5 0 1 1 7 7l-2 2m-3 3-2 2a5 5 0 0 1-7-7l2-2',
  file: 'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h6',
  up: 'M12 17V3m-6 6 6-6 6 6M4 16v5h16v-5',
  down: 'M12 3v14m-6-6 6 6 6-6M4 16v5h16v-5',
  search: 'M18 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 6 5 5',
  key: 'M12 9a5 5 0 1 1 3 4.6L8 21H3v-5l9-7Zm5.5-.5h.01',
  github:
    'M8 21v-3c-3 .5-4-1-5-3m13 6v-4c0-1-.4-1.6-1-2 3-.4 6-1.5 6-6 0-1.5-.5-2.5-1.4-3.4.3-1.1.2-2.3-.2-3.3-1.6 0-3 .8-4 1.4a13 13 0 0 0-6.8 0c-1-.6-2.4-1.4-4-1.4-.4 1-.5 2.2-.2 3.3C3.5 6.5 3 7.5 3 9c0 4.5 3 5.6 6 6-.6.4-1 1-1 2v4',
}
export const icon = (key) =>
  `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[key]}"/></svg>`
export const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  )
export const $ = (s) => document.querySelector(s)
export const $$ = (s) => Array.from(document.querySelectorAll(s))
export const btn = (act, title, symbol, cls = '', arg = '') =>
  `<button type="button" class="${cls}" data-act="${act}" data-arg="${esc(arg)}" title="${esc(title)}" aria-label="${esc(title)}">${symbol ? icon(symbol) : ''}${cls.includes('square') ? '' : esc(title)}</button>`
export const choices = (items, current) =>
  items
    .map(([v, t]) => `<option value="${esc(v)}" ${v === current ? 'selected' : ''}>${esc(t)}</option>`)
    .join('')
export const brand = '<div class="brand"><img src="/wind.svg" alt="" width="35" height="35">Squall</div>'
export const formats = [
  ['clash', 'Clash / Mihomo'],
  ['singbox', 'sing-box'],
  ['provider', 'Clash Provider'],
  ['base64', 'Base64'],
  ['uri', 'URI 列表'],
]
let timeout
export function notify(msg, error = false) {
  clearTimeout(timeout)
  const bar = $('#notice')
  if (error && $('#modal').open) {
    $('#modal .error').textContent = msg
    return
  }
  bar.className = error ? 'bad' : ''
  bar.hidden = false
  bar.textContent = msg
  timeout = setTimeout(() => (bar.hidden = true), error ? 5500 : 2700)
}
export function dialog(title, body, actions = '', size = '') {
  const m = $('#modal')
  m.className = size
  m.innerHTML = `<div class="row head"><h2>${esc(title)}</h2>${btn('close', '关闭', 'close', 'square quiet')}</div>
    <div class="body">${body}</div><div class="error" role="alert"></div>
    <div class="foot">${actions || btn('close', '完成', null, 'primary')}</div>`
  if (!m.open) m.showModal()
  m.querySelector('.body').scrollTop = 0
}
export function close() {
  $('#modal').close()
  $('#modal').replaceChildren()
}
export async function copy(text) {
  try {
    await navigator.clipboard.writeText(text)
    notify('已复制到剪贴板')
  } catch {
    window.prompt('请手动复制', text)
  }
}
export const search = (placeholder) =>
  `<div class="search">${icon('search')}<input type="search" id="search" placeholder="${placeholder}" aria-label="${placeholder}"></div>`
export const time = (t) =>
  new Date(t).toLocaleString('zh-CN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
