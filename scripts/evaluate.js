// Hand-written evaluation set. These prompts are never read when fitting the model.
// One reference SKU per prompt, including deliberately ambiguous taste descriptions.
const { recommend } = require('../miniprogram/lib/recommend.js')

const regression = [
  ['1','十八元以内想要一杯椰香的热饮'],
  ['1','有什么椰子风味的，不用牛乳？'],
  ['1','今晚想喝顺滑的植物基咖啡，预算19元'],
  ['2','跑完步，想补一杯带果香的冰咖啡'],
  ['2','想换一款柑橘香的无糖饮品'],
  ['2','午饭有点腻，想来杯加冰的酸爽咖啡'],
  ['3','不碰咖啡但想喝一杯燕麦拿铁'],
  ['3','喜欢抹茶，选个热的，少加糖'],
  ['3','偏爱植物基茶饮，25元以内'],
  ['4','十八元以内要一杯牛奶拿铁'],
  ['4','我喜欢柔和奶香，不想喝甜的'],
  ['4','哪款热奶咖比较醇厚？'],
  ['5','预算十三块，最便宜的冰饮'],
  ['5','凌晨赶工，能让我清醒一点的微苦咖啡'],
  ['5','想要不带水果的纯黑咖啡'],
  ['6','想来杯带焦糖香气的鲜奶咖啡'],
  ['6','今天要甜品感，最好有咸甜风味'],
  ['6','偏甜的热奶咖，喜欢海盐味'],
  ['7','15元以内，带桃子香的冰饮'],
  ['7','不想喝咖啡，清淡一点的果茶就好'],
  ['7','午后想喝热的，喜欢果香'],
  ['8','小朋友想喝草莓味的牛奶'],
  ['8','有没有不含咖啡因的冰饮？'],
  ['8','睡前想喝点酸甜的水果牛乳'],
  ['9','选一款加了黑糖的植物基拿铁'],
  ['9','有谷物甜香的燕麦奶咖，热的'],
  ['9','喜欢红糖风味的咖啡，不加牛奶']
]
// Added after the regression suite. We corrected an exclusion rule after seeing
// a failure on “不用焦糖”. Report that history in docs/ai.md, not as a blind trial.
const heldOut = [
  ['1','春游想带一杯有热带气息的奶咖'],
  ['1','不加牛奶，预算刚好十八块，喜欢椰奶'],
  ['2','能给我挑杯果酸明显的冰美式吗'],
  ['2','要杯果香清爽的，最好带点咖啡香'],
  ['3','上午来一杯有茶香的植物奶，温热少甜'],
  ['3','想尝尝奶香和绿茶混合的味道'],
  ['4','一杯简单的热拿铁，牛奶香一点，不用焦糖'],
  ['4','不要果味，有没有18块以内顺滑的奶咖？'],
  ['5','开车之前先来点清醒的，预算15元以下'],
  ['5','不喜欢酸酸甜甜，想喝干净的纯咖啡'],
  ['6','配蛋糕的咸甜奶咖有推荐吗'],
  ['6','想买一杯有焦糖烘烤香气的热饮'],
  ['7','嘴巴有点干，来杯清新的茶吧'],
  ['7','想来一杯水蜜桃口味，不要加糖'],
  ['8','想喝酸甜牛奶，不想摄入咖啡因'],
  ['8','冰的，喜欢莓果和奶香搭配'],
  ['9','早餐想来点有谷物香气的咖啡，不加牛奶'],
  ['9','要带一点蜜香的燕麦奶咖']
]
const negatives = [
  '明天最高气温是多少？', '帮我写一段代码', '手机丢了怎么办？', '附近哪里能停车？',
  '上海怎么去南京？', '请帮我取消上一笔订单', '几点打烊', '新品发布会几点开始'
]
const impossible = [
  '不要咖啡因，也不要牛奶', '预算十一块的拿铁', '一杯热冰美式',
  '要热的草莓牛乳', '来杯无咖啡因的抹茶', '20元以下的黑糖燕麦拿铁'
]

function evaluate(requests) {
  return requests.map(([id, prompt]) => {
    const ranking = recommend(prompt).matches.map(m => m.id)
    return { prompt, expected: id, first: ranking[0] || '—', rank: ranking.indexOf(id) + 1 }
  })
}
const results = evaluate(heldOut)
function metric(label, cases, success) {
  const n = cases.filter(success).length
  console.log(label + '  ' + n + '/' + cases.length + '  (' + (100 * n / cases.length).toFixed(1) + '%)')
}
function noResult(text) {
  const r = recommend(text)
  return r.clarify && r.matches.length === 0
}
metric('开发回归集 Top-1', evaluate(regression), row => row.rank === 1)
metric('留出集 Top-1', results, row => row.rank === 1)
metric('留出集 Top-3', results, row => row.rank > 0)
metric('无关输入拒答率', negatives, noResult)
metric('无解条件澄清率', impossible, noResult)
const misses = results.filter(r => r.rank !== 1)
if (misses.length) console.table(misses)
if (process.argv.includes('--all')) console.table(results)
