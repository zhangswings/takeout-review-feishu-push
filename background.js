// Background Service Worker: 处理飞书多维表格写入与飞书表格卡片推送

const PROD_TEST_WEBHOOK = '';
const PROD_TEST_SECRET = '';

function mkDefaultRule(name, province, mode = 'detail', sendIfEmpty = false, enabled = false) {
  return {
    name,
    enabled,
    mode,
    province,
    maxScore: 3,
    webhook: PROD_TEST_WEBHOOK,
    secret: PROD_TEST_SECRET,
    chatId: '',
    bitableUrl: '',
    sendIfEmpty,
  };
}

const DEFAULT_NATIONAL_RULES = [
  mkDefaultRule('北京分公司', '北京', 'detail', false, true),
  mkDefaultRule('山东分公司', '山东'),
  mkDefaultRule('天津分公司', '天津'),
  mkDefaultRule('河北分公司', '河北'),
  mkDefaultRule('湖北分公司', '湖北'),
  mkDefaultRule('河南分公司', '河南'),
  mkDefaultRule('山西分公司', '山西'),
  mkDefaultRule('陕西分公司', '陕西'),
  mkDefaultRule('上海分公司', '上海', 'detail', false, true),
  mkDefaultRule('江苏分公司', '江苏'),
  mkDefaultRule('浙江分公司', '浙江'),
  mkDefaultRule('广东+福建分公司', '广东,福建'),
  mkDefaultRule(
    '其他省区合并群（18省区）',
    '新疆,安徽,江西,内蒙古,湖南,甘肃,辽宁,四川,宁夏,广西,西藏,云南,吉林,重庆,贵州,海南,黑龙江,青海'
  ),
  mkDefaultRule('全国外卖差评汇总群', '', 'summary', true, true),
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

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== 'daily_wmt_push') return;
  const { schedule = {}, rules = [] } = await chrome.storage.local.get(['schedule', 'rules']);
  if (!schedule.enabled) return;
  const now = new Date();
  const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const pad = (n) => String(n).padStart(2, '0');
  const dateStr = `${yest.getFullYear()}-${pad(yest.getMonth() + 1)}-${pad(yest.getDate())}`;
  try {
    const { items } = await handleFetchComments({ dateStr, forceRefresh: false });
    await handlePushAll({ dateStr, items, createIsolatedSheets: false });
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

function normalizeItem(raw) {
  const shopName = raw.poiName || raw.shopName || raw.wmPoiName || raw.storeName || `门店(${raw.poiId || ''})`;
  const city = raw.cityName || raw.city || '';
  const explicitProv = raw.provinceName || raw.province || raw.poiProvince || raw.regionName || '';
  const inferred = inferProvinceFromText(`${explicitProv} ${city} ${shopName}`);
  return {
    province: explicitProv || inferred || '未知省份',
    city,
    shopName,
    poiId: raw.poiId || raw.wmPoiId || '',
    platform: extractPlatform(raw),
    score: extractScore(raw),
    content: raw.commentContent || raw.content || raw.comment || '（无文字评价）',
    commentTime: raw.commentTime || raw.commentTimeStr || raw.createTimeStr || raw.commentDate || '',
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
        url: 'https://pos.meituan.com/web/operation/comment-detail#/rms-takeout/comment-detail',
        active: false,
      });
      tempTabId = created.id;
      await waitForTabComplete(tempTabId);
      targetTab = created;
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
  const header = ['评价日期', '外卖平台', '省份', '城市', '关联门店', '外卖门店ID', '商家评分', '评价内容'];
  const lines = [
    header.map(esc).join(','),
    ...matchedItems.map((it) =>
      [
        it.commentTime || dateStr,
        it.platform,
        it.province,
        it.city,
        it.shopName,
        it.poiId,
        it.score,
        it.content,
      ]
        .map(esc)
        .join(',')
    ),
  ];
  return '\uFEFF' + lines.join('\n');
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

function buildDetailCardsWithTable(rule, dateStr, matchedItems) {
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

    const shop = it.shopName || '未知门店';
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
  const summaryMarkdown =
    `**统计范围**：${scopeText} ｜ **星级**：≤ ${rule.maxScore} 星\n` +
    `**差评总数**：**${matchedItems.length}** 条（1分 **${s1}** · 2分 **${s2}** · 3分 **${s3}**）\n` +
    `**平台分布**：${platLine}` +
    (topShops ? `\n**差评较多门店 TOP5**：\n${topShops}` : '');

  const targetUrl = rule._generatedSheetUrl || rule.bitableUrl;
  const MAX_CARD_BYTES = 28000; // 飞书单卡 30KB 上限，留 ~2.7KB 安全余量（含签名字段）
  const MAX_ROWS_PER_CARD = 50;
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
          { name: 'platform', display_name: '平台', data_type: 'text' },
          { name: 'city_shop', display_name: '城市 / 门店', data_type: 'text' },
          { name: 'score', display_name: '评分', data_type: 'text' },
          { name: 'comment_text', display_name: '评价内容', data_type: 'text' },
        ],
        rows: chunk.map((it) => ({
          platform: String(it.platform || '-'),
          city_shop: `${it.city ? it.city + ' · ' : ''}${it.shopName}`,
          score: `${it.score}分`,
          comment_text: String(it.content || '（无文字）').replace(/\n+/g, ' ').slice(0, 120),
        })),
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

async function sendWebhook(webhookUrl, secret, payload) {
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
  if (data.code !== 0 && data.StatusCode !== 0) {
    throw new Error(`飞书 Webhook 失败: ${data.msg || JSON.stringify(data)}`);
  }
  return data;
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
  if (createIsolatedSheets && bitable.appId && bitable.appSecret) {
    tenantToken = await getTenantAccessToken(bitable.appId, bitable.appSecret);
    sheetMode = true;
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

    const matched = itemsToUse
      .filter((it) => {
        const sc = Number(it.score);
        const scoreOk = sc > 0 && sc <= Number(rule.maxScore || 3);
        const provOk = matchRuleProvince(it, rule.province);
        return scoreOk && provOk;
      })
      .sort((a, b) => Number(a.score) - Number(b.score));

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

    const cards =
      rule.mode === 'summary'
        ? [buildSummaryTableCard(ruleWithLink, dateStr, matched)]
        : buildDetailCardsWithTable(ruleWithLink, dateStr, matched);

    try {
      for (const card of cards) {
        await sendWebhook(rule.webhook, rule.secret, card);
        await new Promise((r) => setTimeout(r, 300));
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
