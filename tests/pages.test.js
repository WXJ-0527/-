'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { build } = require('../scripts/preview')
const base = path.resolve(__dirname, '../miniprogram')
const app = require('../miniprogram/app.json')
const db = require('../miniprogram/lib/store')

function localClient() {
  const storage = new Map()
  const destinations = []
  global.wx = {
    getStorageSync: k => structuredClone(storage.get(k)),
    setStorageSync: (k,v) => storage.set(k,structuredClone(v)),
    removeStorageSync: k => storage.delete(k),
    showToast() {},
    switchTab: options => destinations.push(options.url),
    navigateTo: options => destinations.push(options.url),
    showModal: options => options.success({confirm:true})
  }
  return destinations
}
function page(name, options={}) {
  const file = path.join(base,'pages',name,'index.js')
  let model
  global.Page = definition => { model = definition }
  delete require.cache[file]
  require(file)
  model.setData = patch => Object.assign(model.data,patch)
  if (model.onLoad) model.onLoad(options)
  model.paint(db.state())
  return model
}
const tap = dataset => ({currentTarget:{dataset}})

test('registered pages, events, tab images and preview build stay in sync', () => {
  for (const route of app.pages) {
    const file = path.join(base,route)
    const template = fs.readFileSync(file + '.wxml','utf8')
    JSON.parse(fs.readFileSync(file+'.json','utf8'))
    let handlers
    global.Page = object => { handlers = object }
    delete require.cache[require.resolve(file+'.js')]
    require(file+'.js')
    for (const [,method] of template.matchAll(/(?:bindtap|bindinput|catchtap)="(\w+)"/g)) {
      assert.equal(typeof handlers[method], 'function', route + ' needs ' + method)
    }
  }
  for (const tab of app.tabBar.list) {
    assert.ok(app.pages.includes(tab.pagePath))
    for (const name of [tab.iconPath, tab.selectedIconPath]) assert.ok(fs.statSync(path.join(base,name)).size > 0)
  }
  const preview = build()
  assert.ok(preview.includes('初醒咖啡'))
  assert.ok(!preview.includes('src="http'))
})

test('encoded AI selections, coupon calculation and double taps create just one order', async () => {
  const nav = localClient()
  const p = page('product',{id:'1',temp:encodeURIComponent('热'),sugar:encodeURIComponent('少糖')})
  assert.equal(p.data.temp,'热')
  assert.equal(p.data.sugar,'少糖')
  await p.add()
  assert.equal(nav.at(-1),'/pages/menu/index')
  const c = page('checkout')
  assert.equal(c.data.total,'13')
  await c.adjust(tap({idx:0,by:1}))
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(c.data.total,'28')
  await Promise.all([c.pay(),c.pay()])
  assert.equal(db.state().orders.length,1)
  assert.equal(db.state().stock['1'],10)
  assert.equal(nav.at(-1),'/pages/orders/index')
})

test('staff can finish a prior store order without changing the customer shopping location', async () => {
  localClient()
  await db.dispatch({type:'add',id:'1'})
  await db.dispatch({type:'checkout',requestId:'visit-s1',now:1})
  await db.dispatch({type:'store',storeId:'s2'})
  const staff = page('staff',{storeId:'s1'})
  assert.equal(staff.data.shop.id,'s1')
  assert.equal(staff.data.open.length,1)
  const action = tap({id:staff.data.open[0].id})
  await staff.advance(action)
  await staff.advance(action)
  await staff.advance(action)
  assert.equal(db.state().orders[0].status,'已完成')
  assert.equal(staff.data.done,1)
  assert.equal(db.state().storeId,'s2')
})

test('failed API connection preserves the local account and cart', async () => {
  localClient()
  await db.dispatch({type:'add',id:'2'})
  global.wx.request = params => params.fail()
  await assert.rejects(db.useServer(true), /未连接/)
  assert.equal(db.live(),false)
  assert.equal(db.state().cart[0].id,'2')
})

test('group preview edits are reversible, budget checked and applied in a single commit', async () => {
  const nav = localClient()
  const group = page('group')
  group.sample(tap({text:group.data.samples[0].text}))
  assert.equal(group.data.count,3)
  assert.equal(group.data.priced,'42')
  assert.equal(group.data.combined,'34')
  assert.equal(db.state().cart.length,0)
  group.alter(tap({idx:0,by:1}))
  assert.equal(group.data.blocked,true)
  await group.addAll()
  assert.equal(db.state().cart.length,0)
  group.alter(tap({idx:0,by:-1}))
  await Promise.all([group.addAll(),group.addAll()])
  assert.equal(nav.length,1)
  assert.equal(nav[0],'/pages/checkout/index')
  assert.equal(db.state().batchReceipts.length,1)
  assert.equal(db.quote(db.state()).count,3)
  assert.equal(page('checkout').data.total,'34')
})

test('the manager drill-down reconciles actual payments and cancellations without demo rows', async () => {
  localClient()
  await db.dispatch({type:'add',id:'1'})
  await db.dispatch({type:'checkout',requestId:'single-test',couponId:'welcome',now:Date.now()})
  const m = page('manager')
  m.toggleDemo()
  assert.equal(m.data.revenue,'13')
  assert.equal(m.data.ownCount,1)
  m.detail()
  assert.equal(m.data.list.length,1)
  assert.equal(m.data.list[0].price,'¥13')
  await db.dispatch({type:'cancel',orderId:'DB1001'})
  m.paint(db.state())
  assert.equal(m.data.revenue,'0')
  assert.equal(m.data.list[0].price,'已撤销')
  m.period(tap({days:30}))
  assert.equal(m.data.bars.length,30)
  m.period(tap({days:1}))
  assert.equal(m.data.bars.length,1)
})

test('restocking from the manager view preserves pickup branch and rejects double taps',async()=>{
  localClient()
  const m = page('manager',{storeId:'s2'})
  m.edit(tap({id:'3'}))
  m.input({detail:{value:'3'}})
  const old = db.state().stockByStore.s2['3']
  await Promise.all([m.receive(),m.receive()])
  assert.equal(db.state().stockByStore.s2['3'],old+3)
  assert.equal(db.state().stock['3'],old)
  assert.equal(db.state().storeId,'s1')
  assert.equal(m.data.logs.length,1)
})

test('infeasible and oversized group orders never create a partial shopping bag',async()=>{
  localClient()
  const g = page('group')
  for (const query of [g.data.samples[2].text,'二十一杯冰美式','十五杯冰美式，再来六杯生椰拿铁']) {
    g.sample(tap({text:query}))
    assert.ok(g.data.warning)
    assert.equal(g.data.ready,false)
    await g.addAll()
    assert.equal(db.state().cart.length,0)
  }
})
