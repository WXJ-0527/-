const test = require('node:test')
const assert = require('node:assert/strict')
const { planOrder } = require('../miniprogram/lib/basket-ai.js')
const { recommend } = require('../miniprogram/lib/recommend.js')
const { PRODUCTS } = require('../miniprogram/lib/catalog.js')

function menu(stock) {
  return PRODUCTS.map(p => Object.assign({}, p, { stock: stock[p.id] === undefined ? p.stock : stock[p.id] }))
}
function accept(request, products = PRODUCTS) {
  const r = planOrder(request, products)
  assert.ok(r.ok, request + ' → ' + r.message)
  assert.ok(r.lines.length)
  assert.ok(typeof r.message === 'string' && typeof r.needsReview === 'boolean')
  let amount = 0, count = 0
  const used = {}
  for (const line of r.lines) {
    const p = products.find(item => item.id === line.id)
    assert.ok(p && p.temps.includes(line.temp) && p.sugars.includes(line.sugar))
    assert.ok(line.reason.length && Number.isSafeInteger(line.qty) && line.qty > 0)
    used[p.id] = (used[p.id] || 0) + line.qty
    assert.ok(used[p.id] <= p.stock)
    amount += p.price * line.qty
    count += line.qty
  }
  assert.equal(r.count, count)
  assert.equal(r.subtotal, amount)
  if (r.budget !== null) assert.ok(r.subtotal <= r.budget)
  return r
}
function reject(request, products = PRODUCTS) {
  const r = planOrder(request, products)
  assert.equal(r.ok, false, String(request) + ' → ' + JSON.stringify(r))
  assert.deepEqual(r.lines, [])
  assert.equal(r.subtotal, 0)
  assert.equal(r.count, 0)
  assert.equal(r.needsReview, true)
  assert.ok(r.message)
  return r
}
function specs(r) {
  return r.lines.map(line => [line.id, line.temp, line.sugar, line.qty])
}

test('a spoken order preserves SKU, variant, quantity and exact pre-coupon total', () => {
  const r = accept('一杯热的生椰拿铁少糖，再来两杯无糖冰美式，总共不超过45元')
  assert.deepEqual(specs(r), [['1','热','少糖',1],['5','冰','无糖',2]])
  assert.equal(r.needsReview, false)
  assert.equal(r.subtotal, 4200)
  assert.equal(r.count, 3)
  assert.equal(r.budget, 4500)
})

test('Arabic, full-width, Chinese tens and suffix counts preserve modifiers', () => {
  const a = accept('预算四十五元，１杯少糖热生椰拿铁 + ２杯无糖冰美式')
  assert.equal(a.budget, 4500)
  assert.deepEqual(specs(a), [['1','热','少糖',1],['5','冰','无糖',2]])
  const b = accept('热生椰拿铁一杯少糖，冰美式两杯无糖')
  assert.deepEqual(specs(b), specs(a))
  assert.deepEqual(specs(accept('两杯冰美式，生椰拿铁一杯')), [['5','冰','无糖',2],['1','冰','标准糖',1]])
  assert.equal(accept('十一杯冰美式，总价一百三十二元').subtotal,13200)
  assert.equal(accept('十二杯生椰拿铁').count, 12)
  assert.equal(accept('来杯冰美式').count, 1)
  assert.deepEqual(specs(accept('经典拿铁和橙香冰美式各一杯，统一少糖')), [['4','冰','少糖',1],['2','冰','少糖',1]])
})

test('global budget search can choose a less expensive non-greedy alternative', () => {
  assert.equal(recommend('清爽的冰咖啡').matches[0].id, '2')
  const unlimited = accept('一杯清爽的冰咖啡，再来一杯草莓鲜牛乳')
  assert.equal(unlimited.subtotal,3500)
  const capped = accept('一杯清爽的冰咖啡，再来一杯草莓鲜牛乳，总预算32元')
  assert.equal(capped.budget,3200)
  assert.equal(capped.subtotal,3100)
  assert.deepEqual(capped.lines.map(line => line.id), ['5','8'])
  assert.ok(capped.needsReview)
  assert.match(capped.message,/调整/)
  const fail = reject('一杯清爽的冰咖啡，再来一杯草莓鲜牛乳，总预算30元')
  assert.equal(fail.budget,3000)
  assert.match(fail.message,/预算/)
})

test('optimizer searches beyond the displayed top three and reserves scarce stock for later groups', () => {
  assert.ok(!recommend('冰的果香咖啡').matches.some(x => x.id === '5'))
  const capped = accept('一杯冰的果香咖啡，再来一杯草莓鲜牛乳，总预算31元')
  assert.deepEqual(capped.lines.map(l => l.id), ['5','8'])
  const stock = menu({2:1})
  const reserved = accept('一杯清爽的冰咖啡，另加一杯橙香冰美式', stock)
  assert.deepEqual(reserved.lines.map(l => l.id), ['5','2'])
  assert.equal(reserved.subtotal,2800)
})

test('same-SKU stock is shared across variants, identical lines merge and sold-out names never fall back', () => {
  const low = menu({1:2})
  reject('两杯热生椰拿铁和一杯冰生椰拿铁',low)
  const r = accept('一杯热生椰拿铁，再加一杯冰生椰拿铁',low)
  assert.equal(r.lines.length,2)
  assert.equal(r.count,2)
  assert.deepEqual(specs(accept('一杯冰美式，另加两杯无糖冰美式')), [['5','冰','无糖',3]])
  reject('一杯冰美式',menu({5:0}))
  reject('一杯橙香冰美式',menu({2:0}))
  reject('两杯经典拿铁',PRODUCTS.filter(p => p.id !== '4'))
  reject('一杯经典拿铁',[])
})

test('per-cup and total prices are distinct, inclusive money uses integer fen', () => {
  const r = accept('每杯不超过15元，两杯清爽的咖啡，总共24元')
  assert.deepEqual(specs(r), [['5','冰','无糖',2]])
  assert.equal(r.budget,2400)
  assert.equal(accept('一杯冰美式，两杯生椰拿铁，48.00元以内').subtotal,4800)
  reject('一杯冰美式，两杯生椰拿铁，47.99元以内')
  reject('两杯冰美式，总价低于24元')
  reject('两杯冰美式，券后不超过20元')
  reject('一杯冰美式，预算30元，总共40元')
  reject('一杯冰美式，预算12.001元')
  const separate = accept('一杯15元以内的清爽咖啡，一杯20元以内的无咖啡因饮品')
  assert.deepEqual(separate.lines.map(l => l.id), ['5','8'])
  assert.equal(separate.budget,null)
})

test('temperature, sweetener, caffeine, plant base and milk constraints stay with their groups', () => {
  const r = accept('一杯无咖啡因的少糖饮料，一杯不要牛奶的热拿铁无糖')
  assert.equal(r.lines[0].id,'8')
  assert.equal(r.lines[0].sugar,'少糖')
  assert.ok(!PRODUCTS.find(p => p.id === r.lines[1].id).milk)
  assert.equal(r.lines[1].temp,'热')
  assert.equal(r.lines[1].sugar,'无糖')
  const shared = accept('一杯热拿铁和两杯冰美式，全部少糖')
  assert.ok(shared.lines.every(line => line.sugar === '少糖'))
  reject('一杯热咖啡，另一杯热的草莓鲜牛乳')
  reject('一杯抹茶燕麦拿铁不要咖啡因')
  reject('一杯少糖冰美式和一杯经典拿铁，都无糖')
  reject('两杯无咖啡因的，不要牛奶')
  reject('一杯少糖生椰拿铁',[Object.assign({}, PRODUCTS[0],{ sugars:['标准糖'] })])
})

test('never returns a partial draft for ambiguous, irrelevant or impossible inputs', () => {
  for (const text of [null,'','帮我订机票','美式和拿铁','一杯热的，一杯冰的','一杯拿铁或者美式',
    '一杯生椰拿铁和冰美式','一杯拿铁，再来一杯水','一杯冰美式，一杯卡布奇诺',
    '三杯冰美式，其中一杯少糖','一杯拿铁，另加一个面包','零杯美式','-2杯美式',
    '一杯冰美式，另一杯厚乳拿铁','两杯冷萃咖啡','一杯咖啡加一杯香草拿铁',
    '两三杯拿铁','0.5杯冰美式','半杯冰美式','一百杯拿铁','一杯少冰拿铁','一杯半糖咖啡',
    '一杯咖啡，第2杯不要奶','取消一杯冰美式','一杯热冰美式','一杯燕麦拿铁，燕麦过敏',
    '一杯咖啡，乳糖不耐受',Array(9).fill('一杯拿铁').join('，'),'一杯冰美式'.repeat(60)]) {
    reject(text)
  }
  assert.match(reject('一杯咖啡，我对乳制品过敏').message,/门店/)
})

test('a pure, deterministic planner does not change caller-owned menu or availability', () => {
  const data = menu({2:1,5:1})
  const snapshot = JSON.stringify(data)
  const input = '一杯清爽的冰咖啡，另加一杯橙香冰美式，总共30元'
  const first = accept(input,data)
  assert.deepEqual(first,accept(input,data))
  assert.equal(JSON.stringify(data),snapshot)
})

test('branch-and-bound agrees with a brute-force oracle on 27 three-group stock and price scenarios', () => {
  const terms = ['清爽的冰咖啡无糖','果香冰咖啡少糖','提神的冰咖啡标准糖']
  for (const left of [0, 1, 3]) {
    const data = menu({2:left, 5:2})
    const pools = terms.map(text => data.flatMap(p => {
      const hit = recommend(text,[p]).matches[0]
      return hit ? [{id:p.id, score:Math.round(hit.score * 1000), price:p.price, stock:p.stock}] : []
    }))
    for (const yuan of [35,36,40,42,44,46,48,50,60]) {
      const possible = []
      for (const x of pools[0]) for (const y of pools[1]) for (const z of pools[2]) {
        const picks = [x,y,z]
        const amount = x.price + y.price + z.price
        if (amount > yuan * 100 || picks.some(p => picks.filter(other => other.id === p.id).length > p.stock)) continue
        possible.push({ amount, score:x.score + y.score + z.score })
      }
      possible.sort((a,b) => b.score - a.score || a.amount - b.amount)
      const prompt = terms.map(s => '一杯' + s).join('，') + '，预算' + yuan + '元'
      if (!possible.length) { reject(prompt,data); continue }
      const got = accept(prompt,data)
      assert.equal(got.lines.length,3)
      assert.equal(got.subtotal,possible[0].amount)
      const score = got.lines.reduce((n,row,i) => n + pools[i].find(p => p.id === row.id).score,0)
      assert.equal(score,possible[0].score)
    }
  }
})
