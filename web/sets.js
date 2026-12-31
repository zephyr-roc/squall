import { $, btn, choices, close, copy, dialog, esc, icon, notify, time } from './ui.js'

const versions = [
  ['auto', '自动识别'],
  ['1.8', '1.8 · v1'],
  ['1.9', '1.9 · v1'],
  ['1.10', '1.10 · v2'],
  ['1.11', '1.11 · v3'],
  ['1.12', '1.12 · v3'],
  ['1.13', '1.13 · v4'],
  ['1.14', '1.14 · v5'],
  ['1.15', '1.15 测试版 · v5'],
]
const minimum = ['', '1.8', '1.10', '1.11', '1.13', '1.14']
export const sbSelect = (id, sb = 'auto') =>
  `<label class="version">sing-box 版本<select id="${id}">${choices(versions, sb)}</select></label>`

export function setPage(sets) {
  if (!sets.length)
    return `<section class="welcome"><div>
    <h2>让规则跟随上游更新</h2><p>把远程规则集或本地文件托管到 Squall，按客户端选择输出格式。同一个规则集可以在不同方案里指向不同策略。</p>
    <div class="tools">${btn('setNew', '添加远程规则', 'cloud', 'primary') + btn('setFile', '上传文件', 'up')}</div>
    </div><div class="scene"></div></section>`
  return `<section class="panel">
    <div class="row setHead"><p>在方案的「分流规则」中引用。可独立复制规则链接或下载转换后的文件。</p>
    <small>每日 03:15 · 上海时间</small></div>
    ${sets
      .map(
        (s) => `<div class="setRow">
      <div class="identity"><span class="tile">${icon(s.type === 'remote' ? 'cloud' : 'file')}</span><div>
      <h3>${esc(s.name)} ${!s.enabled ? '<span class="badge">已暂停</span>' : ''}</h3>
      <small>${esc(s.format)} · ${s.count.toLocaleString()} 项 · ${s.type === 'remote' ? '每 ' + s.ttl + ' 分钟到期' : '静态文件'}</small>
      </div></div>
      <div><span class="chip">${esc(s.behavior)}</span> <span class="badge">sing-box ≥ ${minimum[s.minimum]}</span>
      <small class="${s.stale ? 'warn' : ''}">${s.stale ? '同步失败 · 上次成功' : '最近成功'} ${time(s.lastGood)}</small></div>
      <div class="tools">${s.type === 'remote' ? btn('setSync', '立即同步', 'refresh', 'square', s.id) : ''}
      ${btn('setEdit', '编辑规则集', 'edit', 'square', s.id) + btn('setExport', '转换与链接', 'link', '', s.id) + btn('remove', '删除规则集', 'trash', 'square quiet danger', s.id)}</div>
      </div>`
      )
      .join('')}</section>`
}

function edit(s = {}) {
  const remote = s.type !== 'file'
  dialog(
    s.id ? '编辑规则集' : '添加规则集',
    `
    <div class="switch">${btn('setNew', '远程同步', 'cloud', remote ? 'active' : '', s.id) + btn('setFile', '文件或文本', 'file', !remote ? 'active' : '', s.id)}</div>
    <div class="pair"><label>规则集名称<input id="setName" maxlength="64" placeholder="例如 视频服务" value="${esc(s.name)}" ${s.id ? 'readonly' : ''}></label>
    <label>更新间隔（分钟）<input id="setTtl" type="number" min="5" max="10080" value="${s.ttl || 1440}"></label></div>
    ${
      remote
        ? `<label>上游地址<input id="setURL" type="password" autocomplete="off" placeholder="https://…" value="${esc(s.url)}"></label>
      <small>每天自动检查，客户端拉取时也会更新到期规则。同步失败时保留最近成功的版本。</small>`
        : `<label>本地规则集<input id="setUpload" type="file" accept=".mrs,.srs,.yaml,.yml,.json,.txt,.list,.conf,.snippet"></label>
       <label>规则内容<textarea id="setText" spellcheck="false" placeholder="DOMAIN-SUFFIX,example.org&#10;IP-CIDR,192.168.0.0/16" ${s.binary ? 'disabled' : ''}>${s.binary ? '已载入二进制规则集，选择新文件即可替换。' : esc(s.text)}</textarea></label>`
    }
    <small>支持 MRS、SRS、Clash YAML、sing-box JSON 和文本列表。单个文件最多 4 MiB。名称保存后固定，用于方案引用。</small>`,
    btn('close', '取消') + btn('setSave', '解析并保存', 'check', 'primary')
  )
}

function exportDialog(s) {
  const binary = s.behavior === 'domain' || s.behavior === 'ipcidr'
  const items = []
  if (s.behavior !== 'sing-only') {
    items.push(['clash', 'Clash YAML · ' + s.behavior])
    if (binary) items.push(['mrs', 'Mihomo / Stash MRS · ' + s.behavior])
    else {
      if (s.domainCount) items.push(['mrs-domain', 'MRS · 仅域名（' + s.domainCount + ' 项）'])
      if (s.ipCount) items.push(['mrs-ipcidr', 'MRS · 仅 IP（' + s.ipCount + ' 项）'])
    }
    if (s.behavior !== 'classical') items.push(['classical', 'Clash YAML · classical'])
    items.push(['text', 'Clash 文本 · classical'], ['stash', 'Stash YAML · ' + s.behavior])
    if (binary) items.push(['stash-text', 'Stash 文本 · ' + s.behavior])
  }
  items.push(['srs', 'sing-box · SRS'])
  if (!s.adguard) items.push(['singbox', 'sing-box · JSON'])
  if (s.behavior !== 'sing-only')
    items.push(
      ['surge', 'Surge · RULE-SET'],
      ['loon', 'Loon · 规则列表'],
      ['qx', 'Quantumult X · Filter']
    )
  dialog(
    '转换与链接',
    `<div><h3>${esc(s.name)} · ${s.count.toLocaleString()} 项</h3>
    <small>${esc(s.reason || '下载为当前快照，订阅链接跟随托管内容更新。')}</small></div>
    <label>输出格式<select id="setFormat">${choices(items)}</select></label>
    <div id="setVersion">${sbSelect('setSb', s.minimum === 5 ? '1.14' : '1.13')}<small>内容至少需要 sing-box ${minimum[s.minimum]}（v${s.minimum}）。低于该版本的转换会被阻止。</small></div>
    <label id="qxLabel">Quantumult X 策略<input id="qxPolicy" value="${esc(s.policy || 'proxy')}" maxlength="64"></label>
    <small id="setWarning" class="warn"></small>
    ${s.hasFlags || s.policy ? '<small>托管的是匹配条件。原策略和 no-resolve 不会随条件自动转换，请在目标客户端设置。</small>' : ''}
    <div class="row reset"><small>${s.enabled ? '持有链接的人可更换格式并读取整个规则集。' : '所有链接已暂停，关联方案也会受到影响。'}</small>
    <div class="tools">${btn(s.enabled ? 'setPause' : 'setResume', s.enabled ? '暂停' : '恢复', null, '', s.id) + btn('setRotate', '重置', 'refresh', 'quiet danger', s.id)}</div></div>`,
    btn('setDownload', '下载文件', 'down', '', s.id) +
      (s.enabled ? btn('setCopy', '复制链接', 'copy', 'primary', s.id) : '')
  )
  toggleFormat()
}

export function toggleFormat() {
  const format = $('#setFormat').value
  $('#setVersion').hidden = !['singbox', 'srs'].includes(format)
  $('#qxLabel').hidden = format !== 'qx'
  $('#setWarning').textContent = format.startsWith('mrs-')
    ? '仅导出所选子集，其余条件不包含在此链接中。'
    : ''
  $('#modal .error').textContent = ''
}

let editing
export async function fileChanged(f) {
  if (!f) return
  if (f.size > 4 * 1024 * 1024) throw Error('文件超过 4 MiB')
  if (!$('#setName').value) $('#setName').value = f.name.replace(/\.[^.]+$/, '')
  const bytes = new Uint8Array(await f.arrayBuffer())
  editing.binary =
    /\.(srs|mrs)$/i.test(f.name) ||
    (bytes[0] === 40 && bytes[1] === 181) ||
    String.fromCharCode(...bytes.slice(0, 3)) === 'SRS'
  if (editing.binary) {
    let plain = ''
    for (let i = 0; i < bytes.length; i += 16384)
      plain += String.fromCharCode(...bytes.subarray(i, i + 16384))
    editing.text = btoa(plain)
    $('#setText').value = '已载入 ' + f.name + '，保存时将验证二进制内容。'
  } else {
    editing.text = new TextDecoder('utf8', { fatal: true }).decode(bytes)
    $('#setText').value = editing.text
  }
  $('#setText').disabled = editing.binary
}

export async function setAction(action, item, api, update) {
  const id = item?.id
  function remember() {
    editing.name = $('#setName').value.trim()
    editing.ttl = Number($('#setTtl').value)
    if ($('#setURL')) editing.url = $('#setURL').value.trim()
    else if (!editing.binary) editing.text = $('#setText').value
  }
  if (action === 'setNew' || action === 'setFile') {
    if ($('#setName')) remember()
    else editing = {}
    editing.type = action === 'setNew' ? 'remote' : 'file'
    edit(editing)
  } else if (action === 'setEdit') {
    const { input, binary } = await api('setInput', { id })
    editing = { ...item, binary, [item.type === 'file' ? 'text' : 'url']: input }
    edit(editing)
  } else if (action === 'setSave') {
    remember()
    const { id, rev, name, type, ttl, binary, url, text } = editing
    const input = type === 'remote' ? url : text
    if (!input || !name) throw Error('请填写名称并提供规则内容')
    if (!Number.isInteger(ttl) || ttl < 5 || ttl > 10080) throw Error('更新间隔为 5 至 10080 分钟')
    const saved = await api('setSave', {
      id,
      rev,
      name,
      type,
      ttl,
      binary: type === 'file' && !!binary,
      input,
    })
    close()
    update(saved)
    notify('已保存 ' + saved.count.toLocaleString() + ' 项规则')
  } else if (action === 'setSync') {
    update(await api('setSync', { id }))
    notify('已同步最新规则')
  } else if (action === 'setExport') exportDialog(item)
  else if (action === 'setCopy' || action === 'setDownload') {
    const format = $('#setFormat').value
    const result = await api('setExport', {
      id,
      format,
      sb: $('#setSb').value,
      policy: $('#qxPolicy').value,
      linkOnly: action === 'setCopy',
    })
    if (action === 'setCopy') {
      if (!result.path) throw Error('规则集已暂停')
      await copy(location.origin + result.path)
      close()
    } else {
      const a = document.createElement('a')
      const bytes = Uint8Array.from(atob(result.base64), (c) => c.charCodeAt(0))
      a.href = URL.createObjectURL(new Blob([bytes], { type: result.mime }))
      a.download = item.name + '-' + format + '.' + result.ext
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 3000)
    }
  } else {
    const change = action.slice(3).toLowerCase()
    if (change !== 'resume' && !confirm('这会停用旧规则集链接，并影响已下载的关联方案。确定继续？'))
      return
    const row = await api('setPublish', { id, rev: item.rev, change })
    update(row)
    exportDialog(row)
  }
}
