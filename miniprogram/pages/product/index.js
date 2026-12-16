const db = require('../../lib/store.js')

Page(Object.assign({}, db.life(), {
  data: { product:null, temp:'', sugar:'', qty:1, price:'', busy:false, unavailable:false },
  onLoad(opts) {
    this.selection = { id: opts.id, temp: '', sugar: '' }
    for (const key of ['temp','sugar']) {
      try { this.selection[key] = decodeURIComponent(opts[key] || '') } catch (_) { /* use recipe defaults */ }
    }
  },
  paint(s) {
    const choices = db.menu(s)
    const p = choices.find(x => x.id === this.selection.id) || choices[0]
    const init = this.data.product ? this.data : this.selection
    const temp = p.temps.includes(init.temp) ? init.temp : p.temps[0]
    const sugar = p.sugars.includes(init.sugar) ? init.sugar : p.sugars[0]
    this.setData({
      product:p, temp, sugar, price:db.money(p.price*this.data.qty),
      unavailable: this.data.qty > p.stock,
      info:(p.milk ? '含牛乳' : '配方不含牛乳') + ' · ' + (p.caffeine ? '含咖啡因' : '不含咖啡因')
    })
  },
  temperature(e) { this.setData({ temp: e.currentTarget.dataset.option }) },
  sweetness(e) { this.setData({ sugar: e.currentTarget.dataset.option }) },
  adjust(e) {
    const qty = this.data.qty + Number(e.currentTarget.dataset.by)
    if (qty < 1) return
    if (qty > this.data.product.stock && qty > this.data.qty) return db.toast('已达本店可选上限')
    this.setData({ qty, price:db.money(this.data.product.price * qty), unavailable:qty > this.data.product.stock })
  },
  async add() {
    const { product, temp, sugar, qty } = this.data
    if (await this.commit({ type:'add', id:product.id, temp, sugar, qty })) {
      this.backMenu()
      db.toast('已加入购物袋')
    }
  }
}))
