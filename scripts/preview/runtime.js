'use strict'

// Serialized by the generator. Every CommonJS factory and template is compiled
// from a local project file. User text goes to Text nodes and input.value only.
module.exports = function boot(bundle) {
  'use strict'
  const { config, pages, files, assets } = bundle
  const byId = id => document.getElementById('wx-' + id)
  const device = document.getElementById('device')
  const pageRoot = byId('page'), scroll = byId('scroll'), region = byId('region')
  const tabs = byId('tabs'), nav = byId('nav'), layer = byId('layer'), toast = byId('toast')
  const stack = [], tabPages = new Map(), cache = new Map(), pageTypes = new Map()
  const badges = new Map(), fallback = new Map()
  const str = value => value == null ? '' : String(value)
  const clone = data => JSON.parse(JSON.stringify(data))
  const current = () => stack[stack.length - 1]
  const known = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)
  const complete = (params, result = {}, failed = false) => {
    if (failed) params?.fail?.(result)
    else params?.success?.(result)
    params?.complete?.(result)
  }

  function resolve(from, request) {
    const path = request.startsWith('/') ? [] : from.split('/').slice(0, -1)
    for (const part of request.split('/')) {
      if (part === '..') path.pop()
      else if (part && part !== '.') path.push(part)
    }
    return path.join('/')
  }

  let app = {}
  function load(path) {
    if (!path.endsWith('.js')) path += '.js'
    if (!known(files, path)) throw Error('Unknown preview module ' + path)
    if (cache.has(path)) return cache.get(path).exports
    const mod = { exports: {} }
    cache.set(path, mod)
    files[path](mod, mod.exports, request => load(resolve(path, request)),
      options => pageTypes.set(path.slice(0, -3), options), wx,
      options => { app = options; app.onLaunch?.() }, () => app, () => stack.slice())
    return mod.exports
  }

  function element(tag, className, text) {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (text != null) node.textContent = text
    return node
  }
  function button(label, handler, cls) {
    const b = element('button', 'wx-ui ' + (cls || ''), label)
    b.type = 'button'
    b.onclick = handler
    return b
  }
  const h = (tag, attrs, children) => ({ tag: tag === 'image' ? 'img' : tag, attrs, children })
  function repeat(list, parent, key, index, build) {
    if (!Array.isArray(list) && typeof list !== 'string') return []
    return Array.from(list, (item, i) => {
      const scope = Object.create(parent)
      scope[key] = item
      scope[index] = i
      return build(scope)
    })
  }

  function imageUrl(path) {
    const local = str(path).replace(/^(?:\.\.\/|\.\/|\/)+/, '')
    return known(assets, local) ? assets[local] : ''
  }

  function props(node, attrs, page) {
    const previous = node.wxAttrs || {}
    node.wxAttrs = attrs
    const dataset = {}
    for (const key of Object.keys(previous)) {
      if (!known(attrs, key)) node.removeAttribute(key)
    }
    for (const [key, value] of Object.entries(attrs)) {
      if (key.startsWith('data-')) {
        dataset[key.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = value
      }
      if (value === previous[key] && key !== 'value') continue
      if (key === 'src' && node.localName === 'img') {
        const url = imageUrl(value)
        if (url) node.src = url
        else node.removeAttribute('src')
        node.alt = ''
        node.draggable = false
      } else if (key === 'mode') {
        node.style.objectFit = value === 'aspectFit' ? 'contain' : value === 'scaleToFill' ? 'fill' : 'cover'
      } else if (key === 'value') {
        if (node.value !== str(value)) node.value = str(value)
      } else if (key === 'focus' && value) {
        queueMicrotask(() => { if (node.isConnected) node.focus() })
      } else if (['disabled', 'hidden', 'readonly'].includes(key)) {
        node.toggleAttribute(key, Boolean(value) && value !== 'false')
      } else if (key === 'maxlength') {
        if (Number(value) >= 0) node.setAttribute('maxlength', value)
        else node.removeAttribute('maxlength')
      } else if (key === 'style') {
        node.style.cssText = str(value).replace(/(-?[\d.]+)rpx/g, 'calc($1 * var(--wx-rpx))')
      } else if (/^(class|id|placeholder|title|role|rows|aria-[\w-]+|data-[\w-]+)$/.test(key)) {
        node.setAttribute(key, str(value))
      } else if (key === 'type' && node.localName === 'input') {
        node.type = value === 'number' ? 'number' : 'text'
      } else if (key === 'confirm-type') {
        node.enterKeyHint = str(value)
      }
    }

    const invoke = (name, event, type) => {
      if (!name || typeof page[name] !== 'function' || page !== current()) return
      const currentTarget = { id: node.id, dataset }
      const target = { id: event.target.id, dataset: event.target.dataset }
      const detail = { value: event.target.value, cursor: event.target.selectionStart }
      return page[name]({ type, detail, target, currentTarget })
    }
    const tap = attrs.bindtap || attrs['bind:tap']
    const stop = attrs.catchtap || attrs['catch:tap']
    const input = attrs.bindinput || attrs['bind:input']
    const confirm = attrs.bindconfirm || attrs['bind:confirm']
    const clickable = !!(tap || stop)
    node.toggleAttribute('data-wx-tap', clickable)
    node.wxClick = clickable ? event => {
      if (!node.disabled) invoke(stop || tap, event, 'tap')
      return !stop
    } : null
    if (clickable && node.localName !== 'button') {
      node.tabIndex = 0
      node.setAttribute('role', 'button')
    } else if (!clickable) {
      node.removeAttribute('tabindex')
      if (!attrs.role) node.removeAttribute('role')
    }
    node.oninput = input ? event => invoke(input, event, 'input') : null
    node.onkeydown = event => {
      if (event.isComposing || event.target !== node) return
      if (event.key === 'Enter' && confirm) {
        event.preventDefault()
        invoke(confirm, event, 'confirm')
      } else if (clickable && node.localName !== 'button' && ['Enter', ' '].includes(event.key)) {
        event.preventDefault()
        node.click()
      }
    }
  }

  // Snapshot the bubbling path. A synchronous setData can turn the old parent
  // into a different button while the current tap is still being dispatched.
  pageRoot.addEventListener('click', event => {
    const handlers = event.composedPath().map(node => node.wxClick).filter(Boolean)
    for (const handler of handlers) if (!handler(event)) break
  })

  // Preserve compatible DOM nodes so re-rendering search results does not
  // discard focus, a Chinese IME composition or the current caret position.
  function patch(root, values, page) {
    let pos = 0
    for (const item of values.flat(Infinity)) {
      if (item == null || item === false) continue
      const previous = root.childNodes[pos++]
      const text = typeof item === 'string'
      let node = previous
      if (!node || (text ? node.nodeType !== 3 : node.localName !== item.tag)) {
        node = text ? document.createTextNode(item) : element(item.tag)
        if (previous) previous.replaceWith(node)
        else root.append(node)
      }
      if (text) {
        if (node.nodeValue !== item) node.nodeValue = item
      } else {
        props(node, item.attrs, page)
        if (!['input', 'textarea', 'img'].includes(item.tag)) patch(node, item.children, page)
      }
    }
    while (root.childNodes.length > pos) root.lastChild.remove()
  }

  function draw(page) {
    if (page !== current() || !page.ready) return
    const tree = pages[page.route].render(page.data, h, repeat, str)
    patch(pageRoot, tree, page)
  }

  function createPage(route, options) {
    load(route)
    const config = pageTypes.get(route)
    return {
      ...config, data: clone(config.data || {}), route, options, ready: false, offset: 0,
      setData(patch, callback) {
        Object.assign(this.data, patch)
        draw(this)
        if (callback) queueMicrotask(() => callback.call(this))
      }
    }
  }
  function syncTabs() {
    tabs.hidden = !config.tabBar.list.some(tab => tab.pagePath === current()?.route)
    tabs.replaceChildren()
    if (tabs.hidden) return
    config.tabBar.list.forEach((tab, index) => {
      const active = tab.pagePath === current()?.route
      const b = button('', () => wx.switchTab({ url: '/' + tab.pagePath }))
      const image = element('img')
      image.src = imageUrl(active ? tab.selectedIconPath : tab.iconPath)
      image.alt = ''
      b.style.color = active ? config.tabBar.selectedColor : config.tabBar.color
      b.setAttribute('aria-current', active ? 'page' : 'false')
      b.append(image, element('span', null, tab.text))
      if (badges.has(index)) b.append(element('span', 'wx-count', badges.get(index)))
      tabs.append(b)
    })
  }

  function measure() {
    device.style.setProperty('--wx-rpx', (device.clientWidth / 750) + 'px')
    device.style.setProperty('--wx-vh', (region.clientHeight / 100) + 'px')
  }
  function present() {
    const page = current()
    toast.hidden = true
    const settings = { ...config.window, ...pages[page.route].settings }
    pageRoot.replaceChildren()
    byId('styles').textContent = pages[page.route].css
    byId('title').textContent = settings.navigationBarTitleText
    byId('back').hidden = stack.length < 2
    byId('refresh').hidden = !settings.enablePullDownRefresh || !page.onPullDownRefresh
    nav.style.backgroundColor = settings.navigationBarBackgroundColor
    nav.style.color = settings.navigationBarTextStyle === 'white' ? 'white' : '#28211d'
    region.style.backgroundColor = settings.backgroundColor
    syncTabs()
    measure()
    if (!page.ready) {
      page.onLoad?.(page.options)
      page.ready = true
    }
    if (current() !== page) return
    page.onShow?.()
    draw(page)
    scroll.scrollTop = page.offset
    if (!page.didRender) {
      page.didRender = true
      page.onReady?.()
    }
  }

  function leave() {
    if (!current()) return
    current().offset = scroll.scrollTop
    current().onHide?.()
  }

  function navigate(params, asTab) {
    const raw = params.url
    const [path, query = ''] = raw.split('?')
    const route = resolve(current()?.route || '', path)
    if (!known(pages, route)) return complete(params, { errMsg: '未找到该页面' }, true)
    if (asTab && route === current()?.route) { scroll.scrollTop = 0; return complete(params) }
    leave()
    const options = Object.fromEntries(new URLSearchParams(query))
    let page
    if (asTab) {
      while (stack.length > 1) stack.pop().onUnload?.()
      stack.length = 0
      page = tabPages.get(route) || createPage(route, options)
      tabPages.set(route, page)
    } else page = createPage(route, options)
    stack.push(page)
    present()
    complete(params)
  }

  function back(params = {}) {
    if (stack.length <= 1) return complete(params, { errMsg: '已经在首页' }, true)
    leave()
    let count = Math.max(1, Number(params.delta) || 1)
    while (count-- && stack.length > 1) stack.pop().onUnload?.()
    present()
    complete(params)
  }

  let timer, dismiss
  function message(params) {
    clearTimeout(timer)
    toast.hidden = false
    toast.textContent = str(params.title)
    timer = setTimeout(() => { toast.hidden = true }, params.duration || 1800)
    complete(params)
  }
  function modal(params, sheet = false) {
    toast.hidden = true
    layer.hidden = false
    const content = element('div', sheet ? 'wx-sheet' : 'wx-modal')
    layer.replaceChildren(content)
    const finish = (value, failed = false) => {
      layer.hidden = true
      layer.replaceChildren()
      dismiss = null
      complete(params, value, failed)
    }
    dismiss = () => sheet
      ? finish({ errMsg: 'showActionSheet:fail cancel' }, true)
      : finish({ confirm: false, cancel: true })
    if (sheet) {
      params.itemList.forEach((label, tapIndex) => {
        content.append(button(label, () => finish({ tapIndex })))
      })
      content.append(button('取消', dismiss))
    } else {
      const actions = element('div', 'wx-actions')
      content.append(element('div', 'wx-head', params.title), element('div', 'wx-body', params.content), actions)
      if (params.showCancel !== false) actions.append(button(params.cancelText || '取消', dismiss))
      const accept = button(params.confirmText || '确定', () => finish({ confirm: true, cancel: false }), 'wx-primary')
      if (params.confirmColor) accept.style.color = params.confirmColor
      actions.append(accept)
    }
    layer.onclick = e => { if (e.target === layer && sheet) dismiss?.() }
    content.querySelector('button')?.focus()
  }

  const storageKey = key => 'daybreak.preview.' + key
  const wx = {
    getStorageSync(key) {
      try {
        const raw = fallback.get(key) ?? localStorage.getItem(storageKey(key))
        return raw ? JSON.parse(raw) : ''
      } catch { return '' }
    },
    setStorageSync(key, value) {
      const raw = JSON.stringify(value)
      try { localStorage.setItem(storageKey(key), raw); fallback.delete(key) }
      catch { fallback.set(key, raw) }
    },
    removeStorageSync(key) {
      fallback.delete(key)
      try { localStorage.removeItem(storageKey(key)) } catch { fallback.set(key, '') }
    },
    navigateTo: params => navigate(params, false),
    switchTab: params => navigate(params, true),
    navigateBack: back,
    showToast: message,
    hideToast() { toast.hidden = true },
    showLoading(params) { message({ ...params, duration: 60000 }) },
    hideLoading() { toast.hidden = true },
    showModal: params => modal(params),
    showActionSheet: params => modal(params, true),
    stopPullDownRefresh() {},
    setTabBarBadge(params) { badges.set(params.index, params.text); syncTabs(); complete(params) },
    removeTabBarBadge(params) { badges.delete(params.index); syncTabs(); complete(params) },
    async setClipboardData(params) {
      try {
        await navigator.clipboard.writeText(params.data)
        message({ title: '已复制' })
        complete(params)
      } catch {
        modal({ title: '请手动复制', content: params.data, showCancel: false })
        complete(params, { errMsg: '当前浏览器不支持自动复制' }, true)
      }
    },
    request(params) {
      const errMsg = '接口联调请使用微信开发者工具，浏览器预览支持离线模式。'
      queueMicrotask(() => {
        complete(params, { errMsg }, true)
        setTimeout(() => message({ title: errMsg, duration: 3000 }), 30)
      })
    }
  }

  byId('back').onclick = () => back()
  byId('refresh').onclick = () => current().onPullDownRefresh?.()
  tabs.style.background = config.tabBar.backgroundColor
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return
    if (dismiss) dismiss()
    else if (stack.length > 1) back()
  })
  new ResizeObserver(measure).observe(region)
  document.querySelectorAll('[data-launch]').forEach(shortcut => {
    shortcut.onclick = () => {
      if (dismiss) dismiss()
      const url = '/pages/' + shortcut.dataset.launch + '/index'
      if (current().route === url.slice(1)) { scroll.scrollTop = 0; return }
      wx.switchTab({url:'/pages/menu/index'})
      wx.navigateTo({url})
    }
  })
  load('app.js')
  navigate({ url: '/' + config.pages[0] }, true)
}
