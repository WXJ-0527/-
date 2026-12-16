const test = require('node:test')
const assert = require('node:assert/strict')
const { PRODUCTS } = require('../miniprogram/lib/catalog.js')
const { recommend } = require('../miniprogram/lib/recommend.js')

const ids = prompt => recommend(prompt).matches.map(m => m.id)
function rejected(prompt, catalog = PRODUCTS) {
  const result = recommend(prompt, catalog)
  assert.equal(result.clarify, true, prompt)
  assert.deepEqual(result.matches, [], prompt)
  assert.ok(result.summary.length, prompt)
}

test('the score ranks both explicit and descriptive requests with transparent choices', () => {
  assert.equal(ids('20元以内，冰的，想要果香又提神')[0], '2')
  assert.equal(ids('不加牛奶，想喝热的，有椰香')[0], '1')
  assert.equal(ids('我有点犯困，需要清醒一下')[0], '5')
  assert.equal(ids('无糖冰美式，预算15元')[0], '5')
  assert.deepEqual(ids('不要咖啡因，想喝有奶的'), ['8'])
  const response = recommend('口味清爽，预算20元')
  assert.equal(response.clarify, false)
  assert.equal(response.matches.length, 3)
  for (let i = 0; i < response.matches.length; i++) {
    const m = response.matches[i]
    assert.ok(m.reason.includes('¥') && m.score >= 0 && m.score <= 1)
    if (i) assert.ok(response.matches[i-1].score >= m.score)
  }
})

test('temperature, sugar, price and dairy must hold for every result, even the third', () => {
  const response = recommend('不加牛奶，不要太甜，冰的，预算二十元')
  assert.ok(response.matches.length)
  for (const item of response.matches) {
    const p = PRODUCTS.find(product => product.id === item.id)
    assert.equal(p.milk, false)
    assert.equal(item.temp, '冰')
    assert.equal(item.sugar, '少糖')
    assert.ok(p.price <= 2000 && p.stock > 0)
  }
  const noSugar = recommend('无糖热拿铁')
  assert.ok(noSugar.matches.length && noSugar.matches.every(m => m.sugar === '无糖' && m.temp === '热'))
  assert.match(noSugar.summary, /原料/)
})

test('an order without coffee can still contain tea caffeine', () => {
  assert.deepEqual(ids('不要咖啡，来一杯茶饮').sort(), ['3','7'])
  assert.deepEqual(ids('不要咖啡因'), ['8'])
  assert.deepEqual(ids('不要咖啡，果茶就行'), ['7'])
  rejected('不要奶和咖啡因')
  rejected('不含咖啡因的茶')
  rejected('不要咖啡因也不要牛奶')
  rejected('不能喝咖啡因，想喝热的')
  assert.ok(!ids('一杯拿铁，不用焦糖').includes('6'))
  assert.deepEqual(ids('不碰咖啡，想喝燕麦拿铁'), ['3'])
})

test('bounds support integer fen, full-width digits, ranges and negated temperatures', () => {
  assert.deepEqual(ids('预算１２元'), ['5'])
  assert.deepEqual(ids('15到16元，冰饮').sort(), ['2','7'])
  assert.deepEqual(ids('低于15元'), ['5'])
  rejected('最多11.99元的咖啡')
  rejected('10元以内，不要咖啡因')
  assert.ok(recommend('不喝冰的').matches.every(m => m.temp === '热'))
  assert.ok(recommend('不想要热的').matches.every(m => m.temp === '冰'))
})

test('live stock and supported options override the profile; calls are deterministic and pure', () => {
  const menu = PRODUCTS.map(p => ({ ...p, stock: p.id === '8' ? 0 : p.stock, sugars: ['标准糖'] }))
  const snapshot = JSON.stringify(menu)
  rejected('无咖啡因',menu)
  rejected('想喝无糖拿铁',menu)
  rejected('来杯咖啡',[])
  const first = recommend('想要果香',menu)
  assert.deepEqual(first,recommend('想要果香',menu))
  assert.equal(JSON.stringify(menu),snapshot)
})

test('unavailable combinations, allergens and unrelated messages ask for clarification', () => {
  for (const prompt of ['','我对牛奶过敏','乳糖不耐','少冰半糖','一杯热美式','无糖少糖','怎么去机场','说个笑话','我想买一台新手机','咖啡因少一点']) {
    rejected(prompt)
  }
})
