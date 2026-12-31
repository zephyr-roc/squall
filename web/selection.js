export function matches(name, group) {
  const words = (s) =>
    (s || '')
      .toLowerCase()
      .split(/[,，|]/)
      .map((v) => v.trim())
      .filter(Boolean)
  const has = (w) => name.toLowerCase().includes(w)
  const include = words(group.include)
  return (!include.length || include.some(has)) && !words(group.exclude).some(has)
}

export function selected(group, sources) {
  return group.picks.flatMap((pick) => {
    const source = sources.find((s) => s.id === pick.id)
    const keys = pick.keys ? new Set(pick.keys) : null
    return (source?.nodes || [])
      .filter((n) => (!keys || keys.has(n.key)) && matches(n.name || n.value.name, group))
      .map((node) => ({ source, node }))
  })
}
