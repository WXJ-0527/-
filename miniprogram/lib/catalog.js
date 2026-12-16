// All prices and coupon amounts are integer fen. "milk" identifies dairy in the recipe.
// Sugar choices concern added sweetener only. Fruit, milk and syrups may contain sugars.
const PRODUCTS = [
  {
    id: '1', name: '生椰拿铁', desc: '清甜椰乳揉入浓缩，尾韵带着坚果香', price: 1800,
    category: '招牌特调', tags: ['椰香', '植物基', '顺滑'], temps: ['冰', '热'],
    sugars: ['标准糖', '少糖', '无糖'], milk: false, caffeine: true, stock: 12
  },
  {
    id: '2', name: '橙香冰美式', desc: '鲜橙果香碰上浓缩，清爽微酸回甘', price: 1600,
    category: '招牌特调', tags: ['柑橘', '果香', '清爽'], temps: ['冰'],
    sugars: ['标准糖', '少糖', '无糖'], milk: false, caffeine: true, stock: 9
  },
  {
    id: '3', name: '抹茶燕麦拿铁', desc: '细腻抹茶遇见燕麦乳，茶香绵长', price: 2200,
    category: '招牌特调', tags: ['抹茶', '燕麦', '植物基'], temps: ['冰', '热'],
    sugars: ['标准糖', '少糖', '无糖'], milk: false, caffeine: true, stock: 7
  },
  {
    id: '4', name: '经典拿铁', desc: '双份浓缩融入鲜奶，醇厚而柔和', price: 1800,
    category: '经典咖啡', tags: ['鲜奶', '醇厚', '顺滑'], temps: ['冰', '热'],
    sugars: ['标准糖', '少糖', '无糖'], milk: true, caffeine: true, stock: 16
  },
  {
    id: '5', name: '冰美式', desc: '冰水轻释浓缩，干净利落的烘焙香', price: 1200,
    category: '经典咖啡', tags: ['黑咖啡', '清爽', '微苦'], temps: ['冰'],
    sugars: ['无糖', '少糖', '标准糖'], milk: false, caffeine: true, stock: 21
  },
  {
    id: '6', name: '海盐焦糖拿铁', desc: '焦糖烘香衬一抹海盐，咸甜交织', price: 2100,
    category: '经典咖啡', tags: ['焦糖', '鲜奶', '咸甜'], temps: ['冰', '热'],
    sugars: ['标准糖', '少糖', '无糖'], milk: true, caffeine: true, stock: 8
  },
  {
    id: '7', name: '蜜桃乌龙茶', desc: '柔甜白桃搭配清香乌龙，口感轻盈', price: 1500,
    category: '轻乳与茶', tags: ['蜜桃', '乌龙', '果香'], temps: ['冰', '热'],
    sugars: ['标准糖', '少糖', '无糖'], milk: false, caffeine: true, stock: 11
  },
  {
    id: '8', name: '草莓鲜牛乳', desc: '草莓果粒配新鲜牛乳，酸甜绵密', price: 1900,
    category: '轻乳与茶', tags: ['草莓', '鲜奶', '无咖啡因'], temps: ['冰'],
    sugars: ['标准糖', '少糖', '无糖'], milk: true, caffeine: false, stock: 6
  },
  {
    id: '9', name: '黑糖燕麦拿铁', desc: '黑糖蜜香叠加燕麦乳，浓缩收尾', price: 2200,
    category: '经典咖啡', tags: ['黑糖', '燕麦', '植物基'], temps: ['冰', '热'],
    sugars: ['标准糖', '少糖', '无糖'], milk: false, caffeine: true, stock: 10
  }
]

const STORES = [
  { id: 's1', name: '静安晨光店', address: '上海市静安区晨光里 18 号 1 层', minutes: 8 },
  { id: 's2', name: '徐汇云岸店', address: '上海市徐汇区云岸街 26 号 1 层', minutes: 12 }
]

const COUPONS = [
  { id: 'welcome', name: '新人立减券', min: 1800, discount: 500 },
  { id: 'pair', name: '双杯分享券', min: 3500, discount: 800 }
]

module.exports = { PRODUCTS, STORES, COUPONS }
