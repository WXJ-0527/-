const db = require('../../lib/store.js')
const { recommend } = require('../../lib/recommend.js')

Page(Object.assign({}, db.life(), {
  data:{
    query:'', summary:'', constraints:[], results:[], asked:false,
    examples:['20 元以内，冰的，想要果香又提神','不要咖啡因，想喝有奶的','不加牛奶，想喝热的，有椰香','10 元以内，不要咖啡因']
  },
  paint(s) {
    this.setData({ store:db.storeFor(s.storeId).name })
    if (this.data.asked) this.search()
  },
  input(e) { this.setData({ query:e.detail.value, asked:false, results:[], summary:'', constraints:[] }) },
  example(e) { this.setData({ query:e.currentTarget.dataset.text }); this.search() },
  clear() { this.input({detail:{value:''}}) },
  search() {
    const text = this.data.query.trim()
    if (!text) return db.toast('先说说你想喝什么')
    const result = recommend(text, db.menu(db.state()))
    const results = result.matches.map((m,i) => Object.assign({}, m, {
      name:db.drinkFor(m.id).name, top:i===0, desc:db.drinkFor(m.id).desc
    }))
    this.setData({ results, constraints:result.constraints, summary:result.summary, asked:true })
  },
  select(e) {
    const item = this.data.results[e.currentTarget.dataset.idx]
    const url = '/pages/product/index?id=' + item.id + '&temp=' + encodeURIComponent(item.temp) + '&sugar=' + encodeURIComponent(item.sugar)
    wx.navigateTo({url})
  }
}))
