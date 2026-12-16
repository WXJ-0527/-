const db = require('../../lib/store.js')
const { planOrder } = require('../../lib/basket-ai.js')
const { reduce } = require('../../lib/commerce.js')

function cleanLines(items) {
  return items.map(({ id, temp, sugar, qty }) => ({ id, temp, sugar, qty }))
}

Page(Object.assign({}, db.life(), {
  data:{
    busy:false, query:'', shop:'', ready:false, warning:'', note:'', lines:[], blocked:false,
    samples:[
      { title:'同事拼单', text:'一杯热的生椰拿铁少糖，再来两杯无糖冰美式，总共不超过45元' },
      { title:'按预算搭配', text:'一杯清爽的冰咖啡，再来一杯草莓鲜牛乳，总预算32元' },
      { title:'预算不足', text:'一杯清爽的冰咖啡，再来一杯草莓鲜牛乳，总预算30元' }
    ]
  },
  paint(s) {
    const shop = db.storeFor(s.storeId).name
    this.setData({shop})
    if (this.adding) return
    if (this.data.ready) {
      if (this.branch !== s.storeId) return this.invalidate('门店已变化，请重新生成清单。')
      this.reprice(s, this.data.lines)
    }
  },
  invalidate(warning) {
    this.intent = null
    this.setData({ready:false, warning, lines:[], note:'', blocked:false})
  },
  input(e) {
    this.invalidate('')
    this.setData({query:e.detail.value})
  },
  sample(e) {
    this.setData({query:e.currentTarget.dataset.text})
    this.plan()
  },
  clear() { this.input({detail:{value:''}}) },
  plan() {
    if (this.data.busy) return
    const s = db.state()
    const result = planOrder(this.data.query.trim(), db.menu(s))
    if (!result.ok) return this.invalidate(result.message)
    this.budget = result.budget
    this.branch = s.storeId
    this.intent = null
    this.setData({
      ready:true, warning:'', budgetText:result.budget === null ? '' : db.money(result.budget),
      note:result.message
    })
    this.reprice(s, result.lines)
  },
  reprice(s, raw) {
    const lines = raw.map((line,i) => {
      const p = db.drinkFor(line.id)
      return Object.assign({},line,{
        key: String(i), name:p.name, linePrice:db.money(p.price * line.qty)
      })
    })
    const count = lines.reduce((sum,l)=>sum+l.qty,0)
    const subtotal = lines.reduce((sum,l)=>sum+db.drinkFor(l.id).price*l.qty,0)
    let warning = ''
    let discount = 0, total = 0
    const base = db.quote(s)
    if (this.budget !== null && subtotal > this.budget) {
      warning = '本次新增饮品超出预算 ¥' + db.money(subtotal - this.budget) + '，请减少杯数或重新描述。'
    }
    try {
      // A new immutable preview cannot consume stock, coupons or an actual receipt.
      const draft = reduce(s, {type:'batchAdd', lines:cleanLines(lines), requestId:db.requestId(), now:Date.now()})
      const bag = db.quote(draft)
      const best = draft.coupons.filter(c=>c.min<=bag.subtotal).sort((a,b)=>b.discount-a.discount)[0]
      const bill = db.quote(draft, best ? best.id : '')
      discount = bill.discount
      total = bill.total
    } catch (e) { warning = e.message }
    this.setData({
      lines, count, warning, blocked:Boolean(warning),
      priced:db.money(subtotal), existing:base.count,
      saving:db.money(discount), combined:db.money(total)
    })
  },
  alter(e) {
    if (this.data.busy) return
    const {idx, by} = e.currentTarget.dataset
    const rows = this.data.lines.map(l=>Object.assign({},l))
    const row = rows[idx]
    if (!row) return
    if (row.qty + Number(by) > 20) return db.toast('单次最多添加 20 杯')
    row.qty += Number(by)
    if (!row.qty) rows.splice(Number(idx),1)
    this.intent = null
    if (!rows.length) return this.invalidate('已移除全部饮品，可以修改描述重新生成。')
    this.reprice(db.state(),rows)
  },
  edit(e) {
    if (this.data.busy) return
    const idx = Number(e.currentTarget.dataset.idx)
    const line = this.data.lines[idx]
    const product = db.drinkFor(line.id)
    const variants = []
    product.temps.forEach(temp => product.sugars.forEach(sugar => variants.push({temp,sugar})))
    wx.showActionSheet({
      itemList:variants.map(v=>v.temp+'饮 · '+v.sugar),
      success:res=>{
        const next = variants[res.tapIndex]
        if (!next) return
        const rows = this.data.lines.map((l,i)=>i===idx ? Object.assign({},l,next) : l)
        this.intent = null
        this.reprice(db.state(),rows)
      }
    })
  },
  async addAll() {
    if (!this.data.ready || this.data.busy || this.data.blocked || this.adding) return
    if (this.branch !== db.state().storeId) return this.invalidate('门店已变化，请重新生成清单。')
    const lines = cleanLines(this.data.lines)
    if (!this.intent) this.intent = db.requestId()
    this.adding = true
    let ok = false
    try {
      ok = await this.commit({type:'batchAdd',lines,requestId:this.intent,now:Date.now()})
    } finally { this.adding = false }
    if (ok) {
      this.clear()
      wx.navigateTo({url:'/pages/checkout/index'})
    } else this.paint(db.state())
  }
}))
