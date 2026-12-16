const db = require('../../lib/store.js')
Page(Object.assign({}, db.life(), {
  data:{ shop:{}, count:0, lines:[], coupons:[], couponId:'', note:'', busy:false, submitting:false },
  paint(s) {
    const base = db.quote(s)
    const coupons = s.coupons.map(c => Object.assign({},c,{
      ok:base.subtotal >= c.min,
      label:'满 ' + db.money(c.min) + ' 减 ' + db.money(c.discount),
      gap:db.money(Math.max(0,c.min-base.subtotal))
    }))
    const eligible = coupons.filter(c=>c.ok).sort((a,b)=>b.discount-a.discount)
    let chosen = this.data.couponId
    if (!this.explicit || (chosen && !eligible.some(c=>c.id===chosen))) {
      chosen = eligible.length ? eligible[0].id : ''
      this.explicit = false
    }
    const bill = db.quote(s, chosen)
    const lines = bill.lines.map(l => Object.assign({},l,{ amountText:db.money(l.amount) }))
    this.setData({
      shop:db.storeFor(s.storeId), coupons, lines, couponId:chosen, count:bill.count,
      subtotal:db.money(bill.subtotal), total:db.money(bill.total), discount:db.money(bill.discount)
    })
  },
  choose(e) {
    if (this.data.busy || this.data.submitting) return
    const id = e.currentTarget.dataset.id
    const c = this.data.coupons.find(x=>x.id===id)
    if (!c.ok) return db.toast('还差 ¥' + c.gap + ' 可使用')
    this.explicit = true
    this.setData({couponId:this.data.couponId === id ? '' : id})
    this.paint(db.state())
  },
  adjust(e) {
    if (this.data.submitting) return
    const { idx, by } = e.currentTarget.dataset
    const l = this.data.lines[idx]
    this.commit({ type:'qty', key:l.key, qty:l.qty + Number(by) })
  },
  note(e) { this.setData({note:e.detail.value}) },
  async clear() {
    if (await db.confirm('清空购物袋？','已选的饮品和规格将被清除。','清空')) this.commit({type:'clear'})
  },
  async pay() {
    if (this.data.submitting || this.data.busy || !this.data.count) return
    this.setData({submitting:true})
    try {
      const {shop, total, couponId, note, lines} = this.data
      const signature = JSON.stringify([shop.id, lines, total, couponId, note])
      if (this.fingerprint !== signature) {
        this.fingerprint = signature
        this.key = db.requestId()
      }
      const accepted = await db.confirm('确认模拟支付 ¥' + total + '？', shop.name + '自取。本次仅生成演示订单，不会扣款。','确认下单')
      if (!accepted) return
      if (this.fingerprint !== JSON.stringify([this.data.shop.id,this.data.lines,this.data.total,this.data.couponId,this.data.note])) {
        return db.toast('订单有变化，请再次确认')
      }
      if (await this.commit({ type:'checkout', requestId:this.key, now:Date.now(), couponId, note })) {
        wx.switchTab({url:'/pages/orders/index'})
      }
    } finally { this.setData({submitting:false}) }
  }
}))
