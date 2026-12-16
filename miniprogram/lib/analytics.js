// Shared by the Mini Program and the standalone preview. The sample stream is
// read-only and never inserted into the order, stock, payment or coupon stores.
const { PRODUCTS, STORES, COUPONS } = require('./catalog.js')

const ACTIVE = ['待制作', '制作中', '待取餐', '已完成']
const WEEK = 7
const WEIGHT_SUM = WEEK * (WEEK + 1) / 2
const BUFFER = 2
const LEAD_DAYS = 3

function two(value) {
  return value < 10 ? '0' + value : String(value)
}

function dayKey(date) {
  return date.getFullYear() + '-' + two(date.getMonth() + 1) + '-' + two(date.getDate())
}

// Subtract calendar dates instead of 86,400,000 ms so daylight-saving
// transitions cannot skip a chart bucket or count a local day twice.
function startOfDay(now, age) {
  const date = new Date(now)
  date.setHours(0, 0, 0, 0)
  date.setDate(date.getDate() - age)
  return date
}

function clock(value) {
  const now = value === undefined ? Date.now() : value
  if (!Number.isSafeInteger(now) || !Number.isFinite(new Date(now).getTime())) {
    throw new Error('请提供有效的统计截止时间')
  }
  return now
}

function generator(seed) {
  let value = (seed ^ 0x9e3779b9) >>> 0
  return function (limit) {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0
    return Math.floor(value / 4294967296 * limit)
  }
}

// Different fictional branches have different menu mixes. Repeat an index
// to increase the sampling probability of that recipe.
const MIXES = [
  [0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 2, 2, 2, 2, 3, 3, 4, 4, 4, 5, 5, 6, 7, 7, 8],
  [0, 0, 1, 1, 1, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 6, 6, 7, 7, 7, 8, 8]
]

function sampleLine(product, qty, rand) {
  const temp = product.temps[rand(product.temps.length)]
  const sugar = product.sugars[rand(product.sugars.length)]
  const key = [product.id, temp, sugar].join('|')
  return {
    key, id: product.id, name: product.name, temp, sugar,
    price: product.price, qty, amount: product.price * qty
  }
}

// Generate only the branch and dates requested by the dashboard. A day has a
// fixed schedule. Moving the clock forward exposes new rows, never reshuffles old ones.
function visitSamples(now, branch, span, visit) {
  const storeId = STORES[branch].id
  const mix = MIXES[branch]
  for (let age = 0; age < span; age++) {
    const date = startOfDay(now, age)
    const day = dayKey(date)
    const dayNumber = date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate()
    const rand = generator(Math.imul(dayNumber, 2654435761) + branch * 982451653)
    const weekend = date.getDay() === 0 || date.getDay() === 6
    const volume = (weekend ? 9 : 6) + rand(weekend ? 9 : 12)
    // The Jing'an sample branch has a recurring morning order from a studio.
    // Model the repeat sale in the order history, not as a dashboard adjustment.
    const studioSlot = branch === 0 ? rand(3) : -1
    for (let i = 0; i < volume; i++) {
      const minute = 450 + Math.floor((i + rand(100) / 100) * 720 / volume)
      date.setHours(Math.floor(minute / 60), minute % 60, rand(60), 0)
      const createdAt = date.getTime()
      if (createdAt > now) break

      const studio = i === studioSlot
      const first = studio ? 2 : mix[rand(mix.length)]
      const lines = [sampleLine(PRODUCTS[first], studio || rand(6) === 0 ? 2 : 1, rand)]
      let subtotal = lines[0].amount
      let count = lines[0].qty
      if (rand(100) < 36) {
        const second = (first + 1 + rand(PRODUCTS.length - 1)) % PRODUCTS.length
        const extra = sampleLine(PRODUCTS[second], 1, rand)
        lines.push(extra)
        subtotal += extra.amount
        count++
      }
      const coupon = subtotal >= COUPONS[1].min ? COUPONS[1] : COUPONS[0]
      const applied = subtotal >= coupon.min && rand(100) < 30
      const discount = applied ? coupon.discount : 0
      const canceled = !studio && rand(100) < 6
      const id = 'DEMO-' + storeId + '-' + day + '-' + two(i + 1)
      visit({
        id, requestId: id, storeId, demo: true, simulated: true,
        pickupCode: 'D' + two(i + 1), createdAt, note: studio ? '演示 · 工作室晨间拼单' : '',
        status: canceled ? '已取消' : '已完成',
        paymentStatus: canceled ? '模拟已退款' : '模拟已支付',
        lines, count, subtotal, discount, total: subtotal - discount,
        couponId: applied ? coupon.id : ''
      }, age)
    }
  }
}

function sampleOrders(value) {
  const now = clock(value)
  const samples = []
  STORES.forEach((store, branch) => {
    visitSamples(now, branch, 60, order => samples.push(order))
  })
  return samples.sort((a, b) => b.createdAt - a.createdAt)
}

function stockHints(stock, ranking, demand) {
  return PRODUCTS.map(product => {
    const id = product.id
    const perDay = (demand[id] || 0) / WEIGHT_SUM
    const threshold = Math.ceil(LEAD_DAYS * perDay) + BUFFER
    const left = stock[id]
    const low = left <= threshold
    const target = threshold + Math.max(1, Math.ceil(perDay))
    return {
      id, name: product.name, stock: left, sold: ranking[id] ? ranking[id].cups : 0,
      demand: Math.round(perDay * 100) / 100, threshold, low,
      suggested: low ? target - left : 0
    }
  }).sort((a, b) => b.suggested - a.suggested || Number(a.id) - Number(b.id))
}

function overview(state, options) {
  const config = options || {}
  const now = clock(config.now)
  const days = config.days === undefined ? 7 : config.days
  const storeId = config.storeId === undefined ? state.storeId : config.storeId
  const branch = STORES.findIndex(store => store.id === storeId)
  if ([1, 7, 30].indexOf(days) < 0) throw new Error('仅支持统计 1、7 或 30 天')
  if (branch < 0 || !state.stockByStore[storeId]) throw new Error('未找到统计门店')
  const span = Math.max(WEEK, days * 2)
  const ages = Object.create(null)
  const daily = []
  let oldest
  for (let age = span - 1; age >= 0; age--) {
    const start = startOfDay(now, age)
    if (age === span - 1) oldest = start.getTime()
    const key = dayKey(start)
    ages[key] = age
    if (age < days) {
      daily.push({
        key, label: key.slice(5).replace('-', '/'), total: 0, count: 0,
        cups: 0, canceled: 0, orders: []
      })
    }
  }

  const ranking = Object.create(null)
  const demand = Object.create(null)
  const result = {
    daily, revenue: 0, count: 0, cups: 0, average: 0, discount: 0, canceled: 0,
    previousRevenue: 0, delta: null, demoCount: 0
  }

  function record(order, age) {
    const current = age < days
    const canceled = order.status === '已取消'
    if (!canceled && ACTIVE.indexOf(order.status) < 0) return
    const bucket = current ? daily[days - 1 - age] : null
    if (current) {
      bucket.orders.push(order)
      if (order.demo) result.demoCount++
      if (canceled) {
        bucket.canceled++
        result.canceled++
      }
    }
    if (canceled) return
    if (current) {
      result.count++
      result.revenue += order.total
      result.discount += order.discount || 0
      bucket.total += order.total
      bucket.count++
    } else if (age < days * 2) {
      result.previousRevenue += order.total
    }
    if (!current && age >= WEEK) return
    for (const line of order.lines) {
      const id = line.id
      if (age < WEEK) demand[id] = (demand[id] || 0) + line.qty * (WEEK - age)
      if (!current) continue
      if (!ranking[id]) ranking[id] = { id, name: line.name, cups: 0, total: 0 }
      ranking[id].cups += line.qty
      ranking[id].total += line.amount
      result.cups += line.qty
      bucket.cups += line.qty
    }
  }

  for (const order of state.orders) {
    if (order.storeId !== storeId || order.demo || order.createdAt < oldest || order.createdAt > now) continue
    const age = ages[dayKey(new Date(order.createdAt))]
    if (age !== undefined) record(order, age)
  }
  if (config.includeDemo !== false) visitSamples(now, branch, span, record)

  daily.forEach(day => day.orders.sort((a, b) => b.createdAt - a.createdAt))
  if (result.count) result.average = Math.round(result.revenue / result.count)
  if (result.previousRevenue > 0) {
    result.delta = Math.round((result.revenue - result.previousRevenue) * 1000 / result.previousRevenue) / 10
  }
  result.top = Object.keys(ranking).map(id => ranking[id]).sort((a, b) =>
    b.cups - a.cups || b.total - a.total || Number(a.id) - Number(b.id)
  )
  result.inventory = stockHints(state.stockByStore[storeId], ranking, demand)
  return result
}

module.exports = { overview, sampleOrders }
