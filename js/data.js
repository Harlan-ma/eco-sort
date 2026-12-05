/* 垃圾分类知识库
 * 分类依据：GB/T 19095《生活垃圾分类标志》四分类体系
 * 说明：投放细则为通用科普整理，各地管理条例可能存在差异，以当地规定为准。
 * COCO_MAP / MOBILENET_RULES 负责把视觉模型的输出映射到生活垃圾条目。
 */
window.ECO_DATA = (function () {
  'use strict';

  const CATEGORIES = {
    recyclable: {
      id: 'recyclable', name: '可回收物', color: '#2563eb', tint: '#eff6ff', badge: '蓝',
      summary: '适宜回收利用和资源化处理的废弃物',
      rules: ['保持清洁干燥，避免被油污污染', '清空容器残留物，压扁可节省空间', '玻璃、利器请妥善包裹后投放'],
      examples: ['塑料饮料瓶', '快递纸箱', '旧书报', '金属易拉罐', '旧衣物', '废旧小家电']
    },
    hazardous: {
      id: 'hazardous', name: '有害垃圾', color: '#dc2626', tint: '#fef2f2', badge: '红',
      summary: '对人体健康或自然环境造成直接或潜在危害，需要特殊安全处理',
      rules: ['轻放，避免破损泄漏', '带包装整体投放，不要拆解', '过期药品连带包装一并投放'],
      examples: ['废电池', '废灯管', '过期药品', '油漆桶', '杀虫剂罐']
    },
    kitchen: {
      id: 'kitchen', name: '厨余垃圾', color: '#16a34a', tint: '#f0fdf4', badge: '绿',
      summary: '易腐烂的生物质生活废弃物，也称湿垃圾',
      rules: ['去除塑料袋、保鲜膜等非生物质包装', '大块骨头、贝壳类通常归入其他垃圾', '带汤汁的先沥干再投放'],
      examples: ['果皮', '菜叶', '剩饭剩菜', '茶叶渣', '盆栽落叶']
    },
    other: {
      id: 'other', name: '其他垃圾', color: '#64748b', tint: '#f8fafc', badge: '灰',
      summary: '难以归类的生活废弃物，也称干垃圾，通常焚烧或填埋处理',
      rules: ['污染严重的纸张、一次性用品归入此类', '破碎陶瓷、陶瓷餐具不可回收', '尽量沥干水分后投放'],
      examples: ['用过的纸巾', '一次性纸杯', '陶瓷碎片', '牙刷', '烟头']
    }
  };

  /* 生活垃圾条目：名称 -> 分类与投放知识 */
  const ITEMS = {
    '塑料饮料瓶': { cat: 'recyclable', tip: '倒空残液、取下瓶盖、踩扁后投入蓝色桶', myth: '瓶盖与瓶身多为不同塑料，条件允许时分开投放；标签纸无需撕掉', co2: 0.06 },
    '玻璃酒瓶': { cat: 'recyclable', tip: '清空后整体投放，避免打碎', myth: '只有完整玻璃瓶属于可回收；碎玻璃要包裹后投其他垃圾', co2: 0.09 },
    '易拉罐': { cat: 'recyclable', tip: '倒空、压扁，投入蓝色桶', myth: '铝罐与铁罐都可回收，不必自行区分材质', co2: 0.08 },
    '快递纸箱': { cat: 'recyclable', tip: '拆平、去掉胶带和面单，叠放投入蓝色桶', myth: '被油污浸透的纸箱失去回收价值，应投其他垃圾', co2: 0.12 },
    '旧书报': { cat: 'recyclable', tip: '捆扎整齐、保持干燥后投放', myth: '塑封封面、覆膜纸属于复合材料，请取下后分开投放', co2: 0.10 },
    '旧衣物': { cat: 'recyclable', tip: '洗净晾干，投入旧衣回收箱或预约上门', myth: '严重破损、发霉的织物不再可回收，应投其他垃圾', co2: 0.35 },
    '废旧小家电': { cat: 'recyclable', tip: '交至电子废弃物回收点，不要拆下电池随意丢弃', myth: '含电池的电子产品若整机丢弃，电池部分应单独按有害垃圾处理', co2: 1.20 },
    '金属餐具': { cat: 'recyclable', tip: '清洗后投入蓝色桶', myth: '一次性塑料刀叉不属于此类，应投其他垃圾', co2: 0.05 },

    '废电池': { cat: 'hazardous', tip: '保持完整，投入红色有害垃圾桶或专用回收箱', myth: '普通碱性干电池在部分城市已可随其他垃圾投放，但充电电池、纽扣电池必须单独回收', co2: 0.04 },
    '废灯管': { cat: 'hazardous', tip: '用原包装包好，整根投放，避免破碎', myth: '含汞荧光灯管破碎后需通风处理，切勿用吸尘器清理', co2: 0.03 },
    '过期药品': { cat: 'hazardous', tip: '连同原包装投入红色桶，不要拆散药片', myth: '不要冲入下水道，药物残留会进入水体', co2: 0.02 },
    '杀虫剂罐': { cat: 'hazardous', tip: '确认排空后整体投放，勿穿刺或焚烧', myth: '压力罐即使空了也属有害垃圾', co2: 0.03 },

    '香蕉皮': { cat: 'kitchen', tip: '投入绿色桶，去掉外面套的塑料袋', myth: '塑料袋不属于厨余，需单独投其他垃圾', co2: 0.02 },
    '苹果核': { cat: 'kitchen', tip: '直接投入绿色桶', myth: '果核虽小但可堆肥，不要混进其他垃圾', co2: 0.02 },
    '橙皮': { cat: 'kitchen', tip: '投入绿色桶，可沥干水分', myth: '柑橘皮可堆肥，不属于其他垃圾', co2: 0.02 },
    '菜叶': { cat: 'kitchen', tip: '择净、沥干后投入绿色桶', myth: '包菜的塑料保鲜膜要先取下', co2: 0.03 },
    '剩饭剩菜': { cat: 'kitchen', tip: '沥干汤汁后投放，包装盒单独处理', myth: '外卖餐盒即使沾了油，也应清洗后按材质投放，不是厨余', co2: 0.05 },
    '面包糕点': { cat: 'kitchen', tip: '去掉塑料包装后投入绿色桶', myth: '含大量油脂的糕点仍属厨余，可堆肥处理', co2: 0.03 },
    '盆栽落叶': { cat: 'kitchen', tip: '落叶、残花投入绿色桶', myth: '花盆、塑料托盘不属于厨余', co2: 0.02 },

    '用过的纸巾': { cat: 'other', tip: '投入灰色桶', myth: '被污染的纸纤维无法再生，用过的纸巾不是可回收物', co2: 0.01 },
    '一次性纸杯': { cat: 'other', tip: '倒空后投入灰色桶', myth: '内壁覆膜导致纸塑难以分离，通常不按可回收物处理', co2: 0.01 },
    '陶瓷碎片': { cat: 'other', tip: '用纸包好、标注后投入灰色桶', myth: '陶瓷与玻璃瓶回收工艺不同，碎陶瓷不可回收', co2: 0.01 },
    '玻璃杯': { cat: 'other', tip: '破碎后包裹投放，完整杯具可考虑捐赠', myth: '玻璃酒瓶可回收，但耐热玻璃杯、陶瓷杯一般归其他垃圾', co2: 0.01 },
    '牙刷': { cat: 'other', tip: '投入灰色桶', myth: '复合材质难以拆解，不按可回收物投放', co2: 0.01 },
    '一次性餐具': { cat: 'other', tip: '倒掉残渣后投入灰色桶', myth: '沾油污的塑料餐盒清洗后可投可回收物，未清洗的归其他垃圾', co2: 0.01 },
    '烟头': { cat: 'other', tip: '完全熄灭后投入灰色桶', myth: '滤嘴含醋酸纤维，不可降解，也不属于有害垃圾', co2: 0.01 },
    '陶瓷碗': { cat: 'other', tip: '破碎后包裹投放', myth: '陶瓷餐具与玻璃瓶不同，不进入玻璃回收流程', co2: 0.01 },
    '大件家具': { cat: 'recyclable', tip: '预约大件垃圾上门回收或送至指定堆放点，不要占用普通垃圾桶', myth: '沙发、床垫需拆解后按材质回收，不可整件塞进蓝色桶', co2: 2.50 },
    '破损雨伞': { cat: 'other', tip: '投入灰色桶，伞骨尖端请包好', myth: '伞布、金属伞骨、塑料把手是复合材质，一般不进入可回收流程', co2: 0.01 }
  };

  /* COCO-SSD 的 80 个类别 -> 生活垃圾条目。未列出的类别视为非垃圾物体。 */
  const COCO_MAP = {
    'bottle': '塑料饮料瓶',
    'wine glass': '玻璃酒瓶',
    'cup': '一次性纸杯',
    'fork': '金属餐具', 'knife': '金属餐具', 'spoon': '金属餐具',
    'bowl': '陶瓷碗',
    'banana': '香蕉皮', 'apple': '苹果核', 'orange': '橙皮',
    'broccoli': '菜叶', 'carrot': '菜叶',
    'sandwich': '剩饭剩菜', 'hot dog': '剩饭剩菜', 'pizza': '剩饭剩菜',
    'donut': '面包糕点', 'cake': '面包糕点',
    'book': '旧书报',
    'cell phone': '废旧小家电', 'laptop': '废旧小家电', 'tv': '废旧小家电',
    'keyboard': '废旧小家电', 'mouse': '废旧小家电', 'remote': '废旧小家电',
    'microwave': '废旧小家电', 'oven': '废旧小家电', 'toaster': '废旧小家电',
    'refrigerator': '废旧小家电', 'sink': '废旧小家电', 'clock': '废旧小家电',
    'hair drier': '废旧小家电',
    'toothbrush': '牙刷',
    'scissors': '金属餐具',
    'backpack': '旧衣物', 'handbag': '旧衣物', 'tie': '旧衣物', 'suitcase': '旧衣物',
    'umbrella': '破损雨伞', 'teddy bear': '旧衣物',
    'potted plant': '盆栽落叶',
    'chair': '大件家具', 'couch': '大件家具', 'bed': '大件家具', 'dining table': '大件家具',
    'vase': '陶瓷碎片'
  };

  /* MobileNet(ImageNet 1000 类) 的类名是英文短语，用关键词规则做二次映射 */
  const MOBILENET_RULES = [
    { re: /water bottle|pop bottle|soda bottle|plastic bottle|beer bottle|wine bottle/i, item: '塑料饮料瓶' },
    { re: /milk can|can opener|aluminum|tin can|soda can/i, item: '易拉罐' },
    { re: /carton|cardboard|corrugated|packing box|shipping box/i, item: '快递纸箱' },
    { re: /newspaper|comic book|book jacket|notebook|paper/i, item: '旧书报' },
    { re: /banana/i, item: '香蕉皮' },
    { re: /apple|granny smith/i, item: '苹果核' },
    { re: /orange|lemon|tangerine/i, item: '橙皮' },
    { re: /broccoli|cauliflower|cabbage|lettuce|spinach|carrot|cucumber/i, item: '菜叶' },
    { re: /plate|hot dog|pizza|burrito|mashed potato|meat loaf/i, item: '剩饭剩菜' },
    { re: /bread|bagel|pretzel|doughnut|cupcake|pastry/i, item: '面包糕点' },
    { re: /battery|dry cell/i, item: '废电池' },
    { re: /pill|medicine|tablet|capsule/i, item: '过期药品' },
    { re: /lampshade|fluorescent|light bulb|bulb/i, item: '废灯管' },
    { re: /coffee mug|mug|ceramic|teapot|vase/i, item: '玻璃杯' },
    { re: /paper towel|tissue|napkin|handkerchief/i, item: '用过的纸巾' },
    { re: /toothbrush/i, item: '牙刷' },
    { re: /cellular telephone|cellular|mobile phone|laptop|notebook computer|desktop computer/i, item: '废旧小家电' },
    { re: /jean|sweatshirt|jersey|coat|suit|shoe|sock/i, item: '旧衣物' },
    { re: /ashtray|lighter|matchstick/i, item: '烟头' }
  ];

  /* 手动查询用的别名表 */
  const ALIASES = {
    '矿泉水瓶': '塑料饮料瓶', '饮料瓶': '塑料饮料瓶', '瓶子': '塑料饮料瓶', '塑料瓶': '塑料饮料瓶',
    '啤酒瓶': '玻璃酒瓶', '玻璃瓶': '玻璃酒瓶', '酒瓶': '玻璃酒瓶',
    '铝罐': '易拉罐', '可乐罐': '易拉罐', '罐头盒': '易拉罐',
    '纸箱': '快递纸箱', '纸盒': '快递纸箱', '瓦楞纸': '快递纸箱', '快递盒': '快递纸箱',
    '报纸': '旧书报', '书本': '旧书报', '杂志': '旧书报', '纸板': '旧书报',
    '旧衣服': '旧衣物', '衣服': '旧衣物', '背包': '旧衣物',
    '手机': '废旧小家电', '电脑': '废旧小家电', '电视': '废旧小家电', '键盘': '废旧小家电', '冰箱': '废旧小家电',
    '电池': '废电池', '纽扣电池': '废电池', '锂电池': '废电池', '充电电池': '废电池',
    '灯管': '废灯管', '荧光灯': '废灯管', '灯泡': '废灯管',
    '药': '过期药品', '药品': '过期药品', '过期药': '过期药品',
    '果皮': '香蕉皮', '香蕉': '香蕉皮', '苹果': '苹果核', '橘子皮': '橙皮', '橙子': '橙皮',
    '菜帮': '菜叶', '青菜': '菜叶', '剩菜': '剩饭剩菜', '剩饭': '剩饭剩菜', '外卖': '剩饭剩菜',
    '落叶': '盆栽落叶', '花盆': '盆栽落叶',
    '纸巾': '用过的纸巾', '餐巾纸': '用过的纸巾', '卫生纸': '用过的纸巾',
    '纸杯': '一次性纸杯', '咖啡杯': '一次性纸杯',
    '碎玻璃': '陶瓷碎片', '碎陶瓷': '陶瓷碎片', '碗': '陶瓷碗', '瓷碗': '陶瓷碗',
    '玻璃杯': '玻璃杯', '马克杯': '玻璃杯', '陶瓷杯': '玻璃杯',
    '牙刷': '牙刷', '餐盒': '一次性餐具', '塑料餐具': '一次性餐具', '一次性筷子': '一次性餐具',
    '烟头': '烟头', '烟蒂': '烟头',
    '沙发': '大件家具', '床垫': '大件家具', '椅子': '大件家具', '桌子': '大件家具', '家具': '大件家具',
    '雨伞': '破损雨伞', '伞': '破损雨伞'
  };

  function lookup(name) {
    if (!name) return null;
    const raw = String(name).trim();
    if (ITEMS[raw]) return Object.assign({ name: raw }, ITEMS[raw]);
    const alias = ALIASES[raw];
    if (alias && ITEMS[alias]) return Object.assign({ name: alias }, ITEMS[alias]);
    const hit = Object.keys(ITEMS).find(k => raw.includes(k) || k.includes(raw));
    if (hit) return Object.assign({ name: hit }, ITEMS[hit]);
    const aliasHit = Object.keys(ALIASES).find(k => raw.includes(k) || k.includes(raw));
    if (aliasHit) {
      const target = ALIASES[aliasHit];
      return Object.assign({ name: target }, ITEMS[target]);
    }
    return null;
  }

  function fromCoco(className) {
    const mapped = COCO_MAP[className];
    return mapped ? lookup(mapped) : null;
  }

  function fromMobileNet(className) {
    for (const rule of MOBILENET_RULES) {
      if (rule.re.test(className)) return lookup(rule.item);
    }
    return null;
  }

  return {
    CATEGORIES: CATEGORIES,
    ITEMS: ITEMS,
    COCO_MAP: COCO_MAP,
    ALIASES: ALIASES,
    lookup: lookup,
    fromCoco: fromCoco,
    fromMobileNet: fromMobileNet,
    itemCount: Object.keys(ITEMS).length,
    cocoCount: Object.keys(COCO_MAP).length
  };
})();
