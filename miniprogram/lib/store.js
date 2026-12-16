const { initialState, reduce, quote } = require('./commerce.js')
const { PRODUCTS, STORES } = require('./catalog.js')

const LOCAL = 'daybreak.local.v1'
const MODE = 'daybreak.api.v1'
const API = 'http://127.0.0.1:4317/api'
let remote = null
let running = false

const live = () => wx.getStorageSync(MODE) === true
function state() {
  if (live()) return remote ? remote.state : initialState()
  return wx.getStorageSync(LOCAL) || initialState()
}

function request(path, data) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: API + path,
      method: data ? 'POST' : 'GET',
      header: { 'content-type':'application/json' },
      data,
      timeout: 5000,
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300 && res.data && res.data.state) {
          resolve(res.data)
        } else {
          const error = new Error((res.data && res.data.error) || '接口响应异常')
          error.status = res.statusCode
          reject(error)
        }
      },
      fail() { reject(new Error('接口未连接，请检查本地服务或切换到离线模式')) }
    })
  })
}
async function refresh() {
  if (live()) {
    const data = await request('/state')
    if (!remote || data.version >= remote.version) remote = data
  }
  return state()
}
async function useServer(enabled) {
  if (running) throw new Error('上一操作仍在处理中')
  const snapshot = enabled ? await request('/state') : null
  wx.setStorageSync(MODE, enabled)
  remote = snapshot
}
async function dispatch(action) {
  if (running) throw new Error('请稍候，上一操作正在处理')
  running = true
  try {
    if (live()) {
      if (!remote) await refresh()
      const result = await request('/actions', { version: remote.version, action })
      if (result.version >= remote.version) remote = result
      return remote.state
    }
    const next = reduce(state(), action)
    wx.setStorageSync(LOCAL, next)
    return next
  } finally {
    running = false
  }
}
function reset() {
  if (live()) throw new Error('仅支持重置此设备的离线数据')
  wx.removeStorageSync(LOCAL)
}
function money(n) { return (n / 100).toFixed(2).replace(/\.00$/, '') }
function toast(message) { wx.showToast({ title: String(message), icon: 'none', duration: 2300 }) }
function storeFor(id) { return STORES.find(s => s.id === id) }
function drinkFor(id) { return PRODUCTS.find(p => p.id === id) }
function menu(s) {
  return PRODUCTS.map(p => {
    const taken = s.cart.reduce((sum, r) => sum + (r.id === p.id ? r.qty : 0), 0)
    return Object.assign({}, p, { stock: s.stock[p.id] - taken, amount: money(p.price), taken })
  })
}
function requestId() { return 'db-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2,12) }
function confirm(title, content, confirmText) {
  return new Promise(resolve => wx.showModal({
    title, content, confirmText: confirmText || '确认', confirmColor: '#ab431c',
    success: r => resolve(r.confirm), fail: () => resolve(false)
  }))
}
function formatOrder(o) {
  const d = new Date(o.createdAt)
  const pad = n => n < 10 ? '0' + n : String(n)
  const actions = { '待制作':'开始制作', '制作中':'通知取餐', '待取餐':'确认交付' }
  return Object.assign({}, o, {
    store: storeFor(o.storeId).name, totalText: money(o.total),
    time: [d.getMonth()+1, d.getDate()].map(pad).join('/') + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()),
    active: Boolean(actions[o.status]), next: actions[o.status] || '',
    canCancel: o.status === '待制作', cancelled: o.status === '已取消',
    lines: o.lines.map(l => Object.assign({},l,{ amountText: money(l.amount) }))
  })
}
function chooseStore(page) {
  wx.showActionSheet({
    itemList: STORES.map(s => s.name + ' · 约 ' + s.minutes + ' 分钟'),
    success: res => page.commit({ type: 'store', storeId: STORES[res.tapIndex].id })
  })
}
function life() {
  return {
    onShow() { this.reload() },
    onPullDownRefresh() { this.reload().finally(() => wx.stopPullDownRefresh()) },
    async reload() {
      try { this.paint(await refresh()) }
      catch (e) { this.paint(state()); toast(e.message || '读取失败') }
    },
    async commit(action) {
      if (this.data.busy) return false
      this.setData({ busy: true })
      try {
        const next = await dispatch(action)
        this.paint(next)
        return true
      } catch (e) {
        if (e.status === 409) await this.reload()
        toast(e.message || '操作失败，请稍后重试')
        return false
      } finally { this.setData({ busy: false }) }
    },
    chooseStore() { chooseStore(this) },
    group() { wx.navigateTo({ url: '/pages/group/index' }) },
    manager() {
      const storeId = this.branch || state().storeId
      wx.navigateTo({ url: '/pages/manager/index?storeId=' + storeId })
    },
    backMenu() { wx.switchTab({ url: '/pages/menu/index' }) },
    staff() { wx.navigateTo({ url: '/pages/staff/index' }) }
  }
}
module.exports = { state, refresh, live, useServer, dispatch, reset, money, toast, storeFor, drinkFor, menu, quote, requestId, confirm, formatOrder, life }
