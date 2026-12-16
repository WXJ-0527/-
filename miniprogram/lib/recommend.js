// Pure Mini Program module. No networking, device APIs, or user-history storage.
const { PRODUCTS } = require('./catalog.js')

// Synthetic intent examples. The ID links an utterance to a recipe, not a SKU's
// stock or price: the latter must always come from the live catalog argument.
const EXAMPLES = {
  '1': ['想来一杯椰子味的咖啡', '喜欢椰乳和浓缩融合的香气', '椰香清甜一点的拿铁', '用椰奶代替牛奶', '带热带风味的植物奶咖', '丝滑的生椰咖啡'],
  '2': ['柑橘味的清爽咖啡', '水果香气还能提神', '早晨要一杯鲜橙美式', '冰凉解腻带点酸', '运动完想喝果香黑咖啡', '想要微酸的橙子味'],
  '3': ['抹茶和燕麦奶混合', '不要咖啡喜欢浓郁的茶香拿铁', '想喝植物奶配绿茶', '偏爱日式抹茶口味', '带有茶香又很绵密', '细腻的燕麦抹茶'],
  '4': ['牛奶多一点的咖啡', '想喝经典的奶咖', '柔和不苦的拿铁', '奶香浓郁口感醇厚', '热牛奶加双份浓缩', '想要一杯顺滑的鲜奶拿铁'],
  '5': ['早八犯困想要提神醒脑', '熬夜加班来杯纯黑咖啡', '便宜实惠的美式', '喜欢微苦的烘焙香', '困得不行想清醒一下', '不加奶的纯咖啡干净清爽'],
  '6': ['想喝甜甜的焦糖咖啡', '咸甜交织的海盐味', '来点甜品感的奶咖', '焦糖香浓郁又顺滑', '海盐搭配牛奶和咖啡', '喜欢有一点咸的拿铁'],
  '7': ['清新解渴的水果茶', '白桃乌龙茶有桃子香', '怕苦喜欢果香茶饮', '午后想喝花果茶', '清淡一点的蜜桃茶', '饭后解腻的乌龙'],
  '8': ['晚上不想喝咖啡因想喝奶', '草莓果肉混合鲜牛奶', '酸甜的莓果牛乳', '想喝一杯甜甜的草莓奶', '不想提神想喝水果牛奶', '喜欢草莓果粒和浓厚乳香'],
  '9': ['黑糖风味植物奶咖', '红糖和燕麦奶的甜香', '想喝燕麦奶配浓缩', '自带谷物香的燕麦咖啡', '不喝牛奶想试黑糖拿铁', '醇香的燕麦乳咖啡']
}

function normalize(text) {
  return String(text || '').slice(0, 300).toLowerCase()
    .replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 65248))
    .replace(/\s+/g, '')
    .replace(/(不要|不能喝|不喝|不加|不含|不想喝)(牛奶|奶|乳制品|咖啡因|糖)(?:、|和|或|以及)(牛奶|奶|乳制品|咖啡因|糖)/g, '$1$2，$1$3')
    .replace(/(预算|不超过|最多)([一二两三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九])/g, (m,w,n) => w + chineseNumber(n))
    .replace(/(?:[一二两三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九])(?=块|元|以内|以下|以上)/g, chineseNumber)
}

function chineseNumber(word) {
  const digit = x => x === '两' ? 2 : '零一二三四五六七八九'.indexOf(x)
  const pos = word.indexOf('十')
  if (pos === -1) return String(digit(word))
  return String((pos === 0 ? 1 : digit(word[0])) * 10 + (word[pos+1] ? digit(word[pos+1]) : 0))
}

function grams(text) {
  const result = Object.create(null)
  const words = text.match(/[\u3400-\u9fff]+|[a-z]+/g) || []
  words.forEach(word => {
    for (let i = 0; i < word.length - 1; i++) {
      const key = word.slice(i, i + 2)
      result[key] = (result[key] || 0) + 1
    }
  })
  return result
}

function unit(vector) {
  const keys = Object.keys(vector)
  const norm = Math.sqrt(keys.reduce((total, k) => total + vector[k] * vector[k], 0))
  if (norm > 0) keys.forEach(k => { vector[k] /= norm })
  return vector
}

function train() {
  const df = Object.create(null)
  const samples = []
  Object.keys(EXAMPLES).forEach(id => {
    EXAMPLES[id].forEach(text => {
      const features = grams(text)
      Object.keys(features).forEach(term => { df[term] = (df[term] || 0) + 1 })
      samples.push({ id, features })
    })
  })
  function embed(features) {
    const vector = Object.create(null)
    Object.keys(features).forEach(term => {
      if (df[term]) vector[term] = (1 + Math.log(features[term])) * (1 + Math.log((1 + samples.length) / (1 + df[term])))
    })
    return unit(vector)
  }
  const centers = Object.create(null)
  samples.forEach(sample => {
    const center = centers[sample.id] || (centers[sample.id] = Object.create(null))
    const vector = embed(sample.features)
    Object.keys(vector).forEach(k => { center[k] = (center[k] || 0) + vector[k] })
  })
  Object.keys(centers).forEach(id => unit(centers[id]))
  return text => {
    const query = embed(grams(text))
    const keys = Object.keys(query)
    return id => {
      const center = centers[id]
      return center ? keys.reduce((sum, k) => sum + query[k] * (center[k] || 0), 0) : 0
    }
  }
}

const similarity = train()

// Read monetary values as integer fen. A range is consumed before the upper
// bound pass, otherwise “15 到 20 元” could accidentally set an upper bound of 15.
function readBudget(text) {
  const amounts = { min: 0, max: Infinity, specified: false }
  const fen = s => Math.round(Number(s) * 100)
  let rest = text.replace(/(\d+(?:\.\d+)?)元?(?:到|至|~|～|-)(\d+(?:\.\d+)?)(?:块钱|元|块)?/g, (m,a,b) => {
    amounts.specified = true
    amounts.min = Math.max(amounts.min, fen(a))
    amounts.max = Math.min(amounts.max, fen(b))
    return ''
  })
  rest = rest.replace(/(?:不低于|至少|最低|高于|超过)?(\d+(?:\.\d+)?)(?:元|块钱|块)?(?:以上|起)/g, (m,n) => {
    amounts.specified = true
    amounts.min = Math.max(amounts.min, fen(n))
    return ''
  })
  rest = rest.replace(/(不低于|至少|最低|高于)(\d+(?:\.\d+)?)(?:元|块钱|块)?/g, (m,w,n) => {
    amounts.specified = true
    amounts.min = Math.max(amounts.min, fen(n) + (w === '高于' ? 1 : 0))
    return ''
  })
  const upper = /(不超过|不能超过|不要超过|不要高于|不高于|不超|预算(?:是|在|只有|不超过)?|最多|至多|少于|低于|不到|￥|¥)?(\d+(?:\.\d+)?)(元|块钱|块)?(以内|以下|之内|封顶|左右)?/g
  rest.replace(upper, (m,w,n,unit,suffix) => {
    if (w || unit || suffix) {
      amounts.specified = true
      amounts.max = Math.min(amounts.max, fen(n) - (/^(?:低于|少于|不到)$/.test(w) ? 1 : 0))
    }
    return m
  })
  return amounts
}

function yuan(fen) {
  return (fen / 100).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')
}

function recommend(input, products = PRODUCTS) {
  const text = normalize(input)
  const constraints = []
  const filters = []
  const clarify = summary => ({ matches: [], summary, constraints, clarify: true })
  const filter = (label, predicate) => { constraints.push(label); filters.push(predicate) }

  if (!text) return clarify('说说你喜欢的口味、冷热或单杯预算吧。')
  if (/过敏|乳糖不耐|忌口安全|交叉接触|交叉污染/.test(text)) {
    return clarify('菜单无法判断过敏原或交叉接触风险，请先向门店确认配料与制作环境。')
  }
  if (/奶茶|可乐|果汁|奶昔|卡布奇诺|摩卡|馥芮白|奶盖|气泡水|可可|巧克力|柠檬水|可颂|咖啡豆/.test(text)) {
    return clarify('当前菜单没有明确对应的饮品。可以试试拿铁、美式、果茶或鲜牛乳。')
  }
  if (/低因|低咖啡因|脱因|少咖啡因|咖啡因少/.test(text)) {
    return clarify('菜单只有含或不含咖啡因的标记，没有低因含量数据。需要只看无咖啡因饮品吗？')
  }
  if (/去冰|常温|少冰|多冰|半糖|三分糖|七分糖|零热量|零卡|零糖分|完全不含糖/.test(text)) {
    return clarify('当前菜单不能准确满足这项要求。可选冰或热，以及标准糖、少糖或无糖。糖度只指额外加糖。')
  }

  const budget = readBudget(text)
  if (budget.min > 0) filter('至少 ¥' + yuan(budget.min), p => p.price >= budget.min)
  if (budget.max !== Infinity) filter('不超过 ¥' + yuan(budget.max), p => p.price <= budget.max)
  if (budget.min > budget.max) return clarify('预算上下限有冲突，请重新输入单杯预算。')

  // Consume negations before interpreting the corresponding affirmative cues.
  let positive = text
  const noCaffeine = /(?:不要|不想(?:要|喝|摄入)?|不喝|不含|不能(?:喝|有|含|摄入)?|不加|不带|无|零|忌|避免|没有|不需要|不含有|不可以有)(?:含|有|带)?咖啡因|怕失眠|怕睡不着|不想提神|不影响睡眠|咖啡因(?:不要|不行|不能喝|敏感)/g
  positive = positive.replace(noCaffeine, '，')
  if (positive !== text) filter('无咖啡因', p => p.caffeine === false)
  if (/(?:要|有|含|来点|需要|带)咖啡因/.test(positive)) filter('含咖啡因', p => p.caffeine === true)
  positive = positive.replace(/咖啡因/g, '，')

  const negativeFilters = [
    [/(?:不要|不想喝|不喝|不碰|不用|不能喝|不含|不能含|不加|不吃|不带|不想要|无|免|去|忌|没有|别加)(?:任何|含|加|带|有)?(?:牛奶|鲜奶|牛乳|乳制品|奶制品|乳糖|奶)(?!茶)/g, '不选牛乳配方', p => p.milk === false],
    [/(?:不要|不想喝|不喝|不碰|不用|不加|无|不含|不能喝|不带|没|不想要)(?:含|有)?咖啡/g, '不含咖啡', p => !/咖啡|浓缩/.test(p.category + p.desc)],
    [/(?:不要|不想喝|不喝|不碰|不用|不加|无|不含|不能喝|不带|没|不想要)(?:水果|果香|果味)/g, '不选水果风味', p => !/草莓|蜜桃|橙/.test(p.name)],
    [/(?:不要|不想喝|不喝|不想要|不喜欢|不碰|不用|不加|不带|不含|别放|别加|不要加)(美式|拿铁|焦糖|黑糖|草莓|抹茶|燕麦|乌龙|生椰|蜜桃|椰子|椰奶|椰乳|椰香|橙子|橙香|茶)/g, null, null]
  ]
  negativeFilters.forEach(([pattern,label,test]) => {
    let matched = false
    positive = positive.replace(pattern, (m, flavor) => {
      matched = true
      if (!label) {
        const token = /^椰|^橙/.test(flavor) ? flavor[0] : flavor
        filter('不要' + flavor, p => !p.name.includes(token))
      }
      return '，'
    })
    if (matched && label) filter(label,test)
  })
  if (/要(?:加|有|含)?(?:牛奶|鲜奶|牛乳|奶的)|加(?:牛奶|鲜奶|牛乳)|有奶的|鲜牛乳|喝牛奶|真牛乳|牛奶拿铁/.test(positive)) {
    filter('含牛乳', p => p.milk === true)
  }
  if (/植物基|植物奶|植物乳/.test(positive)) filter('植物基', p => p.tags.includes('植物基'))
  if (/咖啡|奶咖/.test(positive)) {
    filter('咖啡饮品', p => /咖啡|浓缩/.test(p.category + p.desc))
  }

  const adaptable = /冷热都行|冰热都行|冰的热的都|冷热均可|冰热均可|冰的?或热的?|热的?或冰的?/.test(positive)
  let cold = false, hot = false
  if (!adaptable) {
    positive = positive.replace(/(?:不喝|不想要|不要|不想喝|别给我|不能喝|不加|不喜欢)(冰|热|凉|冷)的?/g, (m,kind) => {
      if (kind === '热') cold = true
      else hot = true
      return '，'
    })
    cold = cold || /冰|冷的|凉的|冷饮|凉爽/.test(positive)
    hot = hot || /热的|热饮|热拿铁|热美式|热咖啡|温热|热乎|热牛奶|热茶|暖和|暖胃|要热|喝热|加热|杯热|热生椰|热抹茶|热燕麦|热焦糖|(?:^|[，,。])热(?:$|[，,。])/.test(positive)
  }
  if (hot && cold) return clarify('这杯选冰还是热？请选择一种温度。')
  const temp = hot ? '热' : cold ? '冰' : ''
  if (temp) filter(temp + '饮', p => p.temps.includes(temp))

  const sugars = []
  if (/无糖|零糖|不额外加糖|不放糖|不加糖|不要糖|不要加糖|不想加糖|别加糖|不加甜|不甜的|不想喝甜的|不要甜的|不含糖|免糖/.test(positive)) sugars.push('无糖')
  if (/少糖|微糖|低糖|少甜|少放糖|少加糖|不太甜|别太甜|不要太甜|不想太甜|不要那么甜|糖少点|甜度低/.test(positive)) sugars.push('少糖')
  if (/标准糖|正常糖|全糖|常规糖/.test(positive)) sugars.push('标准糖')
  if (sugars.length > 1) return clarify('你提到了不同糖度，请选标准糖、少糖或无糖。')
  const sugar = sugars[0]
  if (sugar) filter(sugar, p => p.sugars.includes(sugar))

  if (!/(?:或者|都行|均可|都可)/.test(positive)) {
    if (/拿铁/.test(positive)) filter('拿铁', p => p.name.includes('拿铁'))
    if (/美式/.test(positive)) filter('美式', p => p.name.includes('美式'))
    if (/果茶|水果茶/.test(positive)) filter('果茶', p => p.name.includes('茶') && p.tags.includes('果香'))
    else if (/喝茶|茶饮|的茶|来杯茶|要茶/.test(positive)) filter('茶饮', p => /茶|乌龙/.test(p.name))
    const specifics = [
      [/抹茶/, '抹茶'], [/草莓/, '草莓'], [/燕麦/, '燕麦'], [/焦糖/, '焦糖'],
      [/蜜桃|白桃|桃子|乌龙/, '蜜桃'], [/黑糖|红糖/, '黑糖'], [/生椰|椰乳|椰奶|椰子|椰香/, '椰'],
      [/柑橘|橙子|鲜橙|橙香/, '橙']
    ]
    specifics.forEach(([pattern, name]) => {
      if (pattern.test(positive)) filter((name === '椰' ? '椰子' : name === '橙' ? '鲜橙' : name) + '风味', p => p.name.includes(name))
    })
  }

  const value = /便宜|实惠|性价比|省钱|划算|最省|最低价/.test(positive)
  const awake = /提神|犯困|醒脑|清醒|熬夜|加班|早八|困死/.test(positive)
  const fruit = /水果|果香|果味|果酸/.test(positive)
  const fresh = /清爽|清新|解渴|解腻|清淡|清凉/.test(positive)
  const creamy = /奶香|奶味|奶咖|醇厚|顺滑|丝滑/.test(positive)
  const sweet = !sugar && /甜甜|甜品|偏甜|想喝甜|喜欢甜|甜一点|点甜的/.test(positive)
  if (!constraints.length && !value && !awake && !fruit && !fresh && !creamy && !sweet &&
      !/咖啡|推荐.*饮|想喝点|想喝一杯|来一杯|喝什么|莓果|茶香|微苦|回甘|谷物|酸甜|咸甜|烘焙|香浓|白桃/.test(positive)) {
    return clarify('我可以帮你挑饮品。试试说“20 元内，想喝清爽的果香咖啡”。')
  }

  const pool = products.filter(p => p.stock > 0 && filters.every(passes => passes(p)))
  if (!pool.length) return clarify('在售饮品没有同时满足这些条件的选项。可以调整预算、口味或温度再试。')

  const affinity = similarity(positive.replace(/不想喝甜的|不要甜的|不想太甜|不要太甜/g,'，'))
  const matches = pool.map(p => {
    const traits = p.name + ' ' + p.tags.join(' ')
    const reasons = []
    let score = 0.55 * affinity(p.id)
    function prefer(flag, weight, reason) {
      if (flag) { score += weight; reasons.push(reason) }
    }
    prefer(positive.includes(p.name), 0.6, '符合指定品名')
    prefer(awake && p.caffeine && /浓缩|咖啡/.test(p.desc + p.category), 0.16, '浓缩咖啡基底')
    prefer(fruit && /果香|草莓|柑橘/.test(traits), 0.22, '带水果香气')
    prefer(fresh && /清爽|乌龙/.test(traits), 0.18, '口感清爽')
    prefer(creamy && /顺滑|鲜奶|燕麦/.test(traits), 0.12, '口感柔和')
    prefer(sweet && /焦糖|黑糖|草莓/.test(traits), 0.15, '偏甜风味')
    prefer(/微苦|纯黑|纯咖啡|黑咖啡/.test(positive) && p.tags.includes('黑咖啡'), 0.28, '纯黑咖啡风味')
    if (value) score += 240 / Math.max(100, p.price)
    const selectedTemp = temp || p.temps[0]
    const selectedSugar = sugar || p.sugars[0]
    const tags = p.tags.slice(0, 2).join('、')
    const reason = [reasons[0] || tags, selectedTemp + '饮' + selectedSugar, '¥' + yuan(p.price)].join(' · ')
    // The bounded score orders matches. It is not an estimated purchase probability.
    return { id: p.id, reason, temp: selectedTemp, sugar: selectedSugar, score: Math.round(1000 * score / (0.55 + score)) / 1000, price: p.price }
  }).sort((a,b) => b.score - a.score || a.price - b.price || (a.id < b.id ? -1 : 1))
    .slice(0,3).map(({id,reason,temp,sugar,score}) => ({id,reason,temp,sugar,score}))

  const note = sugar === '无糖' ? '无糖指不额外加糖，原料可能自带糖。' : '可在下单前调整规格。'
  return { matches, constraints, clarify: false, summary: '为你选出 ' + matches.length + ' 款饮品。' + note }
}

module.exports = { recommend }
