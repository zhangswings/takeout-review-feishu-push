// Background Service Worker: 处理飞书多维表格写入与飞书表格卡片推送

const PROD_TEST_WEBHOOK = '';
const PROD_TEST_SECRET = '';

function mkDefaultRule(
  name,
  province,
  mode = 'detail',
  sendIfEmpty = false,
  enabled = false,
  splitByCity = false
) {
  return {
    name,
    enabled,
    mode,
    province,
    maxScore: 3,
    splitByCity,
    webhook: PROD_TEST_WEBHOOK,
    secret: PROD_TEST_SECRET,
    chatId: '',
    bitableUrl: '',
    sendIfEmpty,
  };
}

const DEFAULT_NATIONAL_RULES = [
  mkDefaultRule('北京分公司', '北京', 'detail', false, true, false),
  mkDefaultRule('山东分公司', '山东', 'detail', false, false, false),
  mkDefaultRule('津冀外卖群', '天津,河北', 'detail', false, false, false),
  mkDefaultRule('河北分公司', '河北', 'detail', false, false, false),
  mkDefaultRule('鄂豫分公司外卖沟通群', '湖北,河南', 'detail', false, false, false),
  mkDefaultRule('河南分公司', '河南', 'detail', false, false, false),
  mkDefaultRule('山西分公司', '山西', 'detail', false, false, false),
  mkDefaultRule('陕西分公司', '陕西', 'detail', false, false, false),
  mkDefaultRule('上海分公司', '上海', 'detail', false, true, false),
  mkDefaultRule('江苏分公司', '江苏', 'detail', false, false, false),
  mkDefaultRule('浙江分公司', '浙江', 'detail', false, false, true),
  mkDefaultRule('广东+福建分公司', '广东,福建', 'detail', false, false, true),
  mkDefaultRule(
    '其他省区合并群（18省区）',
    '新疆,安徽,江西,内蒙古,湖南,甘肃,辽宁,四川,宁夏,广西,西藏,云南,吉林,重庆,贵州,海南,黑龙江,青海'
  ),
  mkDefaultRule('全国外卖差评汇总群', '', 'summary', true, true, false),
];

const ACTIVE_ONLY_NAMES = new Set(['北京分公司', '上海分公司', '全国外卖差评汇总群']);

chrome.runtime.onInstalled.addListener(async () => {
  const { rulesVersion = 0, rules = [] } = await chrome.storage.local.get(['rulesVersion', 'rules']);
  if (rulesVersion < 3) {
    if (Array.isArray(rules) && rules.length > 0) {
      const updated = rules.map((r) => ({ ...r, enabled: ACTIVE_ONLY_NAMES.has(r.name) }));
      await chrome.storage.local.set({ rules: updated, rulesVersion: 3 });
    } else {
      await chrome.storage.local.set({ rules: DEFAULT_NATIONAL_RULES, rulesVersion: 3 });
    }
  }
});

// 打包时由 scripts/pack.mjs 注入混淆后的内置飞书应用凭证（Git 源码中保持为空）
const BUILTIN_OBFUSCATED_CREDS = '';
const OBFUSCATION_MASK = 'kf-wmt-feishu-2026';

function decodeBuiltinCreds(encoded = BUILTIN_OBFUSCATED_CREDS) {
  if (!encoded || typeof encoded !== 'string') return null;
  try {
    const bin = atob(encoded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i) ^ OBFUSCATION_MASK.charCodeAt(i % OBFUSCATION_MASK.length);
    }
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    if (parsed?.appId && parsed?.appSecret) {
      return { appId: parsed.appId, appSecret: parsed.appSecret };
    }
  } catch {
    // ignore malformed builtin payload
  }
  return null;
}

function resolveEffectiveFeishuCreds(bitable = {}) {
  if (bitable?.appId && bitable?.appSecret) {
    return { appId: bitable.appId, appSecret: bitable.appSecret };
  }
  return decodeBuiltinCreds();
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'FETCH_COMMENTS') {
    handleFetchComments(msg.payload)
      .then((res) => sendResponse({ ok: true, data: res }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
  if (msg.type === 'PUSH_ALL') {
    handlePushAll(msg.payload)
      .then((res) => sendResponse({ ok: true, data: res }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
  if (msg.type === 'TEST_WEBHOOK') {
    handleTestWebhook(msg.payload)
      .then((res) => sendResponse({ ok: true, data: res }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
  if (msg.type === 'SYNC_SCHEDULE') {
    setupDailyAlarm(msg.payload)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
});

async function handleTestWebhook({ webhook, secret, name }) {
  if (!webhook) throw new Error('请先填写 Webhook URL');
  const card = {
    msg_type: 'interactive',
    card: {
      schema: '2.0',
      header: {
        template: 'blue',
        title: { tag: 'plain_text', content: `🔔 连接测试｜${name || '外卖差评推送助手'}` },
      },
      body: {
        elements: [
          {
            tag: 'markdown',
            content: '飞书群机器人连接与签名校验成功！后续外卖差评汇总与明细表格将推送至此群。',
          },
        ],
      },
    },
  };
  await sendWebhook(webhook, secret, card);
  return { sent: true };
}

async function setupDailyAlarm(schedule) {
  await chrome.alarms.clear('daily_wmt_push');
  if (!schedule || !schedule.enabled || !schedule.time) return;
  const [hh, mm] = schedule.time.split(':').map(Number);
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm, 0, 0);
  if (next.getTime() <= now.getTime()) {
    next.setDate(next.getDate() + 1);
  }
  await chrome.alarms.create('daily_wmt_push', {
    when: next.getTime(),
    periodInMinutes: 24 * 60,
  });
}

chrome.runtime.onStartup.addListener(async () => {
  const { schedule = {} } = await chrome.storage.local.get(['schedule']);
  if (schedule.enabled) {
    await setupDailyAlarm(schedule);
  }
});

function formatLocalYmd(d) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function getScheduledFetchPlan(now = new Date(), schedule = {}) {
  const workdaysOnly = schedule.workdaysOnly !== false;
  const mondayLookback3Days = schedule.mondayLookback3Days !== false;
  const day = now.getDay(); // 0=Sun, 1=Mon, ..., 6=Sat

  if (workdaysOnly && (day === 0 || day === 6)) {
    return { skip: true, reason: '周末跳过推送', dates: [], displayRange: '' };
  }

  if (day === 1 && mondayLookback3Days) {
    const dates = [3, 2, 1].map((offset) => {
      const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
      return formatLocalYmd(dt);
    });
    return {
      skip: false,
      dates,
      displayRange: `${dates[0]} ~ ${dates[dates.length - 1]}`,
    };
  }

  const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yestStr = formatLocalYmd(yest);
  return { skip: false, dates: [yestStr], displayRange: yestStr };
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== 'daily_wmt_push') return;
  const { schedule = {}, rules = [] } = await chrome.storage.local.get(['schedule', 'rules']);
  if (!schedule.enabled) return;
  const plan = getScheduledFetchPlan(new Date(), schedule);
  if (plan.skip || plan.dates.length === 0) return;

  try {
    let allItems = [];
    for (const d of plan.dates) {
      const { items } = await handleFetchComments({ dateStr: d, forceRefresh: false });
      allItems = allItems.concat(items || []);
    }
    await handlePushAll({ dateStr: plan.displayRange, items: allItems, createIsolatedSheets: false });
  } catch (err) {
    console.error('[定时推送失败]', err);
    const fallbackRule = rules.find((r) => r.enabled && r.webhook) || rules.find((r) => r.webhook);
    if (fallbackRule) {
      await sendWebhook(fallbackRule.webhook, fallbackRule.secret, {
        msg_type: 'interactive',
        card: {
          schema: '2.0',
          header: { template: 'orange', title: { tag: 'plain_text', content: `⚠️ ${dateStr} 定时推送失败提醒` } },
          body: {
            elements: [
              {
                tag: 'markdown',
                content: `定时拉取美团外卖差评失败：**${err.message}**\n请打开浏览器重新登录 \`pos.meituan.com\` 后在插件弹窗手动补推。`,
              },
            ],
          },
        },
      }).catch(() => {});
    }
  }
});

// 注入到 pos.meituan.com MAIN world 执行，自动触发 mtgsig 动态签名
async function pageFetchComments(startTime, endTime) {
  function postXhr(url, payload) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url, true);
      xhr.withCredentials = true;
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.setRequestHeader('Accept', 'application/json, text/plain, */*');
      xhr.setRequestHeader('appcode', '49');
      xhr.setRequestHeader('model', 'chrome');
      xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4) return;
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText));
          } catch (e) {
            reject(new Error('JSON解析失败'));
          }
        } else {
          reject(new Error(`HTTP ${xhr.status}`));
        }
      };
      xhr.onerror = () => reject(new Error('网络错误'));
      xhr.send(JSON.stringify(payload));
    });
  }

  const apiUrl = '/web/api/v1/wmt/comment/list?yodaReady=h5&csecplatform=4&csecversion=4.3.0';
  let pageNo = 1;
  const pageSize = 100;
  let all = [];
  let total = null;

  while (true) {
    const resp = await postXhr(apiUrl, {
      tagIdList: [],
      cityIdList: [],
      poiList: [],
      wmTypes: null,
      startTime,
      endTime,
      status: 0,
      replyStatus: null,
      modify: null,
      finalScore: [3, 2, 1],
      score: [3, 2, 1],
      commentTagList: [],
      poiTagLogicType: 2,
      brandIdList: [],
      orgIdList: [],
      filterGodCommentBadTag: true,
      filterBadCommentGoodTag: true,
      commentDishName: '',
      commentKeyword: '',
      supportJd: true,
      pageNo,
      pageSize,
    });
    if (resp?.code && resp.code !== 0 && resp.code !== 200) {
      throw new Error(resp.msg || `接口返回异常 code=${resp.code}`);
    }
    const data = resp?.data || resp;
    const list = data?.list || data?.records || data?.commentList || data?.items || [];
    if (total === null) total = data?.total ?? data?.totalCount ?? list.length;
    if (!Array.isArray(list) || list.length === 0) break;
    all = all.concat(list);
    if (all.length >= total || list.length < pageSize) break;
    pageNo += 1;
    await new Promise((r) => setTimeout(r, 80));
  }
  return all;
}

const PROVINCE_LIST = [
  '北京', '上海', '天津', '重庆', '山东', '江苏', '浙江', '广东', '福建',
  '河北', '湖北', '河南', '山西', '陕西', '新疆', '安徽', '江西', '内蒙古',
  '湖南', '甘肃', '辽宁', '四川', '宁夏', '广西', '西藏', '云南', '吉林',
  '贵州', '海南', '黑龙江', '青海',
];

const CITY_TO_PROVINCE = [
  ['山东', ['济南', '青岛', '烟台', '威海', '潍坊', '临沂', '淄博', '济宁', '泰安', '枣庄', '东营', '滨州', '德州', '聊城', '菏泽', '日照']],
  ['江苏', ['南京', '苏州', '无锡', '常州', '南通', '扬州', '徐州', '盐城', '连云港', '淮安', '镇江', '泰州', '宿迁', '昆山', '江阴', '常熟', '张家港']],
  ['浙江', ['杭州', '宁波', '温州', '嘉兴', '湖州', '绍兴', '金华', '衢州', '舟山', '台州', '丽水', '义乌', '慈溪', '余姚']],
  ['广东', ['广州', '深圳', '佛山', '东莞', '珠海', '惠州', '中山', '江门', '湛江', '茂名', '肇庆', '清远', '汕头', '潮州', '揭阳', '梅州', '韶关', '河源', '阳江', '云浮', '汕尾']],
  ['福建', ['福州', '厦门', '泉州', '漳州', '莆田', '龙岩', '三明', '南平', '宁德', '晋江', '石狮']],
  ['河北', ['石家庄', '唐山', '保定', '廊坊', '邯郸', '沧州', '秦皇岛', '邢台', '衡水', '张家口', '承德']],
  ['湖北', ['武汉', '宜昌', '襄阳', '荆州', '十堰', '黄石', '孝感', '黄冈', '咸宁', '荆门', '鄂州', '随州', '恩施']],
  ['河南', ['郑州', '洛阳', '开封', '南阳', '新乡', '安阳', '焦作', '平顶山', '许昌', '周口', '商丘', '驻马店', '信阳', '漯河', '濮阳', '三门峡', '鹤壁', '济源']],
  ['山西', ['太原', '大同', '长治', '运城', '临汾', '晋中', '吕梁', '阳泉', '晋城', '忻州', '朔州']],
  ['陕西', ['西安', '咸阳', '宝鸡', '渭南', '汉中', '榆林', '延安', '安康', '商洛', '铜川']],
  ['四川', ['成都', '绵阳', '德阳', '宜宾', '南充', '泸州', '达州', '乐山', '眉山', '资阳', '内江', '自贡', '攀枝花', '广元', '遂宁', '广安', '巴中', '雅安']],
  ['安徽', ['合肥', '芜湖', '蚌埠', '淮南', '马鞍山', '淮北', '铜陵', '安庆', '黄山', '滁州', '阜阳', '宿州', '六安', '亳州', '池州', '宣城']],
  ['湖南', ['长沙', '株洲', '湘潭', '衡阳', '岳阳', '常德', '张家界', '益阳', '郴州', '永州', '怀化', '娄底', '邵阳', '湘西']],
  ['江西', ['南昌', '景德镇', '萍乡', '九江', '新余', '鹰潭', '赣州', '吉安', '宜春', '抚州', '上饶']],
  ['辽宁', ['沈阳', '大连', '鞍山', '抚顺', '本溪', '丹东', '锦州', '营口', '阜新', '辽阳', '盘锦', '铁岭', '朝阳', '葫芦岛']],
  ['吉林', ['长春', '四平', '辽源', '通化', '白山', '松原', '白城', '延边']],
  ['黑龙江', ['哈尔滨', '齐齐哈尔', '牡丹江', '佳木斯', '大庆', '鸡西', '双鸭山', '伊春', '七台河', '鹤岗', '黑河', '绥化']],
  ['云南', ['昆明', '曲靖', '玉溪', '保山', '昭通', '丽江', '普洱', '临沧', '大理', '红河', '文山', '西双版纳', '楚雄', '德宏']],
  ['广西', ['南宁', '柳州', '桂林', '梧州', '北海', '防城港', '钦州', '贵港', '玉林', '百色', '贺州', '河池', '来宾', '崇左']],
  ['内蒙古', ['呼和浩特', '包头', '乌海', '赤峰', '通辽', '鄂尔多斯', '呼伦贝尔', '巴彦淖尔', '乌兰察布']],
  ['甘肃', ['兰州', '嘉峪关', '金昌', '白银', '天水', '武威', '张掖', '平凉', '酒泉', '庆阳', '定西', '陇南']],
  ['贵州', ['贵阳', '六盘水', '遵义', '安顺', '毕节', '铜仁', '黔西南', '黔东南', '黔南']],
  ['海南', ['海口', '三亚', '三沙', '儋州', '琼海', '万宁', '文昌']],
  ['新疆', ['乌鲁木齐', '克拉玛依', '吐鲁番', '哈密', '昌吉', '伊犁', '喀什', '库尔勒', '阿克苏']],
  ['宁夏', ['银川', '石嘴山', '吴忠', '固原', '中卫']],
  ['青海', ['西宁', '海东', '格尔木']],
  ['西藏', ['拉萨', '日喀则', '林芝']],
];

function inferProvinceFromText(text) {
  if (!text) return '';
  for (const p of PROVINCE_LIST) {
    if (text.includes(p)) return p;
  }
  for (const [prov, cities] of CITY_TO_PROVINCE) {
    for (const c of cities) {
      if (text.includes(c)) return prov;
    }
  }
  return '';
}

function inferCityFromText(text) {
  const s = String(text || '');
  for (const [, cities] of CITY_TO_PROVINCE) {
    for (const c of cities) {
      if (s.includes(c)) return c;
    }
  }
  return '';
}

function extractPlatform(raw) {
  const strCand =
    raw.commentTypeStr ||
    raw.wmTypeName ||
    raw.platformName ||
    raw.sourceName ||
    raw.channelName ||
    raw.wmPlatformName ||
    raw.appTypeName ||
    raw.sourceTypeName ||
    raw.sourceDesc;
  if (strCand) return String(strCand);

  const poiTypeMap = {
    meituan: '美团外卖',
    eleme: '淘宝闪购',
    taobao: '淘宝闪购',
    jd: '京东外卖',
    jddj: '京东外卖',
  };
  const poiType = String(raw.wmPoiType || '').toLowerCase();
  if (poiTypeMap[poiType]) return poiTypeMap[poiType];

  const code =
    raw.wmType ??
    raw.sourceType ??
    raw.channelType ??
    raw.channel ??
    raw.source ??
    raw.platform ??
    raw.appType ??
    raw.orderSource;
  if (code !== undefined && code !== null && code !== '') {
    return `渠道(${code})`;
  }
  return '外卖平台';
}

function extractScore(raw) {
  const candidates = [
    raw.finalScore,
    raw.score,
    raw.orderScore,
    raw.productScore,
    raw.star,
    raw.commentScore,
    raw.wmScore,
  ];
  for (const v of candidates) {
    if (v !== undefined && v !== null && v !== '' && Number(v) > 0) {
      return Number(v);
    }
  }
  return 0;
}

function cleanShopName(rawName) {
  const raw = String(rawName || '').trim();
  const m = raw.match(/^(.*?)\s*夸父炸串\s*[（(](.+?)[）)]\s*$/);
  if (m) {
    const prefix = m[1].trim();
    const inner = m[2].trim();
    return prefix ? `${prefix} ${inner}` : inner;
  }
  return raw.replace(/夸父炸串\s*[（(]?/, '').replace(/[）)]$/, '').trim() || raw;
}

function formatShopDisplay(rawName, shopCode) {
  const cleaned = cleanShopName(rawName);
  const code = String(shopCode || '').trim();
  if (!code) return cleaned;
  if (/^\d{3,}/.test(cleaned) || cleaned.startsWith(code)) return cleaned;
  return `${code} ${cleaned}`;
}

function normalizeImageUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  if (s.startsWith('//')) return `https:${s}`;
  if (/^https?:\/\//i.test(s)) return s;
  return '';
}

function isLikelyImageUrl(url) {
  if (!url) return false;
  if (/\.(jpg|jpeg|png|webp|gif|bmp)(\?|$)/i.test(url)) return true;
  if (/(meituan\.net|dpfile\.com|elemecdn\.com|alicdn\.com|360buyimg\.com)/i.test(url)) return true;
  return false;
}

function extractCommentImages(raw) {
  const seen = new Set();
  const addUrl = (u) => {
    const norm = normalizeImageUrl(u);
    if (norm && !seen.has(norm)) seen.add(norm);
  };

  const candidateArrays = [
    raw.imageUrls,
    raw.finalImageUrls,
    raw.commentPics,
    raw.picUrls,
    raw.pictures,
    raw.imgUrls,
    raw.images,
    raw.commentImages,
    raw.mediaList,
    raw.picList,
    raw.imgList,
    raw.commentPicList,
    raw.picInfoList,
    raw.pics,
    raw.photos,
    raw.photoList,
    raw.evaluatePics,
    raw.userPics,
    raw.orderPics,
    raw.wmCommentPics,
    raw.appendPics,
  ];

  const collectFromVal = (val, depth = 0) => {
    if (!val || depth > 3) return;
    if (typeof val === 'string') {
      for (const part of val.split(/[,;\s]+/)) {
        const norm = normalizeImageUrl(part);
        if (norm) addUrl(norm);
      }
      return;
    }
    if (Array.isArray(val)) {
      for (const el of val) collectFromVal(el, depth + 1);
      return;
    }
    if (typeof val === 'object') {
      for (const [k, v] of Object.entries(val)) {
        if (/avatar|head|logo|icon/i.test(k)) continue;
        if (typeof v === 'string') {
          const norm = normalizeImageUrl(v);
          if (norm) addUrl(norm);
        } else if (v && typeof v === 'object') {
          collectFromVal(v, depth + 1);
        }
      }
    }
  };

  for (const cand of candidateArrays) {
    if (cand) collectFromVal(cand, 0);
  }

  // 兜底：若常见字段均未命中，扫描 raw 中所有符合图片域名/后缀的 URL（排除头像/Logo）
  if (seen.size === 0 && raw && typeof raw === 'object') {
    const scanAny = (obj, depth = 0) => {
      if (!obj || depth > 3) return;
      if (typeof obj === 'string') {
        const norm = normalizeImageUrl(obj);
        if (isLikelyImageUrl(norm)) addUrl(norm);
        return;
      }
      if (Array.isArray(obj)) {
        for (const el of obj) scanAny(el, depth + 1);
        return;
      }
      if (typeof obj === 'object') {
        for (const [k, v] of Object.entries(obj)) {
          if (/avatar|head|logo|icon|poiUrl|shopUrl/i.test(k)) continue;
          scanAny(v, depth + 1);
        }
      }
    };
    scanAny(raw, 0);
  }

  return Array.from(seen);
}

const NON_SUPERVISOR_TAG_RE =
  /^(?:酸辣粉|麻辣烫|炸串|拌饭|拌饼|重点城市|2025年新重点城|街边店|商场店|夜宵店|类目调整测试|收入头部门店.*|[A-Za-z]级门店)$/;

function extractSupervisor(poiTags) {
  if (!poiTags) return '';
  const tokens = String(poiTags)
    .split(/[;；,，]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((t) => !NON_SUPERVISOR_TAG_RE.test(t) && !/(门店|重点|测试|街边|商场|夜宵|酸辣粉|麻辣烫|类目)/.test(t));
  return tokens.join('/');
}

const KNOWN_DIRECT_DISTRICTS = [
  '东城', '西城', '朝阳', '丰台', '石景山', '海淀', '门头沟', '房山', '通州', '顺义', '昌平', '大兴', '怀柔', '平谷', '密云', '延庆',
  '黄浦', '徐汇', '长宁', '静安', '普陀', '虹口', '杨浦', '闵行', '宝山', '嘉定', '浦东', '金山', '松江', '青浦', '奉贤', '崇明',
  '和平', '河东', '河西', '南开', '河北', '红桥', '东丽', '西青', '津南', '北辰', '武清', '宝坻', '滨海', '宁河', '静海', '蓟州',
];

function extractDistrict(rawShopName, city = '') {
  const s = String(rawShopName || '');
  const inner = (s.match(/[（(](.+?)[）)]/) || [])[1] || s;
  for (const d of KNOWN_DIRECT_DISTRICTS) {
    if (inner.includes(d) && d !== city) return d;
  }
  // 匹配省/市之后的区县词（如 盐城盐都 -> 盐都、衡阳酃湖 -> 酃湖、温州瓯海 -> 瓯海）
  if (city && inner.includes(city)) {
    const afterCity = inner.split(city)[1] || '';
    const m = afterCity.match(/^([\u4e00-\u9fa5]{2,4}?(?:区|县|市))|^([\u4e00-\u9fa5]{2})/);
    if (m) return m[1] || m[2];
  }
  const m2 = inner.match(/([\u4e00-\u9fa5]{2,4}?(?:区|县))/);
  return m2 ? m2[1] : '';
}

function normalizeItem(raw) {
  const rawShopName = raw.poiName || raw.shopName || raw.wmPoiName || raw.storeName || `门店(${raw.poiId || ''})`;
  const shopCode = String(raw.poiCode || raw.shopCode || raw.storeCode || raw.shopNo || raw.poiId || raw.wmPoiId || '').trim();
  const shopName = cleanShopName(rawShopName);
  const supervisor = extractSupervisor(raw.poiTags);
  const shopDisplay = formatShopDisplay(rawShopName, shopCode);
  const explicitCity = String(raw.cityName || raw.city || '').trim();
  const city = explicitCity || inferCityFromText(rawShopName);
  const district = extractDistrict(rawShopName, city);
  const explicitProv = raw.provinceName || raw.province || raw.poiProvince || raw.regionName || '';
  const inferred = inferProvinceFromText(`${explicitProv} ${city} ${rawShopName}`);
  return {
    province: explicitProv || inferred || '未知省份',
    city,
    district,
    supervisor,
    shopCode,
    shopName,
    shopDisplay,
    poiId: raw.poiId || raw.wmPoiId || '',
    platform: extractPlatform(raw),
    score: extractScore(raw),
    content: raw.commentContent || raw.content || raw.comment || '（无文字评价）',
    commentTime: raw.commentTime || raw.commentTimeStr || raw.createTimeStr || raw.commentDate || '',
    images: extractCommentImages(raw),
  };
}

function waitForTabComplete(tabId, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error('后台打开美团页面超时'));
    }, timeoutMs);

    function listener(updatedId, info) {
      if (updatedId === tabId && info.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        // 等待前端 mtgsig SDK 初始化
        setTimeout(resolve, 600);
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}

const MEITUAN_COMMENT_URL = 'https://pos.meituan.com/web/operation/comment-detail#/rms-takeout/comment-detail';

function isMeituanAuthError(err, currentUrl = '') {
  const url = String(currentUrl || '').toLowerCase();
  if (url && (!url.includes('pos.meituan.com') || url.includes('login') || url.includes('passport'))) {
    return true;
  }
  const msg = String(err?.message || err || '').toLowerCase();
  return /401|403|json解析|接口返回异常|登录|失效|过期|未授权|token|cookie|unauthorized/.test(msg);
}

async function openOrFocusMeituanPage(existingTabId = null) {
  if (existingTabId !== null) {
    try {
      const tab = await chrome.tabs.update(existingTabId, { active: true });
      if (tab?.windowId) {
        await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
      }
      return;
    } catch {
      // fall through to create a new tab
    }
  }
  await chrome.tabs.create({ url: MEITUAN_COMMENT_URL, active: true });
}

async function handleFetchComments({ dateStr, forceRefresh }) {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  if (!dateStr || dateStr > todayStr) {
    throw new Error('不能拉取今日以后的评价数据');
  }
  const cacheKey = `cache_v2_${dateStr}`;
  if (!forceRefresh) {
    const cached = await chrome.storage.local.get([cacheKey]);
    if (Array.isArray(cached[cacheKey])) {
      return { items: cached[cacheKey], fromCache: true };
    }
  }

  const [y, m, d] = dateStr.split('-').map(Number);
  const startTime = new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
  const endTime = new Date(y, m - 1, d, 23, 59, 59, 999).getTime();

  // 1. 优先复用浏览器里已打开的任意 pos.meituan.com 后台标签页（无需切换当前页面）
  const existingTabs = await chrome.tabs.query({ url: 'https://pos.meituan.com/*' });
  let targetTab = existingTabs.find((t) => t.url && t.url.includes('comment-detail')) || existingTabs[0];
  let tempTabId = null;

  try {
    if (!targetTab) {
      // 2. 若未打开美团标签页，则静默在后台新建一个，拉完自动关闭
      const created = await chrome.tabs.create({
        url: MEITUAN_COMMENT_URL,
        active: false,
      });
      tempTabId = created.id;
      await waitForTabComplete(tempTabId);
      targetTab = await chrome.tabs.get(tempTabId);
    }

    if (isMeituanAuthError(null, targetTab?.url)) {
      const keepId = tempTabId ?? targetTab?.id ?? null;
      tempTabId = null;
      await openOrFocusMeituanPage(keepId);
      throw new Error('美团登录态已失效，已自动打开美团管家页面，请登录后重试');
    }

    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: targetTab.id },
      world: 'MAIN',
      func: pageFetchComments,
      args: [startTime, endTime],
    });

    const rawItems = result || [];
    const items = rawItems.map(normalizeItem);
    await chrome.storage.local.set({
      [cacheKey]: items,
      lastFirstRaw: rawItems[0] || null,
    });
    return { items, fromCache: false, firstRaw: rawItems[0] || null };
  } catch (err) {
    let latestUrl = targetTab?.url || '';
    if (targetTab?.id) {
      try {
        const latest = await chrome.tabs.get(targetTab.id);
        latestUrl = latest?.url || latestUrl;
      } catch {
        // ignore
      }
    }
    if (isMeituanAuthError(err, latestUrl)) {
      const keepId = tempTabId ?? targetTab?.id ?? null;
      tempTabId = null;
      await openOrFocusMeituanPage(keepId);
      throw new Error(`美团登录态异常或未登录，已自动打开美团管家外卖版页面，请登录后再试（${err.message}）`);
    }
    throw err;
  } finally {
    if (tempTabId !== null) {
      chrome.tabs.remove(tempTabId).catch(() => {});
    }
  }
}

async function getTenantAccessToken(appId, appSecret) {
  const resp = await fetch('https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
  });
  const data = await resp.json();
  if (data.code !== 0 || !data.tenant_access_token) {
    throw new Error(`获取飞书 tenant_access_token 失败: ${data.msg || JSON.stringify(data)}`);
  }
  return data.tenant_access_token;
}

function buildCsvString(dateStr, matchedItems) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const header = ['评价日期', '外卖平台', '省份', '城市', '区县', '督导', '门店信息', '外卖门店ID', '商家评分', '评价内容', '评价图片'];
  const lines = [
    header.map(esc).join(','),
    ...matchedItems.map((it) =>
      [
        it.commentTime || dateStr,
        it.platform,
        it.province,
        it.city,
        it.district || '',
        it.supervisor || '',
        it.shopName,
        it.poiId,
        it.score,
        it.content,
        Array.isArray(it.images) && it.images.length > 0 ? it.images.join(' | ') : '',
      ]
        .map(esc)
        .join(',')
    ),
  ];
  return '\uFEFF' + lines.join('\n');
}

async function uploadImageToFeishu(token, pngBlob, fileName) {
  const form = new FormData();
  form.append('image_type', 'message');
  form.append('image', pngBlob, fileName);

  const resp = await fetch('https://open.feishu.cn/open-apis/im/v1/images', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const data = await resp.json();
  if (data.code !== 0 || !data.data?.image_key) {
    throw new Error(`上传飞书图片失败: ${data.msg || JSON.stringify(data)}`);
  }
  return data.data.image_key;
}

function wrapCanvasTextLines(ctx, text, maxWidth, maxLines = 3) {
  const chars = Array.from(String(text || '').replace(/\s+/g, ' ').trim());
  const lines = [];
  let cur = '';
  for (let i = 0; i < chars.length; i++) {
    const next = cur + chars[i];
    if (ctx.measureText(next).width > maxWidth && cur) {
      lines.push(cur);
      cur = chars[i];
      if (lines.length >= maxLines) {
        lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + '…';
        return lines;
      }
    } else {
      cur = next;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines.length > 0 ? lines : ['—'];
}

function sortItemsByCitySummary(items) {
  const cityCounts = {};
  const districtCounts = {};
  for (const it of items) {
    const c = (it.city || '').trim() || '其他城市';
    cityCounts[c] = (cityCounts[c] || 0) + 1;
    const dKey = `${c}::${(it.district || '').trim() || '其他区'}`;
    districtCounts[dKey] = (districtCounts[dKey] || 0) + 1;
  }
  return [...items].sort((a, b) => {
    const ca = (a.city || '').trim() || '其他城市';
    const cb = (b.city || '').trim() || '其他城市';
    if (cityCounts[cb] !== cityCounts[ca]) return cityCounts[cb] - cityCounts[ca];
    if (ca !== cb) return ca.localeCompare(cb, 'zh-CN');

    const da = (a.district || '').trim() || '其他区';
    const db = (b.district || '').trim() || '其他区';
    const dka = `${ca}::${da}`;
    const dkb = `${cb}::${db}`;
    if (districtCounts[dkb] !== districtCounts[dka]) return districtCounts[dkb] - districtCounts[dka];
    if (da !== db) return da.localeCompare(db, 'zh-CN');

    const sa = Number(a.score) || 99;
    const sb = Number(b.score) || 99;
    if (sa !== sb) return sa - sb;
    return String(a.shopDisplay || a.shopName || '').localeCompare(
      String(b.shopDisplay || b.shopName || ''),
      'zh-CN'
    );
  });
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }
  const runners = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(runners);
  return results;
}

async function renderDetailTablePngBlob(
  rule,
  dateStr,
  items,
  { pageIndex = 0, totalPages = 1, totalAllCount = items.length } = {}
) {
  if (typeof OffscreenCanvas === 'undefined') {
    throw new Error('当前环境不支持 OffscreenCanvas');
  }
  let scale = 2;
  const W = 980;
  const padX = 24;
  const headerH = 86;
  const theadH = 38;
  const footerH = 34;
  const MAX_PNG_ROWS = 120;

  const sortedAll = sortItemsByCitySummary(items);
  const truncated = sortedAll.length > MAX_PNG_ROWS;
  const sorted = truncated ? sortedAll.slice(0, MAX_PNG_ROWS) : sortedAll;

  // 限制并发拉取每条评价首张图片缩略图（6并发，避免 120 条同时 fetch 打满连接池）
  const thumbMap = new Map();
  await runWithConcurrency(sorted, 6, async (it, idx) => {
    if (!Array.isArray(it.images) || it.images.length === 0) return;
    try {
      const resp = await fetch(it.images[0]);
      if (!resp.ok) return;
      const blob = await resp.blob();
      const bmp = await createImageBitmap(blob);
      thumbMap.set(idx, bmp);
    } catch {
      // 拉图失败时降级为 [N张图] 文字标记
    }
  });

  const tmpCanvas = new OffscreenCanvas(100, 100);
  const tctx = tmpCanvas.getContext('2d');
  tctx.font = '13px -apple-system, "PingFang SC", sans-serif';

  // 精简 4 列：平台+评分 | 门店信息 | 评价内容 | 评价图片
  const cols = [
    { title: '平台 · 评分', x: padX, w: 136 },
    { title: '门店信息', x: padX + 136, w: 240 },
    { title: '评价内容', x: padX + 376, w: 454 },
    { title: '评价图片', x: padX + 830, w: W - padX * 2 - 830 },
  ];

  const rowMetas = sorted.map((it, idx) => {
    const shopText = it.shopDisplay || formatShopDisplay(it.shopName, it.shopCode || it.poiId);
    const shopLines = wrapCanvasTextLines(tctx, shopText, cols[1].w - 16, 2);
    const contentLines = wrapCanvasTextLines(tctx, it.content || '（无文字评价）', cols[2].w - 16, 3);
    const hasThumb = thumbMap.has(idx);
    const maxL = Math.max(shopLines.length, contentLines.length, 1);
    const rowH = Math.max(hasThumb ? 64 : 42, maxL * 20 + 16);
    return { it, idx, shopLines, contentLines, rowH };
  });

  const totalRowsH = rowMetas.reduce((acc, r) => acc + r.rowH, 0);
  const H = headerH + theadH + totalRowsH + footerH + 16;
  if (H * scale > 30000) scale = 1;

  const canvas = new OffscreenCanvas(W * scale, H * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  const grad = ctx.createLinearGradient(0, 0, W, headerH);
  grad.addColorStop(0, '#10253A');
  grad.addColorStop(1, '#17557F');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, headerH);

  let s1 = 0, s2 = 0, s3 = 0;
  const platMap = {};
  const cityMap = {};
  for (const it of sortedAll) {
    const sc = Number(it.score);
    if (sc === 1) s1++;
    else if (sc === 2) s2++;
    else if (sc === 3) s3++;
    platMap[it.platform] = (platMap[it.platform] || 0) + 1;
    const cName = (it.city || '').trim() || '其他';
    cityMap[cName] = (cityMap[cName] || 0) + 1;
  }
  const platStr = Object.entries(platMap).map(([k, v]) => `${k} ${v}`).join(' · ');
  const cityTopStr = Object.entries(cityMap)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([k, v]) => `${k} ${v}`)
    .join(' · ');

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 20px -apple-system, "PingFang SC", sans-serif';
  const titleText =
    totalPages > 1
      ? `${rule.name}｜${dateStr} 外卖差评明细（第 ${pageIndex + 1}/${totalPages} 图 · 本图 ${sorted.length} 条 / 全量 ${totalAllCount} 条）`
      : `${rule.name}｜${dateStr} 外卖差评明细（共 ${sortedAll.length} 条）`;
  ctx.fillText(titleText, padX, 36);

  ctx.fillStyle = 'rgba(255,255,255,0.86)';
  ctx.font = '12.5px -apple-system, "PingFang SC", sans-serif';
  ctx.fillText(
    `1分 ${s1} · 2分 ${s2} · 3分 ${s3}  ｜  城市汇总：${cityTopStr || '暂无'}  ｜  ${platStr || ''}`,
    padX,
    64
  );

  let y = headerH;
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(0, y, W, theadH);
  ctx.strokeStyle = '#cbd5e1';
  ctx.beginPath();
  ctx.moveTo(0, y + theadH);
  ctx.lineTo(W, y + theadH);
  ctx.stroke();

  ctx.fillStyle = '#334155';
  ctx.font = 'bold 13px -apple-system, "PingFang SC", sans-serif';
  for (const c of cols) {
    ctx.fillText(c.title, c.x + 8, y + 24);
  }
  y += theadH;

  for (let i = 0; i < rowMetas.length; i++) {
    const { it, idx, shopLines, contentLines, rowH } = rowMetas[i];
    ctx.fillStyle = i % 2 === 1 ? '#f8fafc' : '#ffffff';
    ctx.fillRect(0, y, W, rowH);

    // 第1列：平台 + 评分
    const sc = Number(it.score);
    const pShort = String(it.platform || '其他').slice(0, 5);
    ctx.fillStyle = sc <= 1 ? '#fee2e2' : sc === 2 ? '#ffedd5' : '#fef3c7';
    ctx.beginPath();
    ctx.roundRect(cols[0].x + 6, y + 10, 118, 24, 6);
    ctx.fill();
    ctx.fillStyle = sc <= 1 ? '#b91c1c' : sc === 2 ? '#c2410c' : '#92400e';
    ctx.font = 'bold 12px -apple-system, "PingFang SC", sans-serif';
    ctx.fillText(`${pShort} · ${sc}分`, cols[0].x + 14, y + 26);

    // 第2列：门店信息（编号 + 精简门店名）
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 13px -apple-system, "PingFang SC", sans-serif';
    shopLines.forEach((ln, li) => {
      ctx.fillText(ln, cols[1].x + 8, y + 24 + li * 20);
    });

    // 第3列：评价内容
    ctx.fillStyle = '#334155';
    ctx.font = '13px -apple-system, "PingFang SC", sans-serif';
    contentLines.forEach((ln, li) => {
      ctx.fillText(ln, cols[2].x + 8, y + 24 + li * 20);
    });

    // 第4列：评价图片
    const bmp = thumbMap.get(idx);
    const imgs = Array.isArray(it.images) ? it.images : [];
    if (bmp) {
      const box = 48;
      const imgX = cols[3].x + 14;
      const imgY = y + Math.floor((rowH - box) / 2);
      ctx.drawImage(bmp, imgX, imgY, box, box);
      if (imgs.length > 1) {
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        ctx.fillRect(imgX + 22, imgY + 30, 26, 18);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 11px -apple-system, "PingFang SC", sans-serif';
        ctx.fillText(`+${imgs.length - 1}`, imgX + 26, imgY + 43);
      }
      bmp.close();
    } else if (imgs.length > 0) {
      ctx.fillStyle = '#2563eb';
      ctx.font = '12px -apple-system, "PingFang SC", sans-serif';
      ctx.fillText(`[${imgs.length}张图]`, cols[3].x + 12, y + 26);
    } else {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '13px -apple-system, "PingFang SC", sans-serif';
      ctx.fillText('-', cols[3].x + 34, y + 26);
    }

    ctx.strokeStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.moveTo(0, y + rowH);
    ctx.lineTo(W, y + rowH);
    ctx.stroke();

    y += rowH;
  }

  ctx.fillStyle = '#94a3b8';
  ctx.font = '11.5px -apple-system, "PingFang SC", sans-serif';
  const footNote = truncated
    ? `外卖差评飞书推送助手 · 生成日期 ${dateStr}（全量 ${sortedAll.length} 条，长图展示前 ${MAX_PNG_ROWS} 条）`
    : `外卖差评飞书推送助手 · 生成日期 ${dateStr}`;
  ctx.fillText(footNote, padX, H - 14);

  return await canvas.convertToBlob({ type: 'image/png' });
}

async function uploadAndSendCsvToGroup(token, chatId, ruleName, dateStr, matchedItems) {
  const csvText = buildCsvString(dateStr, matchedItems);
  const fileName = `${dateStr}_${ruleName}_差评(${matchedItems.length}条).csv`;
  const form = new FormData();
  form.append('file_type', 'stream');
  form.append('file_name', fileName);
  form.append('file', new Blob([csvText], { type: 'text/csv;charset=utf-8' }), fileName);

  const upResp = await fetch('https://open.feishu.cn/open-apis/im/v1/files', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const upData = await upResp.json();
  if (upData.code !== 0 || !upData.data?.file_key) {
    throw new Error(`上传 CSV 到飞书失败: ${upData.msg || JSON.stringify(upData)}`);
  }

  const sendResp = await fetch(
    'https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=chat_id',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        receive_id: chatId,
        msg_type: 'file',
        content: JSON.stringify({ file_key: upData.data.file_key }),
      }),
    }
  );
  const sendData = await sendResp.json();
  if (sendData.code !== 0) {
    throw new Error(`发送群 CSV 文件消息失败: ${sendData.msg || JSON.stringify(sendData)}`);
  }
  return fileName;
}

async function createIsolatedSheetForRule(token, rule, dateStr, matchedItems) {
  const title = `${dateStr}_${rule.name}_差评明细(${matchedItems.length}条)`;
  // 1. 创建独立电子表格
  const createResp = await fetch('https://open.feishu.cn/open-apis/sheets/v3/spreadsheets', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ title }),
  });
  const createData = await createResp.json();
  if (createData.code !== 0 || !createData.data?.spreadsheet?.spreadsheet_token) {
    throw new Error(`创建飞书电子表格失败: ${createData.msg || JSON.stringify(createData)}`);
  }
  const sheetToken = createData.data.spreadsheet.spreadsheet_token;
  const sheetUrl = createData.data.spreadsheet.url;

  // 2. 获取默认工作表 sheet_id
  const metaResp = await fetch(
    `https://open.feishu.cn/open-apis/sheets/v3/spreadsheets/${sheetToken}/sheets/query`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const metaData = await metaResp.json();
  const sheetId = metaData.data?.sheets?.[0]?.sheet_id;
  if (!sheetId) {
    throw new Error(`获取工作表 sheet_id 失败: ${JSON.stringify(metaData)}`);
  }

  // 3. 写入表头与明细数据
  const header = ['评价日期', '外卖平台', '省份', '城市', '关联门店', '外卖门店ID', '商家评分', '评价内容'];
  const rows = matchedItems.map((it) => [
    String(it.commentTime || dateStr),
    String(it.platform || ''),
    String(it.province || ''),
    String(it.city || ''),
    String(it.shopName || ''),
    String(it.poiId || ''),
    Number(it.score) || 0,
    String(it.content || ''),
  ]);
  const values = [header, ...rows];
  const endRow = values.length;

  const writeResp = await fetch(
    `https://open.feishu.cn/open-apis/sheets/v2/spreadsheets/${sheetToken}/values`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        valueRange: {
          range: `${sheetId}!A1:H${endRow}`,
          values,
        },
      }),
    }
  );
  const writeData = await writeResp.json();
  if (writeData.code !== 0) {
    throw new Error(`写入电子表格数据失败: ${writeData.msg || JSON.stringify(writeData)}`);
  }

  // 4. 开启企业内获得链接可编辑/查看权限（失败不阻断推送）
  try {
    await fetch(
      `https://open.feishu.cn/open-apis/drive/v1/permissions/${sheetToken}/public?type=sheet`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          external_access: false,
          link_share_entity: 'tenant_editable',
        }),
      }
    );
  } catch (_) {}

  return sheetUrl;
}

async function toSquareThumbnailBlob(blob, size = 480) {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') {
    return blob;
  }
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(size / bmp.width, size / bmp.height);
  const dw = Math.max(1, Math.round(bmp.width * scale));
  const dh = Math.max(1, Math.round(bmp.height * scale));
  const dx = Math.floor((size - dw) / 2);
  const dy = Math.floor((size - dh) / 2);

  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(bmp, 0, 0, bmp.width, bmp.height, dx, dy, dw, dh);
  bmp.close();
  return await canvas.convertToBlob({ type: 'image/png' });
}

async function uploadReviewThumbnails(token, items) {
  const urlToKey = {};
  if (!token) return urlToKey;
  const uniqueUrls = Array.from(
    new Set(
      items
        .map((it) => (Array.isArray(it.images) && it.images[0] ? it.images[0] : ''))
        .filter(Boolean)
    )
  ).slice(0, 120);

  await runWithConcurrency(uniqueUrls, 6, async (url, idx) => {
    try {
      const resp = await fetch(url);
      if (!resp.ok) return;
      const rawBlob = await resp.blob();
      const sqBlob = await toSquareThumbnailBlob(rawBlob, 480);
      const key = await uploadImageToFeishu(token, sqBlob, `review_thumb_${idx}.png`);
      urlToKey[url] = key;
    } catch {
      // 拉图或上传失败时自动降级为可点击原图链接
    }
  });
  return urlToKey;
}

function estimateVisualUnits(text) {
  let units = 0;
  for (const ch of String(text || '')) {
    units += ch.charCodeAt(0) > 127 ? 1 : 0.55;
  }
  return units;
}

function estimateRowThumbSize(shopText, contentText) {
  // 桌面端飞书卡片 2:3:5:2 列宽下，门店列约 9 字/行，评价内容列约 15 字/行
  const shopLines = Math.max(1, Math.ceil(estimateVisualUnits(shopText) / 9));
  const contentLines = Math.max(1, Math.ceil(estimateVisualUnits(contentText) / 15));
  const lines = Math.max(shopLines, contentLines);
  // 单行约 20px，每增加一行 +20px，极限封顶 72px（约 3.6 行高度）
  return Math.min(72, Math.max(20, lines * 20));
}

function buildSummaryStatsMarkdown(rule, matchedItems) {
  let s1 = 0;
  let s2 = 0;
  let s3 = 0;
  const platMap = {};
  const shopMap = {};

  for (const it of matchedItems) {
    const sc = Number(it.score);
    if (sc === 1) s1 += 1;
    else if (sc === 2) s2 += 1;
    else if (sc === 3) s3 += 1;

    const plat = it.platform || '其他平台';
    platMap[plat] = (platMap[plat] || 0) + 1;

    const shop = it.shopDisplay || formatShopDisplay(it.shopName, it.shopCode || it.poiId) || '未知门店';
    shopMap[shop] = (shopMap[shop] || 0) + 1;
  }

  const platLine =
    Object.entries(platMap)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${k} **${v}** 条`)
      .join(' ｜ ') || '暂无';

  const topShops = Object.entries(shopMap)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([k, v], i) => `${i + 1}. ${k}（**${v}** 条）`)
    .join('\n');

  const scopeText = rule.province ? `${rule.province}` : '全国全量';
  return (
    `**统计范围**：${scopeText} ｜ **星级**：≤ ${rule.maxScore} 星\n` +
    `**差评总数**：**${matchedItems.length}** 条（1分 **${s1}** · 2分 **${s2}** · 3分 **${s3}**）\n` +
    `**平台分布**：${platLine}` +
    (topShops ? `\n**差评较多门店 TOP5**：\n${topShops}` : '')
  );
}

function buildSingleCardWithPagedImages(rule, dateStr, matchedItems, imgKeys = []) {
  const summaryMarkdown = buildSummaryStatsMarkdown(rule, matchedItems);
  const targetUrl = rule._generatedSheetUrl || rule.bitableUrl;
  const elements = [{ tag: 'markdown', content: summaryMarkdown }];

  imgKeys.forEach((key, idx) => {
    if (!key) return;
    if (imgKeys.length > 1) {
      elements.push({
        tag: 'markdown',
        content: `**📋 明细长图 (${idx + 1}/${imgKeys.length})**`,
      });
    }
    elements.push({
      tag: 'img',
      img_key: key,
      preview: true,
      alt: { tag: 'plain_text', content: `${rule.name}｜${dateStr} 明细长图 (${idx + 1}/${imgKeys.length})` },
    });
  });

  if (targetUrl) {
    elements.push({
      tag: 'button',
      text: { tag: 'plain_text', content: '打开完整差评明细表' },
      type: 'primary',
      behaviors: [{ type: 'open_url', default_url: targetUrl }],
    });
  }

  return [
    {
      msg_type: 'interactive',
      card: {
        schema: '2.0',
        header: {
          template: matchedItems.length > 0 ? 'red' : 'green',
          title: {
            tag: 'plain_text',
            content: `📢 ${rule.name}｜${dateStr} 外卖差评汇总与明细（${matchedItems.length}条）`,
          },
        },
        body: { elements },
      },
    },
  ];
}

function buildDetailCardsWithTable(rule, dateStr, matchedItems, { imgKey = '', itemImgKeys = {} } = {}) {
  const summaryMarkdown = buildSummaryStatsMarkdown(rule, matchedItems);

  const targetUrl = rule._generatedSheetUrl || rule.bitableUrl;
  const hasAnyImages =
    Object.keys(itemImgKeys).length > 0 ||
    matchedItems.some((it) => Array.isArray(it.images) && it.images.length > 0);

  const MAX_CARD_BYTES = 28000; // 飞书单卡 30KB 上限，留 ~2.7KB 安全余量（含签名字段）
  const MAX_ROWS_PER_CARD = hasAnyImages ? 15 : 50;
  const encoder = new TextEncoder();

  function buildSingleCard(chunk, idx, totalChunks) {
    const elements = [];
    if (idx === 0) {
      elements.push({ tag: 'markdown', content: summaryMarkdown });
    } else {
      elements.push({
        tag: 'markdown',
        content: `续上表（本卡 ${chunk.length} 条，全量共 ${matchedItems.length} 条）`,
      });
    }

    if (chunk.length > 0) {
      if (hasAnyImages) {
        elements.push({
          tag: 'column_set',
          background_style: 'grey',
          horizontal_spacing: 'small',
          columns: [
            { tag: 'column', width: 'weighted', weight: 2, elements: [{ tag: 'markdown', content: '**平台 · 评分**' }] },
            { tag: 'column', width: 'weighted', weight: 3, elements: [{ tag: 'markdown', content: '**门店信息**' }] },
            { tag: 'column', width: 'weighted', weight: 5, elements: [{ tag: 'markdown', content: '**评价内容**' }] },
            { tag: 'column', width: 'weighted', weight: 2, elements: [{ tag: 'markdown', content: '**评价图片**' }] },
          ],
        });
        let lastCity = '';
        chunk.forEach((it, rowIdx) => {
          const curCity = (it.city || '').trim() || '其他城市';
          if (rule.splitByCity && curCity !== lastCity) {
            lastCity = curCity;
            const cityCnt = matchedItems.filter((x) => ((x.city || '').trim() || '其他城市') === curCity).length;
            elements.push({
              tag: 'markdown',
              content: `**📍 ${curCity}（本城共 ${cityCnt} 条）**`,
            });
          }
          const imgs = Array.isArray(it.images) ? it.images : [];
          const firstUrl = imgs[0] || '';
          const thumbKey = firstUrl ? itemImgKeys[firstUrl] : '';
          const baseShop = it.shopDisplay || formatShopDisplay(it.shopName, it.shopCode || it.poiId);
          const shopText = it.supervisor ? `${baseShop}（${it.supervisor}）` : baseShop;
          const rawText = String(it.content || '（无文字）').replace(/\n+/g, ' ').slice(0, 120);
          const thumbSize = estimateRowThumbSize(shopText, rawText);

          const imgElements = [];
          if (thumbKey) {
            imgElements.push({
              tag: 'img',
              img_key: thumbKey,
              preview: true,
              custom_width: thumbSize,
              alt: { tag: 'plain_text', content: '评价图片' },
            });
          } else if (imgs.length > 0) {
            imgElements.push({
              tag: 'markdown',
              content: `[${imgs.length}图](${imgs[0]})`,
            });
          } else {
            imgElements.push({ tag: 'markdown', content: '-' });
          }

          elements.push({
            tag: 'column_set',
            background_style: rowIdx % 2 === 1 ? 'grey' : 'default',
            horizontal_spacing: 'small',
            columns: [
              {
                tag: 'column',
                width: 'weighted',
                weight: 2,
                vertical_align: 'center',
                elements: [{ tag: 'markdown', content: `${String(it.platform || '-')} · **${it.score}分**` }],
              },
              {
                tag: 'column',
                width: 'weighted',
                weight: 3,
                vertical_align: 'center',
                elements: [{ tag: 'markdown', content: shopText }],
              },
              {
                tag: 'column',
                width: 'weighted',
                weight: 5,
                vertical_align: 'center',
                elements: [{ tag: 'markdown', content: rawText }],
              },
              {
                tag: 'column',
                width: 'weighted',
                weight: 2,
                vertical_align: 'center',
                elements: imgElements,
              },
            ],
          });
        });
      } else {
        elements.push({
          tag: 'table',
          page_size: 10,
          row_height: 'low',
          header_style: {
            text_align: 'left',
            text_size: 'normal',
            background_style: 'grey',
            bold: true,
          },
          columns: [
            { name: 'platform_score', display_name: '平台 · 评分', data_type: 'text' },
            { name: 'shop_info', display_name: '门店信息', data_type: 'text' },
            { name: 'comment_text', display_name: '评价内容', data_type: 'text' },
            { name: 'comment_images', display_name: '评价图片', data_type: 'text' },
          ],
          rows: chunk.map((it) => ({
            platform_score: `${String(it.platform || '-')} · ${it.score}分`,
            shop_info: it.shopDisplay || formatShopDisplay(it.shopName, it.shopCode || it.poiId),
            comment_text: String(it.content || '（无文字）').replace(/\n+/g, ' ').slice(0, 120),
            comment_images: '-',
          })),
        });
      }
    }

    if (imgKey && idx === totalChunks - 1) {
      elements.push({
        tag: 'img',
        img_key: imgKey,
        preview: true,
        alt: { tag: 'plain_text', content: `${rule.name}｜${dateStr} 外卖差评明细长图` },
      });
    }

    if (targetUrl && idx === totalChunks - 1) {
      elements.push({
        tag: 'button',
        text: { tag: 'plain_text', content: '打开完整差评明细表' },
        type: 'primary',
        behaviors: [{ type: 'open_url', default_url: targetUrl }],
      });
    }

    const pageSuffix = totalChunks > 1 ? ` (${idx + 1}/${totalChunks})` : '';
    return {
      msg_type: 'interactive',
      card: {
        schema: '2.0',
        header: {
          template: matchedItems.length > 0 ? 'red' : 'green',
          title: {
            tag: 'plain_text',
            content: `📢 ${rule.name}｜${dateStr} 外卖差评汇总与明细（${matchedItems.length}条）${pageSuffix}`,
          },
        },
        body: { elements },
      },
    };
  }

  // 动态按字节体积（28KB）与最大行数（50行）贪心装箱，尽量减少卡片拆分数量
  const chunks = [];
  if (matchedItems.length === 0) {
    chunks.push([]);
  } else {
    let current = [];
    for (const item of matchedItems) {
      const candidate = [...current, item];
      const testCard = buildSingleCard(candidate, chunks.length, 99);
      const bytes = encoder.encode(JSON.stringify(testCard)).length;
      if (current.length > 0 && (bytes > MAX_CARD_BYTES || candidate.length > MAX_ROWS_PER_CARD)) {
        chunks.push(current);
        current = [item];
      } else {
        current = candidate;
      }
    }
    if (current.length > 0) chunks.push(current);
  }

  return chunks.map((chunk, idx) => buildSingleCard(chunk, idx, chunks.length));
}

function buildSummaryTableCard(rule, dateStr, matchedItems) {
  // 按省份 + 平台聚合统计
  const statMap = {};
  for (const it of matchedItems) {
    const prov = it.province || '未知省份';
    if (!statMap[prov]) {
      statMap[prov] = { province: prov, total: 0, s1: 0, s2: 0, s3: 0 };
    }
    statMap[prov].total += 1;
    const sc = Number(it.score);
    if (sc === 1) statMap[prov].s1 += 1;
    else if (sc === 2) statMap[prov].s2 += 1;
    else if (sc === 3) statMap[prov].s3 += 1;
  }

  const rows = Object.values(statMap)
    .sort((a, b) => b.total - a.total)
    .map((r) => ({
      province: r.province,
      total: String(r.total),
      s1: String(r.s1),
      s2: String(r.s2),
      s3: String(r.s3),
    }));

  const elements = [
    {
      tag: 'markdown',
      content: `昨日（**${dateStr}**）**≤ ${rule.maxScore} 星** 汇总：共 **${matchedItems.length}** 条，覆盖 **${rows.length}** 个省份。`,
    },
    {
      tag: 'table',
      page_size: 15,
      row_height: 'low',
      header_style: {
        text_align: 'left',
        text_size: 'normal',
        background_style: 'grey',
        bold: true,
      },
      columns: [
        { name: 'province', display_name: '省份', data_type: 'text' },
        { name: 'total', display_name: '差评总数', data_type: 'text' },
        { name: 's1', display_name: '1分', data_type: 'text' },
        { name: 's2', display_name: '2分', data_type: 'text' },
        { name: 's3', display_name: '3分', data_type: 'text' },
      ],
      rows,
    },
  ];

  if (rule.bitableUrl) {
    elements.push({
      tag: 'button',
      text: { tag: 'plain_text', content: '查看多维表格全量明细' },
      type: 'primary',
      behaviors: [
        {
          type: 'open_url',
          default_url: rule.bitableUrl,
        },
      ],
    });
  }

  return {
    msg_type: 'interactive',
    card: {
      schema: '2.0',
      header: {
        template: 'blue',
        title: {
          tag: 'plain_text',
          content: `📊 ${rule.name}｜${dateStr} 外卖中差评汇总（${matchedItems.length}条）`,
        },
      },
      body: { elements },
    },
  };
}

async function computeFeishuSign(timestamp, secret) {
  const stringToSign = `${timestamp}\n${secret}`;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(stringToSign),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new Uint8Array(0));
  return btoa(String.fromCharCode(...new Uint8Array(sig)));
}

async function sendWebhook(webhookUrl, secret, payload, maxRetries = 2) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const body = { ...payload };
    if (secret && secret.trim()) {
      const ts = String(Math.floor(Date.now() / 1000));
      body.timestamp = ts;
      body.sign = await computeFeishuSign(ts, secret.trim());
    }
    const resp = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await resp.json();
    if (data.code === 0 || data.StatusCode === 0) {
      return data;
    }
    // 飞书自定义机器人频控限流（11232 / 9499 / HTTP 429）自动退避重试
    const isRateLimit = resp.status === 429 || data.code === 11232 || /frequency|limit/i.test(data.msg || '');
    if (isRateLimit && attempt < maxRetries) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    throw new Error(`飞书 Webhook 失败: ${data.msg || JSON.stringify(data)}`);
  }
}

function matchRuleProvince(item, ruleProvince) {
  const raw = (ruleProvince || '').trim();
  if (!raw) return true;
  const targets = raw.split(/[,，、\s]+/).filter(Boolean);
  const inferred = inferProvinceFromText(`${item.city || ''} ${item.shopName || ''}`);
  return targets.some(
    (t) =>
      (item.province && (item.province.includes(t) || t.includes(item.province))) ||
      (item.city && (item.city.includes(t) || t.includes(item.city))) ||
      (item.shopName && item.shopName.includes(t)) ||
      (inferred && (inferred.includes(t) || t.includes(inferred)))
  );
}

async function handlePushAll({ dateStr, items, createIsolatedSheets, selectedIndices }) {
  const { rules = [], bitable = {} } = await chrome.storage.local.get(['rules', 'bitable']);

  let tenantToken = '';
  let sheetMode = false;
  const creds = resolveEffectiveFeishuCreds(bitable);
  if (creds) {
    try {
      tenantToken = await getTenantAccessToken(creds.appId, creds.appSecret);
      if (createIsolatedSheets) sheetMode = true;
    } catch (err) {
      if (createIsolatedSheets) throw err;
      console.warn('[外卖差评推送] 获取飞书 token 失败，将降级为纯文本表格卡片:', err);
    }
  }

  const itemsToUse = items.map((it) => {
    if (!it.province || it.province === '未知省份') {
      const inf = inferProvinceFromText(`${it.city || ''} ${it.shopName || ''}`);
      if (inf) return { ...it, province: inf };
    }
    return it;
  });

  const results = [];
  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i];
    if (Array.isArray(selectedIndices) && !selectedIndices.includes(i)) {
      continue;
    }
    if (!rule.enabled || !rule.webhook) {
      results.push({ index: i, name: rule.name || '未命名', status: 'disabled_or_no_webhook', count: 0 });
      continue;
    }

    const matched = sortItemsByCitySummary(
      itemsToUse.filter((it) => {
        const sc = Number(it.score);
        const scoreOk = sc > 0 && sc <= Number(rule.maxScore || 3);
        const provOk = matchRuleProvince(it, rule.province);
        return scoreOk && provOk;
      })
    );

    if (matched.length === 0 && !rule.sendIfEmpty) {
      results.push({ index: i, name: rule.name, status: 'skipped_empty', count: 0 });
      continue;
    }

    const ruleWithLink = { ...rule };
    let csvSent = false;
    if (sheetMode && matched.length > 0) {
      if (rule.chatId && rule.chatId.trim()) {
        try {
          await uploadAndSendCsvToGroup(
            tenantToken,
            rule.chatId.trim(),
            rule.name,
            dateStr,
            matched
          );
          csvSent = true;
        } catch (err) {
          results.push({ index: i, name: rule.name, status: 'error', count: matched.length, error: err.message });
          continue;
        }
      } else {
        try {
          ruleWithLink._generatedSheetUrl = await createIsolatedSheetForRule(
            tenantToken,
            rule,
            dateStr,
            matched
          );
        } catch (err) {
          results.push({ index: i, name: rule.name, status: 'error', count: matched.length, error: err.message });
          continue;
        }
      }
    }

    let cards;
    if (rule.mode === 'summary') {
      cards = [buildSummaryTableCard(ruleWithLink, dateStr, matched)];
    } else if (rule.mode === 'image_only') {
      const imgKeys = [];
      if (matched.length > 0 && tenantToken && typeof OffscreenCanvas !== 'undefined') {
        const CHUNK_SIZE = 100;
        const totalPages = Math.ceil(matched.length / CHUNK_SIZE);
        for (let p = 0; p < totalPages; p++) {
          try {
            const slice = matched.slice(p * CHUNK_SIZE, (p + 1) * CHUNK_SIZE);
            const pngBlob = await renderDetailTablePngBlob(rule, dateStr, slice, {
              pageIndex: p,
              totalPages,
              totalAllCount: matched.length,
            });
            const k = await uploadImageToFeishu(tenantToken, pngBlob, `${dateStr}_${rule.name}_p${p + 1}.png`);
            imgKeys.push(k);
          } catch (err) {
            console.warn(`[外卖差评推送] ${rule.name} 第 ${p + 1} 段长图失败:`, err);
          }
        }
      }
      cards =
        imgKeys.length > 0
          ? buildSingleCardWithPagedImages(ruleWithLink, dateStr, matched, imgKeys)
          : [buildSummaryTableCard(ruleWithLink, dateStr, matched)];
    } else {
      let imgKey = '';
      let itemImgKeys = {};
      if (matched.length > 0 && tenantToken) {
        try {
          itemImgKeys = await uploadReviewThumbnails(tenantToken, matched);
        } catch (err) {
          console.warn(`[外卖差评推送] ${rule.name} 评价缩略图上传失败:`, err);
        }
        if (typeof OffscreenCanvas !== 'undefined') {
          try {
            const pngBlob = await renderDetailTablePngBlob(rule, dateStr, matched);
            imgKey = await uploadImageToFeishu(tenantToken, pngBlob, `${dateStr}_${rule.name}.png`);
          } catch (err) {
            console.warn(`[外卖差评推送] ${rule.name} 长图生成/上传失败:`, err);
          }
        }
      }
      cards = buildDetailCardsWithTable(ruleWithLink, dateStr, matched, { imgKey, itemImgKeys });
    }

    try {
      for (const card of cards) {
        await sendWebhook(rule.webhook, rule.secret, card);
        await new Promise((r) => setTimeout(r, 500));
      }
      results.push({
        index: i,
        name: rule.name,
        status: 'sent',
        count: matched.length,
        csvSent,
        sheetUrl: ruleWithLink._generatedSheetUrl || '',
      });
    } catch (err) {
      results.push({ index: i, name: rule.name, status: 'error', count: matched.length, error: err.message });
    }
  }

  return { sheetMode, results };
}
