const { PRODUCTS, STORES, COUPONS } = require('./catalog.js')

const ORDER_STEPS = ['待制作', '制作中', '待取餐', '已完成']

function fail(code, message) {
  const error = new Error(message)
  error.code = code
  throw error
}

function productFor(id) {
  const product = PRODUCTS.find(item => item.id === id)
  if (!product) fail('PRODUCT', '未找到这款饮品')
  return product
}

function initialState() {
  const stockByStore = {}
  STORES.forEach(store => {
    const stock = {}
    PRODUCTS.forEach(product => { stock[product.id] = product.stock })
    stockByStore[store.id] = stock
  })
  const storeId = STORES[0].id
  return {
    storeId, stockByStore, stock: stockByStore[storeId],
    coupons: COUPONS.map(item => Object.assign({}, item)),
    cart: [], orders: []
  }
}

function variant(product, temp, sugar) {
  if (product.temps.indexOf(temp) < 0) fail('TEMP', '这款饮品不支持所选温度')
  if (product.sugars.indexOf(sugar) < 0) fail('SUGAR', '这款饮品不支持所选糖度')
  return [product.id, temp, sugar].join('|')
}

function checkQty(qty, allowZero) {
  if (!Number.isSafeInteger(qty) || qty < (allowZero ? 0 : 1) || qty > 99) {
    fail('QTY', '请选择有效的整数杯数')
  }
}

// Rebuild prices from the menu and check total demand across *all* variants of a drink.
// A cart is not a stock reservation. Checkout repeats this validation before committing.
function quote(state, couponId) {
  const demand = {}
  let subtotal = 0
  let count = 0
  const lines = state.cart.map(row => {
    const product = productFor(row.id)
    const key = variant(product, row.temp, row.sugar)
    checkQty(row.qty, false)
    if (key !== row.key) fail('CART_LINE', '购物袋规格已变化，请重新选择')
    demand[row.id] = (demand[row.id] || 0) + row.qty
    const left = state.stock[row.id]
    if (!Number.isSafeInteger(left) || demand[row.id] > left) {
      fail('STOCK', product.name + '在本店库存不足，请减少杯数')
    }
    count += row.qty
    const amount = product.price * row.qty
    subtotal += amount
    return {
      key, id: row.id, name: product.name, temp: row.temp, sugar: row.sugar,
      qty: row.qty, price: product.price, amount
    }
  })
  let discount = 0
  if (couponId !== undefined && couponId !== null && couponId !== '') {
    const coupon = COUPONS.find(c => c.id === couponId)
    if (!coupon || !state.coupons.some(c => c.id === couponId)) {
      fail('COUPON', '这张优惠券已使用或不可用')
    }
    if (subtotal < coupon.min) fail('COUPON_MIN', '订单金额未达到用券门槛')
    discount = Math.min(subtotal, coupon.discount)
  }
  return { lines, count, subtotal, discount, total: subtotal - discount, couponId: couponId || '' }
}

function updateCart(state, cart) {
  const next = Object.assign({}, state, { cart })
  quote(next)
  return next
}

function addDrink(state, action) {
  const product = productFor(action.id)
  const temp = action.temp === undefined ? product.temps[0] : action.temp
  const sugar = action.sugar === undefined ? product.sugars[0] : action.sugar
  const qty = action.qty === undefined ? 1 : action.qty
  checkQty(qty, false)
  const key = variant(product, temp, sugar)
  const idx = state.cart.findIndex(line => line.key === key)
  const cart = state.cart.slice()
  if (idx < 0) cart.push({ key, id: product.id, temp, sugar, qty })
  else cart[idx] = Object.assign({}, cart[idx], { qty: cart[idx].qty + qty })
  return updateCart(state, cart)
}

function setQuantity(state, action) {
  checkQty(action.qty, true)
  const idx = state.cart.findIndex(line => line.key === action.key)
  if (idx < 0) fail('CART_LINE', '购物袋中没有该规格')
  const cart = state.cart.slice()
  if (action.qty === 0) cart.splice(idx, 1)
  else cart[idx] = Object.assign({}, cart[idx], { qty: action.qty })
  return updateCart(state, cart)
}

function selectStore(state, storeId) {
  if (!STORES.some(store => store.id === storeId)) fail('STORE', '未找到这家门店')
  const next = Object.assign({}, state, { storeId, stock: state.stockByStore[storeId] })
  // Keep the bag only when the entire selection can be fulfilled at this branch.
  quote(next)
  return next
}

// The active inventory is also exposed as a flat map for menu and recommendation views.
// Update both representations even after a JSON round trip has broken shared references.
function changeStock(state, order, direction) {
  const source = order.storeId === state.storeId ? state.stock : state.stockByStore[order.storeId]
  const branch = Object.assign({}, source)
  order.lines.forEach(line => {
    branch[line.id] += direction * line.qty
    if (!Number.isSafeInteger(branch[line.id]) || branch[line.id] < 0) {
      fail('STOCK', '库存已变化，请重新确认购物袋')
    }
  })
  const stockByStore = Object.assign({}, state.stockByStore)
  stockByStore[order.storeId] = branch
  return { stockByStore, stock: stockByStore[state.storeId] }
}

function checkout(state, action) {
  if (typeof action.requestId !== 'string' || !action.requestId.trim() || action.requestId.length > 128) {
    fail('REQUEST_ID', '缺少有效的下单请求编号')
  }
  const requestId = action.requestId.trim()
  // Retry may arrive after the bag was cleared, changed or even after cancellation.
  if (state.orders.some(order => order.requestId === requestId)) return state
  if (!state.cart.length) fail('EMPTY', '请先选择饮品')
  if (!Number.isSafeInteger(action.now) || action.now < 0 || action.now > 8640000000000000) {
    fail('TIME', '订单时间无效')
  }
  const note = action.note === undefined ? '' : action.note
  if (typeof note !== 'string' || note.trim().length > 100) fail('NOTE', '备注最多 100 个字符')
  const bill = quote(state, action.couponId)
  const serial = state.orders.length + 1
  const order = Object.assign({}, bill, {
    id: 'DB' + (1000 + serial), requestId, storeId: state.storeId,
    pickupCode: 'A' + (serial < 10 ? '00' : serial < 100 ? '0' : '') + serial,
    status: ORDER_STEPS[0], note: note.trim(), createdAt: action.now,
    simulated: true, paymentStatus: '模拟已支付'
  })
  return Object.assign({}, state, changeStock(state, order, -1), {
    orders: [order].concat(state.orders), cart: [],
    coupons: state.coupons.filter(coupon => coupon.id !== bill.couponId)
  })
}

function changeOrder(state, action) {
  const idx = state.orders.findIndex(order => order.id === action.orderId)
  if (idx < 0) fail('ORDER', '未找到该订单')
  const current = state.orders[idx]
  const step = ORDER_STEPS.indexOf(current.status)
  const orders = state.orders.slice()
  if (action.type === 'advance') {
    if (step < 0 || step >= ORDER_STEPS.length - 1) fail('STATUS', '该订单已结束')
    orders[idx] = Object.assign({}, current, { status: ORDER_STEPS[step + 1] })
    return Object.assign({}, state, { orders })
  }
  if (step !== 0) fail('STATUS', '仅待制作的订单可以取消')
  orders[idx] = Object.assign({}, current, { status: '已取消', paymentStatus: '模拟已退款' })
  const coupons = COUPONS.filter(coupon =>
    coupon.id === current.couponId || state.coupons.some(item => item.id === coupon.id)
  ).map(item => Object.assign({}, item))
  return Object.assign({}, state, changeStock(state, current, 1), { orders, coupons })
}

function reduce(state, action) {
  switch (action && action.type) {
    case 'add': return addDrink(state, action)
    case 'qty': return setQuantity(state, action)
    case 'clear': return Object.assign({}, state, { cart: [] })
    case 'store': return selectStore(state, action.storeId)
    case 'checkout': return checkout(state, action)
    case 'advance':
    case 'cancel': return changeOrder(state, action)
    default: return fail('ACTION', '无法识别的订单操作')
  }
}

module.exports = { initialState, reduce, quote }
