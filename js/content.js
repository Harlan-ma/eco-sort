/* 分类知识馆 —— 纯内容展示模块
 * 设计目标：让页面「一眼看过去内容很多」，能查、能读、能玩。
 * 自包含：自带数据、渲染与交互，不修改也不依赖主识别流程（app.js 零改动）。
 * 所有内容离线内置，不产生任何网络请求；分类色复用 window.ECO_DATA.CATEGORIES。
 */
window.EcoContent = (function () {
  'use strict';

  const FALLBACK_CAT = {
    recyclable: { name: '可回收物', color: '#2563eb', tint: '#eff6ff', badge: '蓝' },
    hazardous:  { name: '有害垃圾', color: '#dc2626', tint: '#fef2f2', badge: '红' },
    kitchen:    { name: '厨余垃圾', color: '#16a34a', tint: '#f0fdf4', badge: '绿' },
    other:      { name: '其他垃圾', color: '#64748b', tint: '#f8fafc', badge: '灰' }
  };
  const CAT = (window.ECO_DATA && window.ECO_DATA.CATEGORIES) || FALLBACK_CAT;
  const ORDER = ['recyclable', 'hazardous', 'kitchen', 'other'];
  const SHORT = { recyclable: '回', hazardous: '害', kitchen: '厨', other: '其' };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function catVars(cat) {
    const c = CAT[cat] || CAT.other;
    return '--c:' + c.color + ';--t:' + c.tint;
  }
  function catName(cat) { return (CAT[cat] || CAT.other).name; }
  function catBadge(cat) { return (CAT[cat] || CAT.other).badge; }
  function $(id) { return document.getElementById(id); }

  /* ---------- 本机持久化：图鉴与成长报告共用，全部 try/catch 兜底 ---------- */
  const KEY_GALLERY = 'eco.gallery.v1';
  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const v = JSON.parse(raw);
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }
  function saveJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* 隐私模式下忽略 */ }
  }

  /* 图鉴稀有度：用名称集合推导，避免给 64 条数据重复维护字段 */
  const RARE_SET = new Set([
    'X 光片 / 胶片', '含汞化妆品', '水银温度计', '废机油', '指甲油 / 洗甲水', '染发剂', '猫砂 / 宠物粪便'
  ]);
  const TRICKY_SET = new Set([
    '大骨棒 / 筒骨', '榴莲壳 / 椰子壳', '贝壳 / 螺壳', '用过的纸巾', '一次性纸杯', '奶茶杯',
    '陶瓷碗 / 砂锅', '玻璃杯 / 耐热玻璃', '铅笔', '烟头', '卫生巾 / 尿不湿', '过期药品',
    '旧衣物', '大件家具', '鸡蛋壳', '瓜子壳 / 花生壳'
  ]);
  function rarityOf(name) {
    if (RARE_SET.has(name)) return { key: 'rare', label: '冷门' };
    if (TRICKY_SET.has(name)) return { key: 'tricky', label: '易错' };
    return { key: 'common', label: '常见' };
  }
  function titleOf(n) {
    if (n >= 64) return '垃圾图鉴大师';
    if (n >= 48) return '环保达人';
    if (n >= 32) return '绿色行动派';
    if (n >= 16) return '分类学徒';
    if (n >= 1) return '环保观察员';
    return '分类新手';
  }

  /* 图鉴解锁记录：{ 物品名: { ts, via } } */
  let unlocked = readJSON(KEY_GALLERY, {});
  if (!unlocked || typeof unlocked !== 'object' || Array.isArray(unlocked)) unlocked = {};
  function unlockItem(name, via) {
    if (!name || unlocked[name]) return false;
    unlocked[name] = { ts: Date.now(), via: via || '探索发现' };
    saveJSON(KEY_GALLERY, unlocked);
    return true;
  }
  function ensureStarters() {
    ['塑料饮料瓶', '香蕉皮', '用过的纸巾'].forEach(function (n) { unlockItem(n, '初始伙伴'); });
  }
  /* 从主程序的识别/查询记录补解锁：只读 localStorage，不调用也不修改 app.js */
  function syncGalleryFromRecords() {
    const records = readJSON('eco.records.v1', []);
    if (!Array.isArray(records)) return false;
    let changed = false;
    records.forEach(function (r) {
      if (!r || !r.item) return;
      let hit = ENCYCLOPEDIA.find(function (it) { return it.name === r.item; });
      if (!hit && String(r.item).length >= 2) {
        hit = ENCYCLOPEDIA.find(function (it) {
          return it.name.indexOf(r.item) >= 0 || r.item.indexOf(it.name) >= 0;
        });
      }
      if (hit && unlockItem(hit.name, r.simulated ? '演示识别' : '识别记录')) changed = true;
    });
    return changed;
  }

  /* 小测验题目对应的百科条目：答对即点亮图鉴 */
  const QUIZ_ITEMS = [
    '用过的纸巾', '大骨棒 / 筒骨', '废灯管', '榴莲壳 / 椰子壳', '玻璃酒瓶', '铅笔',
    '奶茶杯', '香蕉皮', '过期药品', '快递纸箱', '贝壳 / 螺壳', '旧手机'
  ];

  /* ===================== 1. 分类百科：64 条生活垃圾 ===================== */
  /* 每条包含：名称、分类、投放要点、为什么这么分、常见误区 */
  const ENCYCLOPEDIA = [
    /* ---- 可回收物 / 蓝桶 ---- */
    { name: '塑料饮料瓶', cat: 'recyclable', tip: '倒空残液、取下瓶盖、踩扁后投入蓝色桶', why: '瓶身多为 PET，可熔融拉丝再制成涤纶纤维或新包装，是回收体系里最成熟的品类之一', myth: '瓶盖常为 PP、瓶身为 PET，属不同塑料，条件允许时分开投放；标签纸无需刻意撕掉' },
    { name: '洗发水瓶', cat: 'recyclable', tip: '用尽并简单冲洗、沥干后投放', why: '多为 HDPE 高密度聚乙烯，可造粒再生为管材、托盘等塑料制品', myth: '按压泵头含金属弹簧与多种塑料，属复合件，建议取下后按其他垃圾处理' },
    { name: '牛奶盒（利乐包）', cat: 'recyclable', tip: '剪开、洗净、压平，交至设有复合包装回收的投放点', why: '由纸浆、聚乙烯膜与铝箔复合而成，需专门产线分离，仍有较高回用价值', myth: '它不是普通纸盒，普通废纸回收渠道通常不接收；未剪开清洗的会被拒收' },
    { name: '快递纸箱', cat: 'recyclable', tip: '拆平、去掉胶带与面单，叠放投入蓝色桶', why: '瓦楞纸纤维可多次打浆再生，回收 1 吨废纸约可保护十余棵成年树木', myth: '被油污、汤汁浸透的纸箱纤维已受污染，失去回收价值，应投其他垃圾' },
    { name: '旧书报', cat: 'recyclable', tip: '捆扎整齐、保持干燥后投放', why: '脱墨后可再制新闻纸与再生纸，纤维品质优于混合废纸', myth: '覆膜封面、塑封书衣、精装硬壳属复合材料，需取下后分开投放' },
    { name: '办公用纸', cat: 'recyclable', tip: '保持平整干燥，集中装入纸袋投放', why: '白度高的未印刷纸纤维长，是优质的再生纸原料', myth: '碎纸机出来的纸屑容易散落飘失，应装袋扎口再投，不要直接倾倒' },
    { name: '易拉罐', cat: 'recyclable', tip: '倒空、压扁，投入蓝色桶', why: '铝可无限次重熔且性能不降，再生铝能耗约为从铝土矿制取原生铝的 5%', myth: '铝罐与马口铁罐都进入金属回收流程，居民不必自行分辨材质' },
    { name: '金属罐头盒', cat: 'recyclable', tip: '洗净、去盖、沥干后投放', why: '镀锡薄钢板（马口铁）可磁选回收，重熔后回到钢铁循环', myth: '内壁的食品保护涂层在冶炼中会被去除，不影响回收，无需刻意刮掉' },
    { name: '玻璃酒瓶', cat: 'recyclable', tip: '清空后整体投放，避免打碎', why: '钠钙玻璃可反复熔融成型，且回收玻璃能降低熔窑能耗', myth: '只有完整瓶罐属于可回收；碎玻璃易伤人且混杂难分拣，应包裹后投其他垃圾' },
    { name: '旧衣物', cat: 'recyclable', tip: '洗净晾干，投入旧衣回收箱或预约上门', why: '完好的可再穿，破损的可开松为再生棉、隔音毡与工业抹布', myth: '严重破损、发霉或沾有油污的织物不再具备回用价值，应投其他垃圾' },
    { name: '旧床单毛巾', cat: 'recyclable', tip: '洁净干燥后打包投放', why: '棉、麻等天然纤维可机械开松再生', myth: '混纺含氨纶、涂层的产品再生难度大，各地口径不同，不确定时先咨询本地回收点' },
    { name: '废旧小家电', cat: 'recyclable', tip: '交至电子废弃物回收点，不要自行拆解', why: '含铜、铁、铝与可复用电路板，规范拆解可避免稀贵金属流失', myth: '带电池的小家电若整机丢弃，电池应单独拆下按有害垃圾处理' },
    { name: '旧手机', cat: 'recyclable', tip: '备份并恢复出厂设置，交正规电子回收渠道', why: '一吨废旧手机可提取的金、银、铜远高于同量矿石，同时避免锂电池进入填埋场', myth: '不要随普通垃圾丢弃，挤压破损的锂电池有起火风险' },
    { name: '金属餐具', cat: 'recyclable', tip: '清洗后投入蓝色桶', why: '不锈钢、铝制餐具可磁选或涡电流分选回收', myth: '一次性塑料刀叉、竹木筷不属于此类，应投其他垃圾' },
    { name: '干净塑料袋', cat: 'recyclable', tip: '抖净灰屑、集中打结，投至设有塑料膜回收的点位', why: 'PE 薄膜可清洗造粒，再制成垃圾袋、管材等', myth: '沾油、超薄的一次性购物袋分选价值低，多数城市按其他垃圾处理' },
    { name: '泡沫塑料（干净）', cat: 'recyclable', tip: '大块洁净 EPS 压减体积后交回收点', why: '聚苯乙烯可热熔或溶剂法再造粒，减容后运输才经济', myth: '沾了油污的外卖泡沫盒回收价值极低，应投其他垃圾' },
    { name: '旧玩具（单一材质）', cat: 'recyclable', tip: '完好的优先捐赠或二手转让，破损的按主材质投放', why: '纯塑料或纯金属玩具易于破碎分选', myth: '带电池、电路板或发光发声模块的玩具需先取出电池，不能整体投蓝桶' },
    { name: '大件家具', cat: 'recyclable', tip: '预约大件垃圾上门回收或送至指定堆放点', why: '拆解后木材、金属、织物可分别回用，是典型的「材质可回收、投放需另约」', myth: '沙发、床垫不可整件塞进蓝色桶，会卡住收运与分拣设备' },

    /* ---- 有害垃圾 / 红桶 ---- */
    { name: '充电电池 / 纽扣电池', cat: 'hazardous', tip: '保持完整、贴住电极，投入红色有害垃圾桶或专用回收箱', why: '含镍、镉、锂或汞等重金属与电解液，进入填埋场会随渗滤液污染土壤与地下水', myth: '普通碱性干电池已基本无汞，部分城市允许随其他垃圾投放；但充电电池、纽扣电池始终必须单独回收' },
    { name: '废灯管', cat: 'hazardous', tip: '用原包装包好，整根轻放，避免破碎', why: '荧光灯管内含微量汞蒸气，破碎后会在室内挥发', myth: '灯管破碎后应开窗通风、用硬纸片收集，切勿用吸尘器（会把汞吹散到空气中）' },
    { name: '过期药品', cat: 'hazardous', tip: '连同原包装整体投入红色桶，不要拆散药片', why: '抗生素、激素等药物残留进入水体会影响水生生物并加剧耐药性', myth: '不要冲入马桶或下水道，污水处理工艺难以完全去除药物活性成分' },
    { name: '水银温度计', cat: 'hazardous', tip: '密封在原盒或硬容器中，整支投放', why: '一支体温计含汞约 1 克，泄漏后可在室内形成长期汞蒸气暴露', myth: '打碎后不可徒手捡拾、不可用扫帚或吸尘器；应撒硫粉或锌粉处理后密闭收集' },
    { name: '油漆桶', cat: 'hazardous', tip: '残留物连同桶体整体投放，勿倾倒、勿焚烧', why: '涂料含挥发性有机物、颜填料与防腐剂，属危险废物特性', myth: '即使桶已空，内壁残留漆膜仍按有害垃圾管理，不能当金属罐投蓝桶' },
    { name: '杀虫剂罐', cat: 'hazardous', tip: '确认排空后整体投放，勿穿刺、勿投入火源', why: '压力罐残留推进剂与拟除虫菊酯类药剂，兼具易燃与毒性', myth: '喷完的空罐仍属有害垃圾，「空了就是普通金属罐」是常见误判' },
    { name: '指甲油 / 洗甲水', cat: 'hazardous', tip: '盖紧瓶盖、密封后投放', why: '含丙酮、乙酸乙酯等易燃有机溶剂与着色剂', myth: '不要因为瓶子小、长得像化妆品瓶就投其他垃圾，溶剂残留是关键' },
    { name: '染发剂', cat: 'hazardous', tip: '两剂连同外包装一起密封投放', why: '含对苯二胺、氨水与氧化剂，具有刺激性与致敏性', myth: '混合后剩余的膏体、空瓶都按有害垃圾，不要倒入洗手池' },
    { name: '废机油', cat: 'hazardous', tip: '装入密闭容器，交汽修点或有资质的回收站', why: '含多环芳烃与重金属磨损颗粒，少量即可大面积污染水体', myth: '绝不可倒入下水道、雨水口或土壤，1 升废机油可污染数十万升水' },
    { name: 'X 光片 / 胶片', cat: 'hazardous', tip: '交专门回收点或医疗机构统一收集', why: '片基涂布含银盐，可回收白银且不宜焚烧', myth: '它不是普通塑料片，不能按可回收物或蓝桶处理' },
    { name: '含汞化妆品', cat: 'hazardous', tip: '密封整体投放', why: '部分美白类产品可能含汞化合物，需按有害垃圾管控', myth: '成分不明又怀疑含重金属时，宁可按有害垃圾投放，不要混入普通垃圾' },

    /* ---- 厨余垃圾 / 绿桶 ---- */
    { name: '香蕉皮', cat: 'kitchen', tip: '投入绿色桶，去掉外面套的塑料袋', why: '高含水、易被微生物分解，可堆肥或厌氧产沼', myth: '装果皮的塑料袋不是厨余，需单独投其他垃圾，否则会缠绕分拣设备' },
    { name: '苹果核', cat: 'kitchen', tip: '直接投入绿色桶', why: '果核、果柄均为可降解生物质', myth: '体积小不代表是其他垃圾，果核同样是厨余' },
    { name: '橙皮 / 柑橘皮', cat: 'kitchen', tip: '沥干水分后投入绿色桶', why: '柑橘皮可堆肥，也可提取果胶与精油', myth: '不要因为「闻着有味道」就归到其他垃圾，它属于易腐生物质' },
    { name: '菜叶', cat: 'kitchen', tip: '择净、沥干后投入绿色桶', why: '叶菜类含水率高、降解快，是堆肥的优质氮源', myth: '包菜的塑料保鲜膜、捆扎胶带要先取下，不能混进厨余' },
    { name: '剩饭剩菜', cat: 'kitchen', tip: '沥干汤汁后投放，包装盒单独处理', why: '淀粉与蛋白质易生化处理，可产沼气或制成有机肥料', myth: '外卖餐盒即使沾了油，也应清洗后按材质投放，不是厨余' },
    { name: '面包糕点', cat: 'kitchen', tip: '去掉塑料包装后投入绿色桶', why: '含糖含油但仍属易腐有机物，可被微生物利用', myth: '含油量高不等于有害，也不等于其他垃圾，仍按厨余' },
    { name: '茶叶渣 / 咖啡渣', cat: 'kitchen', tip: '沥干后投入绿色桶', why: '富含有机质与氮，是很好的堆肥添加料', myth: '挂耳咖啡的塑料挂耳、铝箔封口要取下；纸质滤袋一般可一并投放' },
    { name: '鸡蛋壳', cat: 'kitchen', tip: '投入绿色桶', why: '主要成分为碳酸钙，粉碎后可作为堆肥的钙质调节材料', myth: '不是「硬壳就该投其他」，蛋壳易碎、可降解，属于厨余' },
    { name: '鱼刺 / 鸡骨（小骨）', cat: 'kitchen', tip: '沥干后投入绿色桶', why: '质地较软、尺寸小，可被厨余处理设备破碎并生化降解', myth: '与大骨棒不同：筒骨、排骨大骨坚硬难腐蚀，应投其他垃圾' },
    { name: '盆栽落叶', cat: 'kitchen', tip: '落叶、残花投入绿色桶', why: '植物残体易腐，可堆肥还田', myth: '花盆、塑料托盘、装饰彩带不属于厨余，需另行分类' },
    { name: '过期食品（未开封）', cat: 'kitchen', tip: '拆去包装，内容物投绿色桶，包装按材质投放', why: '食物本体可生化处理，包装多为塑料或复合膜', myth: '不要连着包装整袋投厨余，破袋投放是很多城市的硬性要求' },
    { name: '豆渣 / 果蔬皮', cat: 'kitchen', tip: '沥干后投入绿色桶', why: '高含水有机残渣，降解速率快', myth: '滤豆浆用的尼龙滤网、塑料袋要先取出' },
    { name: '瓜子壳 / 花生壳', cat: 'kitchen', tip: '集中投放绿色桶', why: '植物性硬壳可粉碎堆肥，与贝壳类钙质硬壳不同', myth: '很多人把「壳」一律归其他垃圾，但坚果壳属于厨余' },
    { name: '鲜花 / 残花', cat: 'kitchen', tip: '去掉包装纸与丝带后投入绿色桶', why: '植物组织易腐可堆肥', myth: '玻璃纸、塑料花泥、铁丝、缎带都不是厨余' },
    { name: '中药渣', cat: 'kitchen', tip: '沥干、破袋后投入绿色桶', why: '熬煮后的植物药材残渣可生化降解', myth: '代煎中药的塑料封装袋要破袋取出，不能整袋投' },
    { name: '鱼鳞 / 动物内脏', cat: 'kitchen', tip: '沥干后投入绿色桶', why: '动物性有机质可厌氧产沼', myth: '装内脏的保鲜袋、托盘需单独按其他垃圾或可回收处理' },

    /* ---- 其他垃圾 / 灰桶 ---- */
    { name: '用过的纸巾', cat: 'other', tip: '投入灰色桶', why: '纤维已被污渍破坏且过短，无法再打浆再生，水溶性强会污染整批废纸', myth: '「纸＝可回收」是最常见的误区，用过的纸巾、湿巾、厨房纸都不是可回收物' },
    { name: '一次性纸杯', cat: 'other', tip: '倒空后投入灰色桶', why: '内壁覆 PE 膜防漏，纸塑难以分离，普通纸厂不接收', myth: '纸杯不等于纸盒，多数城市按其他垃圾处理' },
    { name: '陶瓷碎片', cat: 'other', tip: '用纸包好、标注后投入灰色桶', why: '陶瓷烧成温度远高于玻璃，混入玻璃熔料会形成结石缺陷', myth: '碎陶瓷不可回收，也不要与碎玻璃混在一起' },
    { name: '陶瓷碗 / 砂锅', cat: 'other', tip: '破碎后包裹投放，完好的可先考虑捐赠', why: '材质与回收玻璃体系不兼容', myth: '「碗是瓷器不是玻璃」，不能因为看起来亮就投蓝桶' },
    { name: '玻璃杯 / 耐热玻璃', cat: 'other', tip: '破碎后包裹投放', why: '硼硅玻璃熔点与钠钙瓶罐玻璃不同，混入会影响熔制', myth: '并非所有玻璃都可回收；酒瓶可回收，玻璃杯、镜子、灯泡一般归其他或有害' },
    { name: '牙刷', cat: 'other', tip: '投入灰色桶', why: '刷柄、刷毛、橡胶握把多材质粘合，难以经济拆解', myth: '不是「塑料＝可回收」，复合小型制品通常按其他垃圾' },
    { name: '一次性餐具', cat: 'other', tip: '倒掉残渣后投入灰色桶', why: '多为受污染的复合材质，分选价值低', myth: '洗净的纯 PP 餐盒其实可投可回收物，未清洗、沾油严重的才归其他' },
    { name: '烟头', cat: 'other', tip: '完全熄灭后投入灰色桶', why: '滤嘴为醋酸纤维，难降解且含截留的焦油与重金属', myth: '烟头不属于有害垃圾（无单独危废处置要求），但也不属于可回收' },
    { name: '大骨棒 / 筒骨', cat: 'other', tip: '投入灰色桶', why: '质地坚硬、钙化致密，难以在厨余生化周期内降解，还会磨损破碎机刀具', myth: '不是「能吃的就是厨余」；大骨、贝壳、硬果壳是厨余垃圾最典型的排除项' },
    { name: '榴莲壳 / 椰子壳', cat: 'other', tip: '投入灰色桶，大块可先压减体积', why: '木质素含量高、外壳坚硬，堆肥周期内几乎不分解', myth: '虽然来自水果，但不属于易腐的厨余垃圾' },
    { name: '贝壳 / 螺壳', cat: 'other', tip: '投入灰色桶', why: '碳酸钙硬壳难腐蚀，会沉积在厌氧罐底部', myth: '海鲜残渣里的肉是厨余，壳是其他垃圾，投放时最好分开' },
    { name: '卫生巾 / 尿不湿', cat: 'other', tip: '包好、扎口后投入灰色桶', why: '由无纺布、绒毛浆与高吸水树脂复合，无法再生也不宜堆肥', myth: '不属于有害垃圾；但用过的应包好投放，避免污染其他可回收物' },
    { name: '口香糖', cat: 'other', tip: '用纸包好投入灰色桶', why: '胶基为不可降解高分子，易粘附设备与地面', myth: '不是厨余，也不要随手丢进绿化带或下水道' },
    { name: '铅笔', cat: 'other', tip: '投入灰色桶', why: '笔芯是石墨与黏土的混合物，不含金属铅', myth: '名字里带「铅」但不是有害垃圾，这是最经典的字面误判' },
    { name: '破损雨伞', cat: 'other', tip: '伞骨尖端用纸包好后投入灰色桶', why: '伞布、金属骨、塑料柄复合，拆解成本高', myth: '不是「有金属就可回收」，复合制品一般整体按其他垃圾' },
    { name: '创可贴 / 棉签', cat: 'other', tip: '包好后投入灰色桶', why: '使用后受污染且为多材质复合，不宜回收或堆肥', myth: '家用医疗用品（非药品、非锐器）通常按其他垃圾，不按有害垃圾' },
    { name: '猫砂 / 宠物粪便', cat: 'other', tip: '密封打包后投入灰色桶', why: '含病原风险与膨润土/硅胶，不能进入厨余堆肥系统', myth: '不是厨余，也不建议冲入马桶（易堵塞且影响污水厂）' },
    { name: '奶茶杯', cat: 'other', tip: '倒净残液、取出吸管与珍珠后，多数按灰色桶投放', why: '纸杯内壁覆膜、残留糖分与奶渍，回收前必须彻底清洗分离，实际回收率低', myth: '「纸杯＝可回收」不成立；若本地明确设了清洗后回收渠道，再按可回收投放' },
    { name: '一次性口罩', cat: 'other', tip: '剪断耳带、对折包好后投入灰色桶', why: '熔喷布与无纺布多层复合，使用后受污染，无再生价值且不宜堆肥', myth: '不属于有害垃圾；医疗场所使用过的才按医疗废物单独收运，日常家用按其他垃圾' }
  ];

  /* ===================== 2. 易错对照 ===================== */
  const TRAPS = [
    { item: '大骨棒 / 筒骨', guess: '厨余垃圾', truth: '其他垃圾', why: '钙化致密、坚硬难降解，会磨损厨余破碎机刀具；鱼刺、鸡骨这类小骨才是厨余' },
    { item: '榴莲壳 / 椰子壳', guess: '厨余垃圾', truth: '其他垃圾', why: '木质素高、外壳坚硬，堆肥周期内几乎不分解，虽是水果的一部分也不算易腐' },
    { item: '贝壳 / 螺壳', guess: '厨余垃圾', truth: '其他垃圾', why: '碳酸钙硬壳会沉积在厌氧罐底部；壳里的残肉才是厨余' },
    { item: '用过的纸巾', guess: '可回收物', truth: '其他垃圾', why: '纤维被污染且过短，无法再打浆；水溶性强还会连累整批废纸' },
    { item: '一次性纸杯 / 奶茶杯', guess: '可回收物', truth: '其他垃圾', why: '内壁 PE 覆膜导致纸塑难分离，加上残糖残奶，实际回收价值很低' },
    { item: '陶瓷碗 / 陶瓷碎片', guess: '可回收物', truth: '其他垃圾', why: '陶瓷烧成温度与玻璃不同，混入玻璃熔料会产生结石缺陷' },
    { item: '玻璃酒瓶 与 玻璃杯', guess: '都一样可回收', truth: '酒瓶可回收 / 玻璃杯其他', why: '钠钙瓶罐玻璃可反复熔融；硼硅耐热玻璃、镜子熔点不同，进不了同一条产线' },
    { item: '普通碱性干电池', guess: '有害垃圾', truth: '多数城市可投其他垃圾', why: '已基本实现无汞化；但充电电池、纽扣电池、锂电池仍必须按有害垃圾单独回收' },
    { item: '铅笔', guess: '有害垃圾', truth: '其他垃圾', why: '笔芯是石墨＋黏土，压根不含铅，纯粹被名字误导' },
    { item: '烟头', guess: '有害垃圾', truth: '其他垃圾', why: '滤嘴醋酸纤维难降解，但没有需要危废单独处置的毒性，按其他垃圾即可' },
    { item: '卫生巾 / 尿不湿', guess: '有害垃圾', truth: '其他垃圾', why: '无纺布＋高吸水树脂复合，无法再生、不宜堆肥，但不属于危废' },
    { item: '沾油的外卖餐盒', guess: '厨余垃圾', truth: '其他垃圾（洗净后可回收）', why: '餐盒是塑料不是食物残渣；清洗干净的纯 PP 盒可投蓝桶，油污严重的按其他' },
    { item: '盆栽落叶', guess: '其他垃圾', truth: '厨余垃圾', why: '植物残体易腐可堆肥；但花盆、塑料托盘不是厨余' },
    { item: '过期药品', guess: '其他垃圾', truth: '有害垃圾', why: '药物活性成分进入水体难被去除，需连原包装投红桶，绝不能冲下水道' },
    { item: '大件家具 / 床垫', guess: '直接塞蓝色桶', truth: '可回收但需预约收运', why: '材质可回收，体积却会卡住收运与分拣设备，必须走大件垃圾专门渠道' },
    { item: '旧衣物', guess: '一律可回收', truth: '洁净干燥才可回收', why: '完好可再穿、破损可开松再生；发霉或沾油污的已失去回用价值，应投其他垃圾' }
  ];

  /* ===================== 3. 分类小测验 ===================== */
  const QUIZ = [
    { q: '用过的纸巾应该投入哪一类？', o: ['可回收物', '厨余垃圾', '其他垃圾', '有害垃圾'], a: 2, why: '纤维已被污染且过短，无法再打浆再生；「纸＝可回收」是最常见的误判。' },
    { q: '吃完的筒骨 / 大骨棒属于？', o: ['厨余垃圾', '其他垃圾', '可回收物', '有害垃圾'], a: 1, why: '大骨坚硬难降解、会磨损破碎机；鱼刺和鸡骨这类小骨才属于厨余。' },
    { q: '废荧光灯管属于哪一类？', o: ['可回收物', '其他垃圾', '有害垃圾', '厨余垃圾'], a: 2, why: '灯管含微量汞蒸气，破碎后会挥发，需整根包好投红色桶。' },
    { q: '榴莲壳、椰子壳应该投？', o: ['厨余垃圾', '其他垃圾', '可回收物', '有害垃圾'], a: 1, why: '木质素高、外壳坚硬，堆肥周期内几乎不分解，不算易腐生物质。' },
    { q: '完整的玻璃酒瓶属于？', o: ['可回收物', '其他垃圾', '有害垃圾', '厨余垃圾'], a: 0, why: '钠钙瓶罐玻璃可反复熔融；但碎玻璃、玻璃杯、镜子一般不进这条产线。' },
    { q: '铅笔（笔芯为石墨）属于？', o: ['有害垃圾', '其他垃圾', '可回收物', '厨余垃圾'], a: 1, why: '笔芯是石墨与黏土，不含金属铅，名字唬人而已。' },
    { q: '带残液的覆膜奶茶杯，一般应投？', o: ['可回收物', '厨余垃圾', '其他垃圾', '有害垃圾'], a: 2, why: '内壁覆膜＋残糖残奶，纸塑难分离、回收价值低，多数城市按其他垃圾。' },
    { q: '装香蕉皮的塑料袋应如何处理？', o: ['一起投厨余', '单独投其他垃圾', '投可回收物', '投有害垃圾'], a: 1, why: '塑料袋不是厨余，混入会缠绕分拣设备，必须单独取出。' },
    { q: '过期药品的正确处理方式是？', o: ['冲入下水道', '连原包装投有害垃圾', '拆出药片投厨余', '随普通垃圾丢弃'], a: 1, why: '药物活性成分难被污水处理去除，需连包装整体投红桶。' },
    { q: '拆平、去胶带、干燥的快递纸箱属于？', o: ['其他垃圾', '厨余垃圾', '可回收物', '有害垃圾'], a: 2, why: '瓦楞纸纤维可多次打浆再生，是最典型的可回收物；但被油污浸透的除外。' },
    { q: '吃完的贝壳、螺壳属于？', o: ['厨余垃圾', '其他垃圾', '可回收物', '有害垃圾'], a: 1, why: '钙质硬壳难腐蚀、易沉积在厌氧罐底部；壳内残肉才是厨余。' },
    { q: '废旧手机最合适的去向是？', o: ['蓝色可回收桶', '正规电子废弃物回收点', '其他垃圾桶', '有害垃圾桶'], a: 1, why: '含可提取的稀贵金属与锂电池，应恢复出厂设置后交正规回收渠道。' }
  ];

  /* ===================== 4. 环保冷知识数字 ===================== */
  const FACTS = [
    { n: '450', u: '年', t: '塑料饮料瓶降解', d: '一个 PET 瓶在自然环境中完全降解约需数百年，回收再生是最现实的解法' },
    { n: '17', u: '棵', t: '1 吨废纸的价值', d: '回收 1 吨废纸约相当于保护十余棵成年树木，并节省大量制浆用水' },
    { n: '5', u: '%', t: '再生铝的能耗', d: '用废铝重熔的能耗约为从铝土矿制取原生铝的 5%，且铝可无限次循环' },
    { n: '60', u: '万升', t: '一节纽扣电池', d: '泄漏后可污染约 60 万升水，接近一个人一生的饮水量，务必单独回收' },
    { n: '30~50', u: '%', t: '厨余的重量占比', d: '厨余通常占城市生活垃圾重量的三到五成，单独收运能显著降低焚烧含水率' },
    { n: '0.06', u: 'kg', t: '一个塑料瓶的减排', d: '正确回收一个塑料饮料瓶约可减少 0.06 kg CO₂ 当量，正是本项目估算所用的量级' },
    { n: '24', u: '小时', t: '厨余开始腐败', d: '高温下厨余一天内即产生异味与渗滤液，及时破袋投放能改善收运环境' },
    { n: '1', u: '吨', t: '废塑料的石油账', d: '回收 1 吨废塑料可替代数吨石油当量的原生料，减少填埋与焚烧压力' }
  ];

  /* ===================== 5. 四步口诀与场景速查 ===================== */
  const RHYME = [
    { k: '①', t: '能卖钱吗', d: '纸、塑、金属、玻璃、织物，清洁干燥的 → 可回收物' },
    { k: '②', t: '有毒有害吗', d: '电池、灯管、药品、化学品、压力罐 → 有害垃圾' },
    { k: '③', t: '会烂吗', d: '易腐的动植物残渣、小骨、果皮 → 厨余垃圾' },
    { k: '④', t: '都不是', d: '受污染、复合材质、坚硬难腐的 → 其他垃圾' }
  ];
  const SCENES = [
    { name: '厨房', note: '最容易混进包装袋的地方', list: [['菜叶', 'kitchen'], ['鸡蛋壳', 'kitchen'], ['鱼刺', 'kitchen'], ['大骨棒', 'other'], ['贝壳', 'other'], ['保鲜膜', 'other'], ['玻璃酒瓶', 'recyclable'], ['食用油桶', 'recyclable']] },
    { name: '客厅', note: '注意复合材质与小型制品', list: [['快递纸箱', 'recyclable'], ['旧书报', 'recyclable'], ['用过的纸巾', 'other'], ['一次性纸杯', 'other'], ['破损雨伞', 'other'], ['烟头', 'other'], ['废旧电池', 'hazardous'], ['旧玩具', 'recyclable']] },
    { name: '书桌', note: '「带字带铅」的误判高发区', list: [['办公用纸', 'recyclable'], ['铅笔', 'other'], ['旧手机', 'recyclable'], ['充电电池', 'hazardous'], ['废灯管', 'hazardous'], ['订书钉', 'recyclable'], ['胶带', 'other'], ['计算器', 'recyclable']] },
    { name: '浴室', note: '瓶瓶罐罐先看残留物', list: [['洗发水瓶', 'recyclable'], ['按压泵头', 'other'], ['牙刷', 'other'], ['创可贴', 'other'], ['指甲油', 'hazardous'], ['染发剂', 'hazardous'], ['过期化妆品', 'hazardous'], ['空沐浴露瓶', 'recyclable']] },
    { name: '出门在外', note: '没有分类桶时先减量、再带回收', list: [['奶茶杯', 'other'], ['塑料吸管', 'other'], ['饮料瓶', 'recyclable'], ['易拉罐', 'recyclable'], ['果皮', 'kitchen'], ['口香糖', 'other'], ['传单', 'recyclable'], ['湿巾', 'other']] }
  ];

  /* ===================== 渲染：统计徽标 ===================== */
  function renderStats() {
    const box = $('cxStats');
    if (!box) return;
    const data = [
      [ENCYCLOPEDIA.length, '条生活垃圾分类知识'],
      [TRAPS.length, '组易错对照'],
      [QUIZ.length, '道互动测验'],
      [ENCYCLOPEDIA.length, '枚可收集图鉴'],
      [JOURNEYS.length, '段物品生命旅程'],
      [1, '份个人成长报告']
    ];
    box.innerHTML = data.map(function (d, i) {
      return '<div class="cx-stat' + (i === 5 ? ' cx-stat-note' : '') + '"><strong>' + d[0] + '</strong><span>' + esc(d[1]) + '</span></div>';
    }).join('');
  }

  /* ===================== 渲染：分类百科 ===================== */
  let cxFilter = 'all';
  let cxKeyword = '';

  function renderEncyclopedia() {
    const grid = $('cxGrid');
    const count = $('cxCount');
    if (!grid) return;
    const kw = cxKeyword.trim().toLowerCase();
    const list = ENCYCLOPEDIA.filter(function (it) {
      if (cxFilter !== 'all' && it.cat !== cxFilter) return false;
      if (!kw) return true;
      return (it.name + it.tip + it.why + it.myth + catName(it.cat)).toLowerCase().indexOf(kw) >= 0;
    });
    if (count) count.textContent = '共 ' + ENCYCLOPEDIA.length + ' 条，当前显示 ' + list.length + ' 条' + (kw ? '（关键词：' + cxKeyword.trim() + '）' : '');
    if (!list.length) {
      grid.innerHTML = '<div class="cx-empty">没有找到相关条目。换个关键词，或点上方「全部」重新查看。</div>';
      return;
    }
    grid.innerHTML = list.map(function (it) {
      return '<details class="cx-item" data-cx-name="' + esc(it.name) + '" style="' + catVars(it.cat) + '">' +
        '<summary>' +
          '<span class="cx-dot">' + SHORT[it.cat] + '</span>' +
          '<span class="cx-item-name">' + esc(it.name) + '</span>' +
          '<span class="cx-item-cat">' + esc(catName(it.cat)) + ' · ' + esc(catBadge(it.cat)) + '桶</span>' +
          '<span class="cx-item-arrow" aria-hidden="true">＋</span>' +
        '</summary>' +
        '<div class="cx-item-body">' +
          '<p><b>怎么投</b>' + esc(it.tip) + '</p>' +
          '<p><b>为什么</b>' + esc(it.why) + '</p>' +
          '<p><b>容易错</b>' + esc(it.myth) + '</p>' +
        '</div>' +
      '</details>';
    }).join('');
    /* 展开百科即解锁图鉴：让「阅读」变成可见的收集进度 */
    grid.querySelectorAll('.cx-item').forEach(function (d) {
      d.addEventListener('toggle', function () {
        if (!d.open) return;
        const name = d.getAttribute('data-cx-name');
        if (unlockItem(name, '百科阅读')) renderGallery();
      });
    });
  }

  function renderFilters() {
    const box = $('cxFilters');
    if (!box) return;
    const chips = [{ id: 'all', name: '全部' }].concat(ORDER.map(function (c) {
      return { id: c, name: catName(c) };
    }));
    box.innerHTML = chips.map(function (c) {
      const cls = 'cx-chip' + (cxFilter === c.id ? ' active' : '');
      const style = c.id === 'all' ? '' : ' style="' + catVars(c.id) + '"';
      return '<button class="' + cls + '" data-cx-filter="' + c.id + '"' + style + '>' + esc(c.name) + '</button>';
    }).join('');
    box.querySelectorAll('[data-cx-filter]').forEach(function (b) {
      b.addEventListener('click', function () {
        cxFilter = b.getAttribute('data-cx-filter');
        renderFilters();
        renderEncyclopedia();
      });
    });
  }

  /* ===================== 渲染：易错对照 ===================== */
  function renderTraps() {
    const box = $('cx-traps');
    if (!box) return;
    box.innerHTML = '<p class="cx-intro">这些物品最容易被分错。左边是大多数人的第一反应，右边是更准确的分法 —— 点开看看为什么。</p>' +
      '<div class="cx-trap-grid">' + TRAPS.map(function (t, i) {
        return '<div class="cx-trap">' +
          '<div class="cx-trap-head"><span class="cx-trap-no">' + String(i + 1).padStart(2, '0') + '</span><strong>' + esc(t.item) + '</strong></div>' +
          '<div class="cx-trap-arrow"><span class="cx-guess">' + esc(t.guess) + '</span><span class="cx-arrow">→</span><span class="cx-truth">' + esc(t.truth) + '</span></div>' +
          '<p>' + esc(t.why) + '</p>' +
        '</div>';
      }).join('') + '</div>';
  }

  /* ===================== 渲染：分类小测验 ===================== */
  let qIndex = 0, qScore = 0, qAnswered = false;

  function renderQuiz() {
    const box = $('cx-quiz');
    if (!box) return;
    if (qIndex >= QUIZ.length) {
      const level = qScore >= QUIZ.length - 1 ? '分类达人' : qScore >= QUIZ.length - 4 ? '发挥不错' : '再逛逛百科吧';
      box.innerHTML = '<div class="cx-quiz-done">' +
        '<div class="cx-quiz-score">' + qScore + '<span> / ' + QUIZ.length + '</span></div>' +
        '<h3>' + level + '</h3>' +
        '<p>答对 ' + qScore + ' 题，答错 ' + (QUIZ.length - qScore) + ' 题。错题大多集中在「大骨、硬壳、覆膜纸杯、复合材质」这几类，可以回「易错对照」再看一遍。</p>' +
        '<button class="btn btn-primary" id="cxQuizRestart">再测一次</button>' +
      '</div>';
      const r = $('cxQuizRestart');
      if (r) r.addEventListener('click', function () { qIndex = 0; qScore = 0; qAnswered = false; renderQuiz(); });
      return;
    }
    const item = QUIZ[qIndex];
    box.innerHTML = '<div class="cx-quiz-bar"><span>第 ' + (qIndex + 1) + ' / ' + QUIZ.length + ' 题</span><span>已得 ' + qScore + ' 分</span></div>' +
      '<div class="cx-quiz-progress"><i style="width:' + Math.round(qIndex / QUIZ.length * 100) + '%"></i></div>' +
      '<h3 class="cx-quiz-q">' + esc(item.q) + '</h3>' +
      '<div class="cx-quiz-options" id="cxQuizOptions">' + item.o.map(function (o, i) {
        return '<button class="cx-quiz-opt" data-cx-opt="' + i + '">' + esc(o) + '</button>';
      }).join('') + '</div>' +
      '<div class="cx-quiz-feedback" id="cxQuizFeedback" hidden></div>';
    box.querySelectorAll('[data-cx-opt]').forEach(function (b) {
      b.addEventListener('click', function () { answerQuiz(parseInt(b.getAttribute('data-cx-opt'), 10)); });
    });
  }

  function answerQuiz(pick) {
    if (qAnswered) return;
    qAnswered = true;
    const item = QUIZ[qIndex];
    const right = pick === item.a;
    if (right) {
      qScore += 1;
      const target = QUIZ_ITEMS[qIndex];
      if (target && unlockItem(target, '测验答对')) renderGallery();
    }
    const opts = document.querySelectorAll('#cxQuizOptions .cx-quiz-opt');
    opts.forEach(function (b, i) {
      if (i === item.a) b.classList.add('right');
      else if (i === pick) b.classList.add('wrong');
      b.disabled = true;
    });
    const fb = $('cxQuizFeedback');
    if (fb) {
      fb.hidden = false;
      fb.className = 'cx-quiz-feedback ' + (right ? 'ok' : 'bad');
      fb.innerHTML = '<strong>' + (right ? '答对了' : '答错了') + '</strong> ' + esc(item.why) +
        '<div class="cx-quiz-next"><button class="btn btn-primary" id="cxQuizNext">' +
        (qIndex + 1 >= QUIZ.length ? '查看成绩' : '下一题') + '</button></div>';
      const n = $('cxQuizNext');
      if (n) n.addEventListener('click', function () { qIndex += 1; qAnswered = false; renderQuiz(); });
    }
  }

  /* ===================== 渲染：环保冷知识 ===================== */
  function renderFacts() {
    const box = $('cx-facts');
    if (!box) return;
    box.innerHTML = '<p class="cx-intro">一些能让「为什么要分类」变得具体的数字。数值为常见科普口径的示意值，不同来源统计边界不同，不作核算依据。</p>' +
      '<div class="cx-fact-grid">' + FACTS.map(function (f) {
        return '<div class="cx-fact"><div class="cx-fact-num">' + esc(f.n) + '<span>' + esc(f.u) + '</span></div>' +
          '<strong>' + esc(f.t) + '</strong><p>' + esc(f.d) + '</p></div>';
      }).join('') + '</div>';
  }

  /* ===================== 渲染：场景速查 ===================== */
  function renderScenes() {
    const box = $('cx-scenes');
    if (!box) return;
    let html = '<h3 class="cx-sub-title">四步判断口诀</h3><div class="cx-rhyme">' + RHYME.map(function (r) {
      return '<div class="cx-rhyme-step"><span>' + esc(r.k) + '</span><strong>' + esc(r.t) + '</strong><p>' + esc(r.d) + '</p></div>';
    }).join('') + '</div>';
    html += '<h3 class="cx-sub-title">常见场景速查</h3><div class="cx-scene-grid">' + SCENES.map(function (s) {
      return '<div class="cx-scene"><div class="cx-scene-head"><strong>' + esc(s.name) + '</strong><span>' + esc(s.note) + '</span></div>' +
        '<div class="cx-scene-list">' + s.list.map(function (p) {
          return '<span class="cx-scene-tag" style="' + catVars(p[1]) + '" title="' + esc(catName(p[1])) + '">' +
            esc(p[0]) + '<i>' + SHORT[p[1]] + '</i></span>';
        }).join('') + '</div></div>';
    }).join('') + '</div>';
    box.innerHTML = html;
  }

  /* ===================== 6. 物品生命旅程数据（6 段，每段 5 步） ===================== */
  const JOURNEYS = [
    {
      id: 'bottle', name: '塑料饮料瓶', cat: 'recyclable',
      lead: '一只被正确投放的 PET 瓶，最终可能变成一件新衣服的纤维。',
      steps: [
        { t: '投入蓝色桶', d: '倒空残液、取下瓶盖、踩扁减容，避免残液污染同一批可回收物。' },
        { t: '收运与分拣', d: '按材质分选：PET 瓶身与 PP 瓶盖被分开，标签纸单独处理。' },
        { t: '清洗与破碎', d: '去除污渍与胶黏剂后，破碎成洁净的 PET 碎片。' },
        { t: '再生造粒 / 纺丝', d: '碎片熔融造粒，或进一步拉丝成为涤纶再生纤维。' },
        { t: '回到生活', d: '变成再生包装、涤纶面料、背包或填充棉，开启第二次生命。' }
      ],
      gain: '回收 1 个塑料饮料瓶约可减排 0.06 kg CO₂ 当量（本项目采用的科普示意值）。',
      wrong: '若混入其他垃圾，通常进入焚烧或填埋：材料无法回到生产循环，自然降解还可能持续数百年。'
    },
    {
      id: 'can', name: '易拉罐', cat: 'recyclable',
      lead: '铝几乎可以无限次重熔，而再生铝的能耗只有原生铝的约 5%。',
      steps: [
        { t: '投入蓝色桶', d: '倒空饮料、简单沥干、压扁减容后投放。' },
        { t: '磁选与涡电流分选', d: '铁罐被磁选吸出，铝罐由涡电流分选设备分离。' },
        { t: '脱漆与重熔', d: '去除表面涂层与油墨后，送入熔炉重熔成铝液。' },
        { t: '铸成铝锭', d: '铝液浇铸成锭，成分与新铝几乎没有差别。' },
        { t: '变成新易拉罐', d: '轧制成薄板、冲压成型，重新回到货架上。' }
      ],
      gain: '用废铝重熔的能耗约为从铝土矿制取原生铝的 5%，且铝可无限次循环使用。',
      wrong: '若被填埋，铝罐需要上百年才降解，同时浪费了本可反复利用的高品质金属。'
    },
    {
      id: 'paper', name: '快递纸箱', cat: 'recyclable',
      lead: '瓦楞纸的纤维可以多次打浆再生，前提是别被油污毁掉。',
      steps: [
        { t: '投入蓝色桶', d: '拆平、去掉胶带与面单，叠放整齐，保持干燥。' },
        { t: '打包与运输', d: '压缩打包后送造纸厂，与报纸、办公纸分级堆放。' },
        { t: '碎浆与除杂', d: '加水碎解成纸浆，筛除塑料膜、订书钉与胶带残渣。' },
        { t: '脱墨与抄纸', d: '浮选脱墨、漂白后，在网部重新抄造成纸幅。' },
        { t: '变成新纸箱', d: '复瓦、模切、印刷，成为下一个包裹的外箱。' }
      ],
      gain: '回收 1 吨废纸约相当于保护十余棵成年树木，并显著节省制浆用水。',
      wrong: '被油污或汤汁浸透的纸箱纤维已受污染，只能按其他垃圾处理，白白损失一次再生机会。'
    },
    {
      id: 'peel', name: '香蕉皮', cat: 'kitchen',
      lead: '厨余不是「垃圾」，而是可以变成沼气和有机肥的生物质资源。',
      steps: [
        { t: '投入绿色桶', d: '去掉外面套的塑料袋，沥干水分后投放。' },
        { t: '破袋与除杂', d: '收运后破袋，筛出误混入的塑料袋、餐具与瓶盖。' },
        { t: '厌氧发酵', d: '在密闭罐中由微生物分解，产生以甲烷为主的沼气。' },
        { t: '沼气利用', d: '沼气可发电或供热，并入厂区能源系统。' },
        { t: '沼渣堆肥', d: '剩余物经好氧堆肥成为有机肥，回到土壤与农田。' }
      ],
      gain: '厨余单独收运能降低焚烧含水率、减少渗滤液，并把有机质转化为能源与肥料。',
      wrong: '若混进塑料袋或混入其他垃圾，会缠绕分拣设备、降低堆肥品质，整批料可能被拒收。'
    },
    {
      id: 'battery', name: '废电池', cat: 'hazardous',
      lead: '有害垃圾不是为了「扔掉」，而是为了让危险成分走专门的处理线。',
      steps: [
        { t: '投入红色桶', d: '保持完整、贴住电极，投入有害垃圾桶或专用回收箱。' },
        { t: '分类与安全暂存', d: '按锂电池、镍氢、纽扣电池等分类，防短路、防挤压。' },
        { t: '放电与拆解', d: '在受控环境下放电、拆解，避免起火与电解液泄漏。' },
        { t: '湿法 / 火法冶金', d: '提取镍、钴、锂、锰等有价金属，净化电解液。' },
        { t: '回到电池材料', d: '回收金属重新制备正极材料，进入新电池的生产。' }
      ],
      gain: '1 节纽扣电池泄漏可污染约 60 万升水，单独回收是阻断重金属进入环境的关键一步。',
      wrong: '若随普通垃圾填埋，重金属会随渗滤液进入土壤与地下水；破损锂电池还有热失控起火风险。'
    },
    {
      id: 'cup', name: '奶茶杯', cat: 'other',
      lead: '一个反面案例：为什么「看起来像纸」的杯子，多数只能投灰色桶。',
      steps: [
        { t: '倒净残液', d: '取出吸管与珍珠，尽量沥干，避免污染其他垃圾。' },
        { t: '覆膜难分离', d: '杯内壁 PE 淋膜让纸与塑紧紧贴合，普通纸厂无法直接打浆。' },
        { t: '回收价值低', d: '残糖、奶渍与复合材质叠加，清洗分离的成本高于材料价值。' },
        { t: '按其他垃圾收运', d: '多数城市按灰色桶投放，进入焚烧或填埋系统。' },
        { t: '资源到此为止', d: '纸纤维与塑料膜都没能回到各自的循环，一次性生命周期结束。' }
      ],
      gain: '若本地明确设了「清洗后回收」渠道，洗干净再投可回收物，才是更好的结局。',
      wrong: '把它当可回收物直接投蓝桶，反而会污染整批废纸；带残液时污染更严重。自带杯是最有效的减量方式。'
    }
  ];

  /* ===================== 7. 垃圾图鉴 ===================== */
  let gxFilter = 'all';

  function openInEncyclopedia(name, expand) {
    cxFilter = 'all';
    cxKeyword = name;
    const s = $('cxSearch');
    if (s) s.value = name;
    renderFilters();
    renderEncyclopedia();
    switchTab('encyclopedia');
    if (expand) {
      document.querySelectorAll('#cxGrid .cx-item').forEach(function (d) {
        if (d.getAttribute('data-cx-name') === name) d.open = true;
      });
    } else {
      const c = $('cxCount');
      if (c) c.textContent = '已定位到「' + name + '」，点开这条百科即可点亮图鉴。';
    }
    const sec = $('cxSection');
    if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderGallery() {
    const box = $('cx-gallery');
    if (!box) return;
    const total = ENCYCLOPEDIA.length;
    const got = ENCYCLOPEDIA.filter(function (it) { return !!unlocked[it.name]; }).length;
    const pct = Math.round(got / total * 100);
    const shown = ENCYCLOPEDIA.filter(function (it) {
      const has = !!unlocked[it.name];
      const rk = rarityOf(it.name).key;
      if (gxFilter === 'got') return has;
      if (gxFilter === 'todo') return !has;
      if (gxFilter === 'special') return rk !== 'common';
      return true;
    });
    const chips = [
      { id: 'all', name: '全部 ' + total },
      { id: 'got', name: '已点亮 ' + got },
      { id: 'todo', name: '待收集 ' + (total - got) },
      { id: 'special', name: '易错 / 冷门' }
    ];
    let html = '<div class="gx-summary">' +
      '<div class="gx-summary-main"><span class="gx-summary-kicker">我的垃圾图鉴</span>' +
      '<div class="gx-summary-num">' + got + '<span> / ' + total + '</span></div>' +
      '<strong>' + titleOf(got) + '</strong></div>' +
      '<div class="gx-summary-side">' +
        '<div class="gx-progress"><i style="width:' + pct + '%"></i></div>' +
        '<p>已收集 ' + pct + '%　·　还差 ' + (total - got) + ' 枚集齐图鉴</p>' +
        '<p class="tiny">点开百科条目、答对测验、或完成一次识别 / 查询，都会点亮对应图鉴。</p>' +
      '</div></div>' +
      '<div class="gx-toolbar"><div class="cx-filters">' + chips.map(function (c) {
        return '<button class="cx-chip' + (gxFilter === c.id ? ' active' : '') +
          '" data-gx-filter="' + c.id + '">' + esc(c.name) + '</button>';
      }).join('') + '</div><button class="btn btn-small" id="gxReset">重置收集进度</button></div>' +
      '<div class="gx-grid">' + shown.map(function (it) {
        const u = unlocked[it.name];
        const rk = rarityOf(it.name);
        if (!u) {
          return '<button class="gx-card todo" data-gx-item="' + esc(it.name) + '">' +
            '<span class="gx-card-top"><span class="gx-rarity ' + rk.key + '">' + rk.label + '</span><span class="gx-lock">?</span></span>' +
            '<span class="gx-card-icon">?</span>' +
            '<strong>尚未发现</strong>' +
            '<span class="gx-card-cat">' + esc(catName(it.cat)) + ' · ' + esc(catBadge(it.cat)) + '桶</span>' +
            '<span class="gx-card-meta">点我去百科，展开即点亮</span></button>';
        }
        const d = new Date(u.ts);
        const stamp = (d.getMonth() + 1) + '/' + d.getDate();
        return '<button class="gx-card got" data-gx-item="' + esc(it.name) + '" style="' + catVars(it.cat) + '">' +
          '<span class="gx-card-top"><span class="gx-rarity ' + rk.key + '">' + rk.label + '</span><span class="gx-check">✓</span></span>' +
          '<span class="gx-card-icon">' + SHORT[it.cat] + '</span>' +
          '<strong>' + esc(it.name) + '</strong>' +
          '<span class="gx-card-cat">' + esc(catName(it.cat)) + ' · ' + esc(catBadge(it.cat)) + '桶</span>' +
          '<span class="gx-card-meta">' + stamp + ' · ' + esc(u.via || '探索发现') + '</span></button>';
      }).join('') + '</div>' +
      (shown.length ? '' : '<div class="cx-empty">这个筛选下暂时没有条目，换个条件看看。</div>') +
      '<p class="tiny">图鉴进度只保存在本机浏览器，清除站点数据或更换设备会丢失；重置后保留 3 枚初始伙伴。</p>';

    box.innerHTML = html;
    box.querySelectorAll('[data-gx-filter]').forEach(function (b) {
      b.addEventListener('click', function () { gxFilter = b.getAttribute('data-gx-filter'); renderGallery(); });
    });
    box.querySelectorAll('[data-gx-item]').forEach(function (b) {
      b.addEventListener('click', function () {
        openInEncyclopedia(b.getAttribute('data-gx-item'), b.classList.contains('got'));
      });
    });
    const reset = $('gxReset');
    if (reset) reset.addEventListener('click', function () {
      if (!window.confirm('确定清空图鉴收集进度吗？此操作不可撤销，将只保留 3 枚初始伙伴。')) return;
      unlocked = {};
      ensureStarters();
      renderGallery();
    });
  }

  /* ===================== 8. 物品生命旅程交互 ===================== */
  let jnIndex = 0, jnStep = 0, jnTimer = null;

  function stopJourney() {
    if (jnTimer) { clearInterval(jnTimer); jnTimer = null; }
  }

  function renderJourney() {
    const box = $('cx-journey');
    if (!box) return;
    stopJourney();
    const j = JOURNEYS[jnIndex];
    box.innerHTML = '<p class="cx-intro">选一件物品，跟着它走完从投放到再生的全过程。点击节点可跳步，也可以让它自动播放。</p>' +
      '<div class="jn-picker">' + JOURNEYS.map(function (x, i) {
        return '<button class="jn-chip' + (i === jnIndex ? ' active' : '') + '" data-jn-pick="' + i + '" style="' + catVars(x.cat) + '">' +
          '<i>' + SHORT[x.cat] + '</i>' + esc(x.name) + '</button>';
      }).join('') + '</div>' +
      '<div class="jn-stage" id="jnStage">' +
        '<div class="jn-head"><div><span class="jn-badge" style="' + catVars(j.cat) + '">' + esc(catName(j.cat)) + ' · ' + esc(catBadge(j.cat)) + '桶</span>' +
        '<h3>' + esc(j.name) + ' 的生命旅程</h3></div><span class="jn-count">共 ' + j.steps.length + ' 步</span></div>' +
        '<p class="jn-lead">' + esc(j.lead) + '</p>' +
        '<div class="jn-progress"><i id="jnProgressBar"></i></div>' +
        '<div class="jn-track" id="jnTrack">' + j.steps.map(function (s, i) {
          return '<button class="jn-node" data-jn-step="' + i + '"><i>' + (i + 1) + '</i><span>' + esc(s.t) + '</span></button>';
        }).join('') + '</div>' +
        '<div class="jn-detail" id="jnDetail"></div>' +
        '<div class="jn-nav"><button class="btn btn-small" id="jnPrev">上一步</button>' +
        '<button class="btn btn-small" id="jnAuto">自动播放</button>' +
        '<button class="btn btn-primary btn-small" id="jnNext">下一步</button></div>' +
      '</div>' +
      '<div class="jn-outcomes">' +
        '<div class="jn-outcome good"><strong>正确投放的收益</strong><p>' + esc(j.gain) + '</p></div>' +
        '<div class="jn-outcome bad"><strong>投错了会怎样</strong><p>' + esc(j.wrong) + '</p></div>' +
      '</div>';

    box.querySelectorAll('[data-jn-pick]').forEach(function (b) {
      b.addEventListener('click', function () {
        jnIndex = parseInt(b.getAttribute('data-jn-pick'), 10);
        jnStep = 0;
        renderJourney();
      });
    });
    box.querySelectorAll('[data-jn-step]').forEach(function (b) {
      b.addEventListener('click', function () {
        stopJourney();
        jnStep = parseInt(b.getAttribute('data-jn-step'), 10);
        updateJourney();
      });
    });
    const prev = $('jnPrev'), next = $('jnNext'), auto = $('jnAuto');
    if (prev) prev.addEventListener('click', function () {
      stopJourney(); if (jnStep > 0) jnStep -= 1; updateJourney();
    });
    if (next) next.addEventListener('click', function () {
      stopJourney();
      const j2 = JOURNEYS[jnIndex];
      jnStep = jnStep >= j2.steps.length - 1 ? 0 : jnStep + 1;
      updateJourney();
    });
    if (auto) auto.addEventListener('click', function () {
      if (jnTimer) { stopJourney(); updateJourney(); return; }
      const j2 = JOURNEYS[jnIndex];
      if (jnStep >= j2.steps.length - 1) jnStep = 0;
      jnTimer = setInterval(function () {
        if (jnStep >= j2.steps.length - 1) { stopJourney(); updateJourney(); return; }
        jnStep += 1; updateJourney();
      }, 1100);
      updateJourney();
    });
    updateJourney();
  }

  function updateJourney() {
    const j = JOURNEYS[jnIndex];
    const s = j.steps[jnStep];
    const detail = $('jnDetail');
    if (detail) {
      detail.innerHTML = '<span class="jn-step-no">' + String(jnStep + 1).padStart(2, '0') + '</span>' +
        '<div><span class="jn-step-count">第 ' + (jnStep + 1) + ' / ' + j.steps.length + ' 步</span>' +
        '<h4>' + esc(s.t) + '</h4><p>' + esc(s.d) + '</p></div>';
    }
    document.querySelectorAll('#jnTrack .jn-node').forEach(function (n, i) {
      n.classList.toggle('active', i === jnStep);
      n.classList.toggle('done', i < jnStep);
    });
    const bar = $('jnProgressBar');
    if (bar) bar.style.width = Math.round((jnStep + 1) / j.steps.length * 100) + '%';
    const prev = $('jnPrev'), next = $('jnNext'), auto = $('jnAuto');
    if (prev) prev.disabled = jnStep === 0;
    if (next) next.textContent = jnStep >= j.steps.length - 1 ? '再走一遍' : '下一步';
    if (auto) auto.textContent = jnTimer ? '暂停播放' : '自动播放';
  }

  /* ===================== 9. 我的分类成长报告 ===================== */
  function growthLevel(n) {
    if (n >= 30) return '分类达人';
    if (n >= 15) return '环保行动派';
    if (n >= 5) return '绿色观察员';
    if (n >= 1) return '分类新芽';
    return '环保新芽';
  }

  function growthSummary() {
    const records = readJSON('eco.records.v1', []);
    const list = Array.isArray(records) ? records : [];
    const ITEMS = (window.ECO_DATA && window.ECO_DATA.ITEMS) || {};
    let co2 = 0, confSum = 0, confN = 0, fixed = 0;
    const catCount = { recyclable: 0, hazardous: 0, kitchen: 0, other: 0 };
    const confused = {};
    list.forEach(function (r) {
      if (!r) return;
      if (catCount[r.cat] !== undefined) catCount[r.cat] += 1;
      const it = ITEMS[r.item];
      if (it && typeof it.co2 === 'number') co2 += it.co2;
      if (typeof r.conf === 'number') { confSum += r.conf; confN += 1; }
      if (r.fixed) { fixed += 1; confused[r.item] = (confused[r.item] || 0) + 1; }
    });
    const topConfused = Object.keys(confused).sort(function (a, b) { return confused[b] - confused[a]; }).slice(0, 3);
    const now = new Date(); now.setHours(0, 0, 0, 0);
    const days = [];
    for (let i = 6; i >= 0; i -= 1) {
      const day = new Date(now.getTime() - i * 86400000);
      days.push({ label: (day.getMonth() + 1) + '/' + day.getDate(), from: day.getTime(), n: 0 });
    }
    list.forEach(function (r) {
      if (!r || typeof r.ts !== 'number') return;
      for (let i = 0; i < days.length; i += 1) {
        if (r.ts >= days[i].from && r.ts < days[i].from + 86400000) { days[i].n += 1; break; }
      }
    });
    return {
      total: list.length, fixed: fixed, avgConf: confN ? confSum / confN : null,
      co2: co2, catCount: catCount, topConfused: topConfused,
      confusedMap: confused, days: days, maxDay: Math.max.apply(null, days.map(function (d) { return d.n; }).concat([1]))
    };
  }

  function growthText(s) {
    const lines = [
      '【绿投 · 我的分类成长报告】',
      '等级：' + growthLevel(s.total),
      '累计识别 / 查询：' + s.total + ' 次',
      '人工纠错：' + s.fixed + ' 次',
      '平均置信度：' + (s.avgConf === null ? '—' : Math.round(s.avgConf * 100) + '%'),
      '估算减排：' + s.co2.toFixed(2) + ' kg CO₂（约等于正确回收 ' + Math.round(s.co2 / 0.06) + ' 个塑料饮料瓶）',
      '四分类占比：' + ORDER.map(function (c) { return catName(c) + ' ' + s.catCount[c]; }).join(' / '),
      s.topConfused.length ? '最常纠正：' + s.topConfused.join('、') : '最常纠正：暂无纠错记录',
      '数据仅保存在本机浏览器，未上传任何服务器；减排为科普示意值，不作核算依据。'
    ];
    return lines.join('\n');
  }

  function flashBtn(id, text) {
    const b = $(id);
    if (!b) return;
    const old = b.getAttribute('data-gr-label') || b.textContent;
    b.setAttribute('data-gr-label', old);
    b.textContent = text;
    setTimeout(function () { b.textContent = old; }, 1800);
  }

  function copyGrowthText(s) {
    const text = growthText(s);
    function fallback() {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed'; ta.style.left = '-9999px';
        document.body.appendChild(ta); ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch (e) { return false; }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        function () { flashBtn('grCopy', '已复制 ✓'); },
        function () { flashBtn('grCopy', fallback() ? '已复制 ✓' : '复制失败，请手动选择'); }
      );
    } else {
      flashBtn('grCopy', fallback() ? '已复制 ✓' : '复制失败，请手动选择');
    }
  }

  function renderGrowth() {
    const box = $('growthBody');
    if (!box) return;
    const s = growthSummary();
    if (!s.total) {
      box.innerHTML = '<div class="gr-empty">' +
        '<div class="gr-empty-leaf" aria-hidden="true"><svg viewBox="0 0 64 64"><path d="M10 54C10 28 26 10 58 10c0 30-16 46-42 46-4 0-6-2-6-6Z" fill="#2e9e63" fill-opacity=".18"/><path d="M10 54C22 38 34 26 52 16" stroke="#1b7b47" stroke-width="3" fill="none" stroke-linecap="round"/></svg></div>' +
        '<h3>你的成长报告还是一张白纸</h3>' +
        '<p>完成一次识别、手动查询或演示样例，这里就会根据你的本机记录生成专属报告：等级、分类习惯、常混淆物品与环保等效。</p>' +
        '<div class="gr-empty-actions"><button class="btn btn-primary" id="grGoQuery">去做一次手动查询</button>' +
        '<button class="btn" id="grGoQuiz">先玩分类小测验</button></div>' +
        '<p class="tiny">报告只读本机 localStorage，不会上传任何数据，也不会编造不存在的记录。</p></div>';
      const q = $('grGoQuery'), z = $('grGoQuiz');
      if (q) q.addEventListener('click', function () {
        const t = document.querySelector('[data-tab="manual"]');
        if (t) t.click();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
      if (z) z.addEventListener('click', function () {
        switchTab('quiz');
        const sec = $('cxSection');
        if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      return;
    }

    const bottles = Math.round(s.co2 / 0.06);
    const advice = s.topConfused.length
      ? '你最常纠正的是「' + s.topConfused[0] + '」。建议去「分类百科」展开它，把「为什么这么分」读一遍 —— 这正是图鉴点亮最快的方式。'
      : (s.total < 5
        ? '记录还不多。试着覆盖四种不同类别的物品，报告里的占比与活跃度会更完整。'
        : '最近没有重复纠错，分类习惯比较稳定。可以挑战「分类小测验」或集齐易错图鉴，继续进阶。');

    box.innerHTML = '<div class="gr-hero">' +
        '<div><span class="gr-level">当前等级 · ' + growthLevel(s.total) + '</span>' +
        '<h3>你的分类成长报告</h3>' +
        '<p>基于本机 ' + s.total + ' 条识别 / 查询记录（含演示样例）实时生成，数据只保存在这台电脑。</p></div>' +
        '<div class="gr-hero-mark" aria-hidden="true">' + growthLevel(s.total).slice(0, 2) + '</div>' +
      '</div>' +
      '<div class="gr-metrics">' +
        '<div class="gr-metric"><span>累计分类</span><strong>' + s.total + '</strong><em>次</em></div>' +
        '<div class="gr-metric"><span>人工纠错</span><strong>' + s.fixed + '</strong><em>次</em></div>' +
        '<div class="gr-metric"><span>平均置信度</span><strong>' + (s.avgConf === null ? '—' : Math.round(s.avgConf * 100) + '%') + '</strong><em></em></div>' +
        '<div class="gr-metric"><span>估算减排</span><strong>' + s.co2.toFixed(2) + '</strong><em>kg CO₂</em></div>' +
      '</div>' +
      '<div class="gr-grid">' +
        '<div class="gr-panel"><h3>四分类占比</h3>' + ORDER.map(function (c) {
          const n = s.catCount[c], p = Math.round(n / s.total * 100);
          return '<div class="gr-bar-row" style="' + catVars(c) + '"><span class="gr-bar-label">' + esc(catName(c)) + '</span>' +
            '<span class="gr-bar"><i style="width:' + p + '%"></i></span><b>' + n + ' · ' + p + '%</b></div>';
        }).join('') + '</div>' +
        '<div class="gr-panel"><h3>近 7 天活跃度</h3><div class="gr-week">' + s.days.map(function (d) {
          const h = Math.round(d.n / s.maxDay * 100);
          return '<div class="gr-week-col"><span class="gr-week-num">' + (d.n || '') + '</span>' +
            '<span class="gr-week-bar"><i style="height:' + (d.n ? Math.max(h, 8) : 0) + '%"></i></span>' +
            '<span class="gr-week-label">' + esc(d.label) + '</span></div>';
        }).join('') + '</div></div>' +
      '</div>' +
      '<div class="gr-grid">' +
        '<div class="gr-panel"><h3>最容易认错的物品</h3>' + (s.topConfused.length
          ? '<div class="gr-confused">' + s.topConfused.map(function (n, i) {
              return '<div><span class="gr-rank">' + (i + 1) + '</span><strong>' + esc(n) + '</strong><span>纠正 ' + s.confusedMap[n] + ' 次</span></div>';
            }).join('') + '</div>'
          : '<p class="cx-intro">还没有人工纠错记录。纠错是作品从你的判断中学习的方式，也是报告里最真实的信号。</p>') + '</div>' +
        '<div class="gr-panel"><h3>环保等效与建议</h3>' +
          '<div class="gr-equiv"><strong>' + bottles + '</strong><span>个塑料饮料瓶</span>' +
          '<p>按本项目 0.06 kg CO₂ / 瓶的科普口径折算，累计减排约相当于正确回收这么多个瓶子。</p></div>' +
          '<div class="gr-advice"><strong>给你的一条建议</strong><p>' + esc(advice) + '</p></div>' +
        '</div>' +
      '</div>' +
      '<div class="gr-actions"><button class="btn btn-small" id="grCopy">复制报告摘要</button>' +
      '<button class="btn btn-small" id="grRefresh">刷新报告</button>' +
      '<span class="tiny">完成新的识别或纠错后点「刷新报告」即可更新；切换回页面时也会自动刷新。</span></div>';

    const cp = $('grCopy'), rf = $('grRefresh');
    if (cp) cp.addEventListener('click', function () { copyGrowthText(s); });
    if (rf) rf.addEventListener('click', function () { renderGrowth(); flashBtn('grRefresh', '已刷新 ✓'); });
  }

  /* ===================== 标签页切换 ===================== */
  const PANELS = ['encyclopedia', 'gallery', 'journey', 'traps', 'quiz', 'facts', 'scenes'];

  function switchTab(name) {
    if (PANELS.indexOf(name) < 0) return;
    /* 离开旅程标签时停掉自动播放，并同步按钮文字，避免显示「暂停」却没在播 */
    stopJourney();
    if (typeof updateJourney === 'function' && $('jnAuto')) updateJourney();
    document.querySelectorAll('[data-cx-tab]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-cx-tab') === name);
      b.setAttribute('aria-selected', b.getAttribute('data-cx-tab') === name ? 'true' : 'false');
    });
    PANELS.forEach(function (p) {
      const el = $('cx-' + p);
      if (el) el.hidden = (p !== name);
    });
  }

  function bindTabs() {
    document.querySelectorAll('[data-cx-tab]').forEach(function (b) {
      b.addEventListener('click', function () { switchTab(b.getAttribute('data-cx-tab')); });
    });
    /* 速览条的快捷入口：切到对应标签页并滚动到知识馆 */
    document.querySelectorAll('[data-cx-jump]').forEach(function (a) {
      a.addEventListener('click', function () {
        switchTab(a.getAttribute('data-cx-jump'));
      });
    });
  }

  function bindSearch() {
    const s = $('cxSearch');
    if (!s) return;
    s.addEventListener('input', function () { cxKeyword = s.value; renderEncyclopedia(); });
  }

  /* ===================== 初始化 ===================== */
  function init() {
    if (!$('cxSection')) return;   /* 容器不存在时静默跳过，绝不抛错影响主逻辑 */
    try {
      ensureStarters();
      syncGalleryFromRecords();
      renderStats();
      renderFilters();
      renderEncyclopedia();
      renderTraps();
      renderQuiz();
      renderFacts();
      renderScenes();
      renderGallery();
      renderJourney();
      renderGrowth();
      bindTabs();
      bindSearch();
      switchTab('encyclopedia');
      /* 用户完成识别后切回页面，成长报告自动读到最新记录 */
      window.addEventListener('focus', function () { renderGrowth(); });
    } catch (e) {
      /* 内容模块出问题也不应拖垮整页：仅在本区块内提示 */
      const box = $('cxSection');
      if (box) {
        const p = document.createElement('p');
        p.className = 'cx-empty';
        p.textContent = '知识馆内容加载失败，但识别与统计功能不受影响。';
        box.appendChild(p);
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  return {
    counts: {
      encyclopedia: ENCYCLOPEDIA.length, traps: TRAPS.length,
      quiz: QUIZ.length, facts: FACTS.length, scenes: SCENES.length,
      journeys: JOURNEYS.length, gallery: ENCYCLOPEDIA.length
    },
    switchTab: switchTab,
    renderGallery: renderGallery,
    renderGrowth: renderGrowth
  };
})();
