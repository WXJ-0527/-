'use strict'

// Build-time compiler for the WXML subset in this project. Only trusted source
// files become JavaScript. Data supplied by the page stays in the scope object.
function decode(text) {
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }
  return text.replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, name) => entities[name])
}

function attributes(source) {
  const attrs = Object.create(null)
  const field = /\s*([:\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/y
  let pos = 0
  while (source.slice(pos).trim()) {
    field.lastIndex = pos
    const match = field.exec(source)
    if (!match) throw Error('Unsupported WXML attribute near ' + source.slice(pos, pos + 70))
    attrs[match[1]] = match[2] == null && match[3] == null ? true : decode(match[2] ?? match[3])
    pos = field.lastIndex
  }
  return attrs
}

function parse(source) {
  const root = { children: [] }
  const stack = [root]
  const token = /<!--[\s\S]*?-->|<\/([\w-]+)\s*>|<([\w-]+)((?:"[^"]*"|'[^']*'|[^"'<>])*?)(\/?)>|([^<]+)/gy
  let pos = 0
  while (pos < source.length) {
    token.lastIndex = pos
    const match = token.exec(source)
    if (!match) throw Error('Malformed WXML near ' + source.slice(pos, pos + 70))
    pos = token.lastIndex
    if (match[0].startsWith('<!--')) continue
    if (match[1]) {
      if (stack.length < 2 || stack.pop().tag !== match[1]) throw Error('Mismatched closing tag ' + match[1])
    } else if (match[2]) {
      const node = { tag: match[2], attrs: attributes(match[3]), children: [] }
      stack.at(-1).children.push(node)
      if (!match[4]) stack.push(node)
    } else if (match[5].trim()) {
      stack.at(-1).children.push({ text: decode(match[5].replace(/^\s*\n\s*|\s*\n\s*$/g, '')) })
    }
  }
  if (stack.length !== 1) throw Error('Unclosed WXML tag ' + stack.at(-1).tag)
  return root.children
}

function expression(source) {
  // Prefix identifiers but preserve dotted member names and quoted literals.
  const tokens = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[A-Za-z_$][\w$]*/g
  return source.trim().replace(tokens, (name, offset, input) => {
    if (/^['"]/.test(name) || ['true', 'false', 'null', 'undefined'].includes(name)) return name
    if (input.slice(0, offset).trimEnd().endsWith('.')) return name
    return 'scope.' + name
  })
}

function value(source) {
  if (source === true) return 'true'
  const matches = [...source.matchAll(/{{([\s\S]*?)}}/g)]
  if (!matches.length) return JSON.stringify(source)
  if (matches.length === 1 && matches[0][0] === source) return '(' + expression(matches[0][1]) + ')'
  let pos = 0
  const parts = []
  for (const match of matches) {
    if (match.index > pos) parts.push(JSON.stringify(source.slice(pos, match.index)))
    parts.push('str(' + expression(match[1]) + ')')
    pos = match.index + match[0].length
  }
  if (pos < source.length) parts.push(JSON.stringify(source.slice(pos)))
  return '(' + parts.join(' + ') + ')'
}

function compileNodes(nodes) {
  const expressions = []
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]
    if ('text' in node) {
      expressions.push('str(' + value(node.text) + ')')
      continue
    }
    const a = node.attrs
    const children = compileNodes(node.children)
    const attrs = Object.entries(a).filter(([key]) => !key.startsWith('wx:'))
      .map(([key, source]) => JSON.stringify(key) + ':' + value(source)).join(',')
    let out = node.tag === 'block' ? children : 'h(' + JSON.stringify(node.tag) + ',{' + attrs + '},' + children + ')'
    if (a['wx:if']) {
      let otherwise = 'null'
      const next = nodes[i + 1]
      if (next?.attrs && Object.hasOwn(next.attrs, 'wx:else')) {
        otherwise = compileNodes([next])
        i++
      } else if (next?.attrs?.['wx:elif']) {
        throw Error('Use separate wx:if blocks instead of wx:elif in the browser preview.')
      }
      out = '(' + value(a['wx:if']) + '?' + out + ':' + otherwise + ')'
    }
    if (a['wx:for']) {
      const item = JSON.stringify(a['wx:for-item'] || 'item')
      const index = JSON.stringify(a['wx:for-index'] || 'index')
      out = 'repeat(' + value(a['wx:for']) + ',scope,' + item + ',' + index + ',scope=>' + out + ')'
    }
    expressions.push(out)
  }
  return '[' + expressions.join(',\n') + ']'
}

function compile(source) {
  return '(scope, h, repeat, str) => ' + compileNodes(parse(source))
}

function css(source) {
  return source
    .replace(/position:\s*fixed\b/gi, 'position:absolute')
    .replace(/(-?(?:\d*\.)?\d+)rpx\b/g, 'calc($1 * var(--wx-rpx))')
    .replace(/(-?(?:\d*\.)?\d+)vh\b/g, 'calc($1 * var(--wx-vh))')
    .replace(/(^|[\s,>+~(])image(?=[\s.#:[{>,+~]|$)/gm, '$1img')
}

module.exports = { compile, css }
