import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const bgCode = fs.readFileSync(path.join(rootDir, 'background.js'), 'utf8');

// Minimal Chrome MV3 mock sandbox to load background.js pure functions
const sandbox = {
  console,
  TextEncoder,
  TextDecoder,
  Blob,
  FormData: class {},
  URL,
  btoa: (str) => Buffer.from(str, 'binary').toString('base64'),
  atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
  crypto: {
    subtle: crypto.webcrypto.subtle,
  },
  setTimeout,
  clearTimeout,
  chrome: {
    runtime: {
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} },
      onMessage: { addListener: () => {} },
    },
    alarms: {
      clear: async () => {},
      create: async () => {},
      onAlarm: { addListener: () => {} },
    },
    storage: {
      local: {
        get: async () => ({}),
        set: async () => {},
      },
    },
    tabs: {
      query: async () => [],
      create: async () => ({ id: 1 }),
      remove: async () => {},
      onUpdated: { addListener: () => {}, removeListener: () => {} },
    },
    scripting: {
      executeScript: async () => [{ result: [] }],
    },
  },
};

vm.createContext(sandbox);
vm.runInContext(bgCode + '\n;this.__DEFAULT_RULES__ = DEFAULT_NATIONAL_RULES;', sandbox);

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`✓ ${name}`);
  passed += 1;
}

await test('inferProvinceFromText: 识别门店名中的省份与直辖市', () => {
  assert.equal(sandbox.inferProvinceFromText('260274夸父炸串（北京朝阳大悦城店）'), '北京');
  assert.equal(sandbox.inferProvinceFromText('7887夸父炸串（上海浦东新达汇三林店）'), '上海');
  assert.equal(sandbox.inferProvinceFromText('260252夸父炸串（山东青岛黄岛家佳源店）'), '山东');
});

await test('inferProvinceFromText: 仅含地级市时自动映射到省份', () => {
  assert.equal(sandbox.inferProvinceFromText('夸父炸串（苏州工业园区店）'), '江苏');
  assert.equal(sandbox.inferProvinceFromText('夸父炸串（深圳市南山海岸城店）'), '广东');
  assert.equal(sandbox.inferProvinceFromText('夸父炸串（义乌万达店）'), '浙江');
  assert.equal(sandbox.inferProvinceFromText('夸父炸串（哈尔滨中央大街店）'), '黑龙江');
});

await test('matchRuleProvince: 单省、多省合并与全国全量匹配', () => {
  const itemGD = { province: '未知省份', city: '', shopName: '夸父炸串（深圳南山店）' };
  const itemFJ = { province: '福建', city: '厦门', shopName: '夸父炸串（厦门SM店）' };
  const itemBJ = { province: '北京', city: '北京', shopName: '夸父炸串（北京西单店）' };

  assert.equal(sandbox.matchRuleProvince(itemGD, '广东,福建'), true);
  assert.equal(sandbox.matchRuleProvince(itemFJ, '广东,福建'), true);
  assert.equal(sandbox.matchRuleProvince(itemBJ, '广东,福建'), false);
  assert.equal(sandbox.matchRuleProvince(itemBJ, ''), true);
});

await test('buildDetailCardsWithTable: 43条短差评动态装入1张卡片且不超过28KB', () => {
  const items = Array.from({ length: 43 }, (_, i) => ({
    province: '北京',
    city: '北京',
    shopName: `2600${i}夸父炸串（北京测试店）`,
    platform: '美团外卖',
    score: (i % 3) + 1,
    content: '包装漏汤，炸串有点凉',
  }));
  const rule = { name: '北京分公司', province: '北京', maxScore: 3 };
  const cards = sandbox.buildDetailCardsWithTable(rule, '2026-12-13', items);
  assert.equal(cards.length, 1);
  const bytes = new TextEncoder().encode(JSON.stringify(cards[0])).length;
  assert.ok(bytes <= 28000, `Expected <= 28000 bytes, got ${bytes}`);
});

await test('buildDetailCardsWithTable: 80条长文本差评自动拆卡且每卡均不超过28KB', () => {
  const longText = '味道偏咸而且配送时间太长了，拿到手的时候已经完全凉透了，包装袋也有点破损漏油，希望门店能加强出餐打包检查。'.repeat(2);
  const items = Array.from({ length: 80 }, (_, i) => ({
    province: '上海',
    city: '上海',
    shopName: `2611${i}夸父炸串（上海长宁龙之梦店）`,
    platform: '淘宝闪购',
    score: 1,
    content: longText,
  }));
  const rule = { name: '上海分公司', province: '上海', maxScore: 3 };
  const cards = sandbox.buildDetailCardsWithTable(rule, '2026-12-13', items);
  assert.ok(cards.length >= 2, `Expected >= 2 cards for 80 long items, got ${cards.length}`);
  for (const c of cards) {
    const bytes = new TextEncoder().encode(JSON.stringify(c)).length;
    assert.ok(bytes <= 28000, `Card exceeded 28000 bytes: ${bytes}`);
  }
});

await test('buildCsvString: 包含 UTF-8 BOM 且正确转义引号与换行', () => {
  const csv = sandbox.buildCsvString('2026-12-13', [
    {
      commentTime: '2026-12-13 18:20:00',
      platform: '美团外卖',
      province: '上海',
      city: '上海',
      shopName: '测试"门店",A',
      poiId: '12345',
      score: 1,
      content: '第一行\n第二行',
    },
  ]);
  assert.ok(csv.startsWith('\uFEFF'), 'Missing UTF-8 BOM');
  assert.ok(csv.includes('"测试""门店"",A"'), 'Quotes not escaped properly');
});

await test('computeFeishuSign: 与 Node crypto HMAC-SHA256 签名完全一致', async () => {
  const ts = '1797220000';
  const secret = 'TestSecret123';
  const actual = await sandbox.computeFeishuSign(ts, secret);
  const expected = crypto.createHmac('sha256', `${ts}\n${secret}`).digest('base64');
  assert.equal(actual, expected);
});

await test('DEFAULT_NATIONAL_RULES: 仅启用北京、上海、全国汇总共3项', () => {
  const rules = sandbox.__DEFAULT_RULES__;
  assert.equal(rules.length, 14);
  const enabledNames = rules.filter((r) => r.enabled).map((r) => r.name);
  assert.deepEqual(JSON.parse(JSON.stringify(enabledNames)), ['北京分公司', '上海分公司', '全国外卖差评汇总群']);
});

await test('normalizeItem: 真实美团响应 JSON（commentTypeStr / wmPoiType / productScore / commentTime）', () => {
  const mtItem = sandbox.normalizeItem({
    wmPoiType: 'meituan',
    poiName: '2149夸父炸串（河北保定涞源广平大街店）',
    commentTime: '2026/12/13',
    score: null,
    finalScore: null,
    productScore: 5,
    commentTypeStr: '美团外卖',
    poiId: '601581283',
  });
  assert.equal(mtItem.platform, '美团外卖');
  assert.equal(mtItem.province, '河北');
  assert.equal(mtItem.score, 5);
  assert.equal(mtItem.commentTime, '2026/12/13');

  const tbItem = sandbox.normalizeItem({
    wmPoiType: 'eleme',
    poiName: '261290夸父炸串（湖南长沙雨花高铁吾悦广场店）',
    commentTime: '2026/12/13',
    score: 1,
    finalScore: 1,
    commentContent: '筷子也不知道放',
    commentTypeStr: '淘宝闪购',
    poiId: '602250393',
  });
  assert.equal(tbItem.platform, '淘宝闪购');
  assert.equal(tbItem.province, '湖南');
  assert.equal(tbItem.score, 1);
});

await test('handleFetchComments: 拒绝拉取今日以后的未来日期', async () => {
  await assert.rejects(
    () => sandbox.handleFetchComments({ dateStr: '2099-12-31', forceRefresh: false }),
    /不能拉取今日以后的评价数据/
  );
});

await test('精简门店名称与评价图片字段及内嵌图片卡片构建', () => {
  const item = sandbox.normalizeItem({
    wmPoiType: 'meituan',
    poiName: '2149夸父炸串（河北保定涞源广平大街店）',
    commentTime: '2026/12/16',
    score: 1,
    commentContent: '包装破损',
    commentTypeStr: '美团外卖',
    poiId: '601581283',
    commentPics: ['https://p0.meituan.net/sample1.jpg', 'https://p1.meituan.net/sample2.jpg'],
  });
  assert.equal(item.shopName, '2149 河北保定涞源广平大街店');
  assert.equal(item.shopDisplay, '2149 河北保定涞源广平大街店');
  assert.equal(item.images.length, 2);

  const imgCards = sandbox.buildDetailCardsWithTable(
    { name: '河北测试', province: '河北', maxScore: 3 },
    '2026-12-16',
    [item],
    {
      imgKey: 'img_v3_test_key',
      itemImgKeys: { 'https://p0.meituan.net/sample1.jpg': 'img_v3_row_thumb' },
    }
  );
  assert.equal(imgCards.length, 1);
  const els = imgCards[0].card.body.elements;
  const imgEl = els.find((e) => e.tag === 'img');
  const rowSets = els.filter((e) => e.tag === 'column_set');
  assert.ok(imgEl, 'Expected embedded summary img element in card');
  assert.equal(rowSets.length, 2, 'Expected header + 1 data column_set row');
  assert.equal(rowSets[1].columns[3].elements[0].img_key, 'img_v3_row_thumb');
  assert.equal(imgEl.img_key, 'img_v3_test_key');
});

import { obfuscateCreds } from '../scripts/pack.mjs';

await test('obfuscateCreds + decodeBuiltinCreds: 混淆凭证可正确还原且手动配置优先', () => {
  const encoded = obfuscateCreds('cli_builtin_id', 'sec_builtin_val');
  const decoded = sandbox.decodeBuiltinCreds(encoded);
  assert.equal(decoded.appId, 'cli_builtin_id');
  assert.equal(decoded.appSecret, 'sec_builtin_val');

  assert.equal(sandbox.decodeBuiltinCreds(''), null);
  const manual = sandbox.resolveEffectiveFeishuCreds({ appId: 'cli_manual', appSecret: 'sec_manual' });
  assert.equal(manual.appId, 'cli_manual');
  assert.equal(manual.appSecret, 'sec_manual');
});

await test('isMeituanAuthError: 识别登录跳转 URL 与 401/JSON解析/失效异常', () => {
  assert.equal(sandbox.isMeituanAuthError(null, 'https://epassport.meituan.com/account/login'), true);
  assert.equal(sandbox.isMeituanAuthError(null, 'https://pos.meituan.com/web/operation/comment-detail'), false);
  assert.equal(sandbox.isMeituanAuthError(new Error('HTTP 401'), ''), true);
  assert.equal(sandbox.isMeituanAuthError(new Error('JSON解析失败'), ''), true);
  assert.equal(sandbox.isMeituanAuthError(new Error('网络错误'), ''), false);
});

await test('真实美团 imageUrls 提取、城市自动推断与按城市汇总排序', () => {
  const hengyang = sandbox.normalizeItem({
    wmPoiType: 'eleme',
    cityName: null,
    poiName: '261188夸父炸串（湖南衡阳酃湖万达广场店）',
    commentTime: '2026/12/15',
    score: 1,
    commentContent: '点了两根淀粉肠只给一根',
    commentTypeStr: '淘宝闪购',
    poiId: '601597038',
    imageUrls: [
      'https://img.alicdn.com/imgextra/i1/4265873845/O1CN01pq9KgHuHWyJ2FzPM_!!4265873845-0-et_comment.jpg',
      'https://img.alicdn.com/imgextra/i1/4265873845/O1CN015qfXSBWLgDH2FMMk_!!4265873845-0-et_comment.jpg',
    ],
    finalImageUrls: [],
  });
  assert.equal(hengyang.city, '衡阳');
  assert.equal(hengyang.province, '湖南');
  assert.equal(hengyang.shopDisplay, '261188 湖南衡阳酃湖万达广场店');
  assert.equal(hengyang.images.length, 2);

  const sorted = sandbox.sortItemsByCitySummary([
    { city: '衡阳', score: 1, shopDisplay: '261188 A' },
    { city: '无锡', score: 2, shopDisplay: '2978 B' },
    { city: '无锡', score: 1, shopDisplay: '2978 A' },
  ]);
  assert.equal(sorted[0].city, '无锡');
  assert.equal(sorted[0].score, 1);
  assert.equal(sorted[1].city, '无锡');
  assert.equal(sorted[2].city, '衡阳');
});

await test('estimateRowThumbSize: 按门店/评价最高行数动态缩放缩略图尺寸并封顶72px', () => {
  assert.equal(sandbox.estimateRowThumbSize('9006 襄汾店', '味道不好'), 20);
  assert.equal(sandbox.estimateRowThumbSize('9006 襄汾店', '味道不好，菜有点凉了，而且送餐比较慢'), 40);
  assert.equal(sandbox.estimateRowThumbSize('9006 襄汾店', '今天点的套餐里面少了一份小菜，联系门店一直没有回复，体验非常差劲'), 60);
  assert.equal(
    sandbox.estimateRowThumbSize(
      '261188 湖南衡阳酃湖万达广场店',
      '什么意思啊！点了两根淀粉肠只给一根，咋了，你家不能点两根吗？发消息更是不回的。而且送到的时候包装也破了，汤汁洒了一袋子'
    ),
    72
  );
});

await test('buildSingleCardWithPagedImages: 288条全量仅输出1张卡片并内嵌3张分段长图且小于28KB', () => {
  const items288 = Array.from({ length: 288 }, (_, i) => ({
    platform: '淘宝闪购',
    score: (i % 3) + 1,
    shopDisplay: `${1000 + i} 门店${i}`,
    content: '测试差评内容',
    images: [],
  }));
  const cards = sandbox.buildSingleCardWithPagedImages(
    { name: '全国外卖差评(单卡分段长图)', province: '', maxScore: 3 },
    '2026-12-15',
    items288,
    ['img_v3_p1', 'img_v3_p2', 'img_v3_p3']
  );
  assert.equal(cards.length, 1);
  const imgs = cards[0].card.body.elements.filter((e) => e.tag === 'img');
  assert.equal(imgs.length, 3);
  assert.ok(Buffer.byteLength(JSON.stringify(cards[0]), 'utf8') < 28000);
});

await test('督导提取、同城市按区排序、splitByCity 分块与工作日/周一3天定时计划', () => {
  assert.equal(sandbox.extractSupervisor('2025年新重点城;亚梦;麻辣烫;酸辣粉;A级门店;街边店'), '亚梦');
  assert.equal(sandbox.extractSupervisor('柳烟;酸辣粉;C级门店;商场店'), '柳烟');

  const bj1 = sandbox.normalizeItem({ poiName: '4915夸父炸串（北京丰台润福霖购物中心店）', score: 2, poiTags: '紫川秀;B级门店' });
  const bj2 = sandbox.normalizeItem({ poiName: '1001夸父炸串（北京大兴龙湖天街店）', score: 1, poiTags: '三叶;重点城市' });
  const bj3 = sandbox.normalizeItem({ poiName: '1002夸父炸串（北京丰台万达店）', score: 3, poiTags: '紫川秀' });
  assert.equal(bj1.district, '丰台');
  assert.equal(bj2.district, '大兴');
  assert.equal(bj1.supervisor, '紫川秀');

  const sortedBj = sandbox.sortItemsByCitySummary([bj2, bj1, bj3]);
  // 同为北京：丰台有2条排在大兴1条前面
  assert.equal(sortedBj[0].district, '丰台');
  assert.equal(sortedBj[1].district, '丰台');
  assert.equal(sortedBj[2].district, '大兴');

  // splitByCity 会在城市变化时插入 📍 城市小标题
  const splitCards = sandbox.buildDetailCardsWithTable(
    { name: '浙江分公司', province: '浙江', maxScore: 3, splitByCity: true },
    '2026-12-15',
    [
      { ...bj1, city: '金华', images: ['https://img.alicdn.com/1.jpg'] },
      { ...bj2, city: '宁波', images: ['https://img.alicdn.com/2.jpg'] },
    ],
    { itemImgKeys: { 'https://img.alicdn.com/1.jpg': 'k1', 'https://img.alicdn.com/2.jpg': 'k2' } }
  );
  const cityHeaders = splitCards[0].card.body.elements.filter(
    (e) => e.tag === 'markdown' && e.content.includes('📍 ')
  );
  assert.equal(cityHeaders.length, 2);

  // 周六跳过、周一拉取上周五~周日(3天)、周三拉取周二(1天)
  const satPlan = sandbox.getScheduledFetchPlan(new Date('2026-12-19T09:30:00'), { workdaysOnly: true, mondayLookback3Days: true });
  assert.equal(satPlan.skip, true);

  const monPlan = sandbox.getScheduledFetchPlan(new Date('2026-12-14T09:30:00'), { workdaysOnly: true, mondayLookback3Days: true });
  assert.equal(monPlan.skip, false);
  assert.deepEqual(JSON.parse(JSON.stringify(monPlan.dates)), ['2026-12-11', '2026-12-12', '2026-12-13']);
  assert.equal(monPlan.displayRange, '2026-12-11 ~ 2026-12-13');

  const wedPlan = sandbox.getScheduledFetchPlan(new Date('2026-12-16T09:30:00'), { workdaysOnly: true, mondayLookback3Days: true });
  assert.equal(wedPlan.skip, false);
  assert.deepEqual(JSON.parse(JSON.stringify(wedPlan.dates)), ['2026-12-15']);
});

console.log(`\nALL ${passed} TESTS PASSED`);
