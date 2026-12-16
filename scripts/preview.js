'use strict'

// Build a network-independent browser demo from the native mini-program.
// No duplicate menu, order logic or recommendation data is maintained here.
const fs = require('node:fs')
const path = require('node:path')
const { Script } = require('node:vm')
const { compile, css } = require('./preview/compile')
const boot = require('./preview/runtime')

const project = path.resolve(__dirname, '..')
const source = path.join(project, 'miniprogram')
const text = file => fs.readFileSync(file, 'utf8')
const safeHTML = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const safeScript = code => code.replace(/<\/script/gi, '<\\/script')
const safeStyle = code => code.replace(/<\/style/gi, '<\\/style')

function build(input = source) {
  const read = name => text(path.join(input, name))
  const config = JSON.parse(read('app.json'))
  const tables = []
  const files = new Map()
  const assets = {}

  // Only include local modules reachable from registered entry points.
  function collect(file) {
    if (!file.endsWith('.js')) file += '.js'
    if (files.has(file)) return
    if (!/^(?:app|(?:lib|pages)\/[\w/-]+)\.js$/.test(file)) throw Error('Unexpected module ' + file)
    const content = read(file)
    const factory = 'function(module,exports,require,Page,wx,App,getApp,getCurrentPages){\n' + content + '\n}'
    files.set(file, factory)
    for (const [, dependency] of content.matchAll(/\brequire\(\s*['"](\.[^'"]+)['"]\s*\)/g)) {
      collect(path.posix.join(path.posix.dirname(file), dependency))
    }
  }
  collect('app.js')
  for (const entry of config.pages) {
    collect(entry + '.js')
    const settings = JSON.parse(read(entry + '.json'))
    const styleFile = path.join(input, entry + '.wxss')
    const sheet = fs.existsSync(styleFile) ? css(text(styleFile)) : ''
    const render = compile(read(entry + '.wxml'))
    const meta = 'settings:' + JSON.stringify(settings) + ',css:' + JSON.stringify(sheet)
    tables.push(JSON.stringify(entry) + ':{' + meta + ',render:' + render + '}')
  }
  for (const file of fs.readdirSync(path.join(input, 'assets'))) {
    if (!/^[\w-]+\.(png|jpe?g|webp)$/i.test(file)) continue
    const mime = path.extname(file).slice(1).toLowerCase().replace('jpg', 'jpeg')
    const bytes = fs.readFileSync(path.join(input, 'assets', file))
    assets['assets/' + file] = 'data:image/' + mime + ';base64,' + bytes.toString('base64')
  }

  const factories = Array.from(files, ([name, body]) => JSON.stringify(name) + ':' + body)
  const script = safeScript('(' + boot.toString() + ')({\nconfig:' + JSON.stringify(config) +
    ',\npages:{' + tables.join(',\n') + '},\nfiles:{' + factories.join(',\n') +
    '},\nassets:' + JSON.stringify(assets) + '\n})')
  // Report compilation errors during generation, before overwriting a working preview.
  new Script(script, { filename: 'compiled-preview.js' })
  const shellCSS = text(path.join(__dirname, 'preview/shell.css'))
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#fffdf9">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<title>${safeHTML(config.window.navigationBarTitleText)} · 微信小程序交互预览</title>
<link rel="icon" href="${assets['assets/cup-on.png'] || 'data:,'}">
<style>${safeStyle(shellCSS + '\n' + css(read('app.wxss')))}</style>
<style id="wx-styles"></style>
</head>
<body>
<aside id="showcase" aria-label="体验指南">
  <div class="wordmark"><img src="${assets['assets/sun.png']}" alt=""> DAYBREAK COFFEE</div>
  <h1>初醒咖啡</h1>
  <p class="intro-copy">用一句话点齐同事的咖啡，再从店长的视角，看看这笔订单如何影响营业额和库存。</p>
  <div class="tryout">
    <p class="lead">选择一个场景，开始体验</p>
    <button class="demo-line" data-launch="group"><span>01</span><div><b>AI 多人点单</b><p>一杯少糖热生椰、两杯无糖冰美式，45 元的预算够吗？</p></div><i>↗</i></button>
    <button class="demo-line" data-launch="staff"><span>02</span><div><b>门店制作队列</b><p>完成一笔模拟下单，再接单制作，核对取餐号。</p></div><i>↗</i></button>
    <button class="demo-line" data-launch="manager"><span>03</span><div><b>店长经营看板</b><p>点选柱形图查看当日明细，按最近 7 天的销量补货。</p></div><i>↗</i></button>
  </div>
  <div class="simulator"><i></i> 微信小程序交互预览　·　模拟支付，不会扣款</div>
</aside>
<main id="device" aria-label="微信小程序交互预览">
  <header id="wx-nav">
    <button class="wx-ui" id="wx-back" aria-label="返回" hidden><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 4l-8 8 8 8"/></svg></button>
    <span id="wx-title"></span>
    <button class="wx-ui" id="wx-refresh" aria-label="刷新" title="刷新" hidden><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11a9 9 0 1 1 1.8 6M3 5v6h6"/></svg></button>
  </header>
  <section id="wx-region"><div id="wx-scroll"><page id="wx-page"></page></div></section>
  <nav id="wx-tabs" aria-label="主导航"></nav>
  <div id="wx-toast" hidden role="status"></div>
  <div id="wx-layer" hidden role="dialog" aria-modal="true"></div>
</main>
<noscript>请启用 JavaScript 体验离线预览。</noscript>
<script>${script}</script>
</body>
</html>
`
}

module.exports = { build }
if (require.main === module) {
  const html = build()
  fs.writeFileSync(path.join(project, 'index.html'), html)
  console.log('已生成 index.html，' + Math.round(Buffer.byteLength(html) / 1024) + ' KiB。')
}
