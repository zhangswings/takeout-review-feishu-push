const dateInput = document.getElementById('dateInput');
const pillYesterday = document.getElementById('pillYesterday');
const pillDayBefore = document.getElementById('pillDayBefore');
const btnForceFetch = document.getElementById('btnForceFetch');
const btnOptions = document.getElementById('btnOptions');
const cacheHintEl = document.getElementById('cacheHint');
const kpiStripEl = document.getElementById('kpiStrip');
const kpiTotalEl = document.getElementById('kpiTotal');
const kpiSevereEl = document.getElementById('kpiSevere');
const kpiProvEl = document.getElementById('kpiProv');
const rulesListEl = document.getElementById('rulesList');
const provSummaryHintEl = document.getElementById('provSummaryHint');
const statusBannerEl = document.getElementById('statusBanner');
const btnCopyRaw = document.getElementById('btnCopyRaw');
const btnExportCsv = document.getElementById('btnExportCsv');
const btnMainAction = document.getElementById('btnMainAction');

const TEST_WEBHOOK = '';
const TEST_SECRET = '';

function mkRule(name, province, mode = 'detail', sendIfEmpty = false, enabled = false) {
  return {
    name,
    enabled,
    mode,
    province,
    maxScore: 3,
    webhook: TEST_WEBHOOK,
    secret: TEST_SECRET,
    chatId: '',
    bitableUrl: '',
    sendIfEmpty,
  };
}

const DEFAULT_FALLBACK_RULES = [
  // 1. 华北/华中/西北 8 个单省群
  mkRule('北京分公司', '北京', 'detail', false, true),
  mkRule('山东分公司', '山东'),
  mkRule('天津分公司', '天津'),
  mkRule('河北分公司', '河北'),
  mkRule('湖北分公司', '湖北'),
  mkRule('河南分公司', '河南'),
  mkRule('山西分公司', '山西'),
  mkRule('陕西分公司', '陕西'),
  // 2. 华东 3 个单省群
  mkRule('上海分公司', '上海', 'detail', false, true),
  mkRule('江苏分公司', '江苏'),
  mkRule('浙江分公司', '浙江'),
  // 3. 华南 2 省合并群
  mkRule('广东+福建分公司', '广东,福建'),
  // 4. 其余 18 省区合并群
  mkRule(
    '其他省区合并群（18省区）',
    '新疆,安徽,江西,内蒙古,湖南,甘肃,辽宁,四川,宁夏,广西,西藏,云南,吉林,重庆,贵州,海南,黑龙江,青海'
  ),
  // 5. 全国汇总群
  mkRule('全国外卖差评汇总群', '', 'summary', true, true),
];

let rules = [];
let selectedIndices = new Set();
let cachedItems = [];
let dataReady = false;
let pushResultsMap = {};

function formatOffsetDate(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function setBanner(text, type = '') {
  statusBannerEl.className = `banner ${type}`.trim();
  statusBannerEl.textContent = text;
}

const POPUP_PROVINCE_LIST = [
  '北京', '上海', '天津', '重庆', '山东', '江苏', '浙江', '广东', '福建',
  '河北', '湖北', '河南', '山西', '陕西', '新疆', '安徽', '江西', '内蒙古',
  '湖南', '甘肃', '辽宁', '四川', '宁夏', '广西', '西藏', '云南', '吉林',
  '贵州', '海南', '黑龙江', '青海',
];
const POPUP_CITY_MAP = [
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

function inferProvincePopup(text) {
  if (!text) return '';
  for (const p of POPUP_PROVINCE_LIST) {
    if (text.includes(p)) return p;
  }
  for (const [prov, cities] of POPUP_CITY_MAP) {
    for (const c of cities) {
      if (text.includes(c)) return prov;
    }
  }
  return '';
}

function matchRuleItems(rule, items) {
  const raw = (rule.province || '').trim();
  const targets = raw ? raw.split(/[,，、\s]+/).filter(Boolean) : [];
  return items.filter((it) => {
    const sc = Number(it.score);
    const sOk = sc > 0 && sc <= Number(rule.maxScore || 3);
    const inferred = inferProvincePopup(`${it.city || ''} ${it.shopName || ''}`);
    const pOk =
      targets.length === 0 ||
      targets.some(
        (t) =>
          (it.province && (it.province.includes(t) || t.includes(it.province))) ||
          (it.city && (it.city.includes(t) || t.includes(it.city))) ||
          (it.shopName && it.shopName.includes(t)) ||
          (inferred && (inferred.includes(t) || t.includes(inferred)))
      );
    return sOk && pOk;
  });
}

function wrapTextLines(ctx, text, maxWidth, maxLines = 4) {
  const chars = Array.from(String(text || '').replace(/\r?\n/g, ' '));
  const lines = [];
  let line = '';
  for (const ch of chars) {
    const test = line + ch;
    if (ctx.measureText(test).width > maxWidth && line.length > 0) {
      lines.push(line);
      line = ch;
      if (lines.length >= maxLines) break;
    } else {
      line = test;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.length === maxLines && chars.join('').length > lines.join('').length) {
    lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + '…';
  }
  return lines.length > 0 ? lines : ['—'];
}

function cleanShopNamePopup(rawName) {
  const raw = String(rawName || '').trim();
  const m = raw.match(/^(.*?)\s*夸父炸串\s*[（(](.+?)[）)]\s*$/);
  if (m) {
    const prefix = m[1].trim();
    const inner = m[2].trim();
    return prefix ? `${prefix} ${inner}` : inner;
  }
  return raw.replace(/夸父炸串\s*[（(]?/, '').replace(/[）)]$/, '').trim() || raw;
}

function formatShopDisplayPopup(it) {
  if (it.shopDisplay) return it.shopDisplay;
  const cleaned = cleanShopNamePopup(it.shopName);
  const code = String(it.shopCode || it.poiId || '').trim();
  if (!code || /^\d{3,}/.test(cleaned) || cleaned.startsWith(code)) return cleaned;
  return `${code} ${cleaned}`;
}

function sortItemsByCityPopup(items) {
  const cityCounts = {};
  for (const it of items) {
    const c = (it.city || '').trim() || '其他城市';
    cityCounts[c] = (cityCounts[c] || 0) + 1;
  }
  return [...items].sort((a, b) => {
    const ca = (a.city || '').trim() || '其他城市';
    const cb = (b.city || '').trim() || '其他城市';
    if (cityCounts[cb] !== cityCounts[ca]) return cityCounts[cb] - cityCounts[ca];
    if (ca !== cb) return ca.localeCompare(cb, 'zh-CN');
    const sa = Number(a.score) || 99;
    const sb = Number(b.score) || 99;
    if (sa !== sb) return sa - sb;
    return formatShopDisplayPopup(a).localeCompare(formatShopDisplayPopup(b), 'zh-CN');
  });
}

async function renderTablePngBlob(rule, dateStr, items) {
  let scale = 2;
  const W = 980;
  const padX = 24;
  const headerH = 86;
  const theadH = 38;
  const footerH = 34;
  const MAX_PNG_ROWS = 120;

  const sortedAll = sortItemsByCityPopup(items);
  const truncated = sortedAll.length > MAX_PNG_ROWS;
  const sorted = truncated ? sortedAll.slice(0, MAX_PNG_ROWS) : sortedAll;

  // 并发拉取每条评价首张图片缩略图
  const thumbMap = new Map();
  await Promise.all(
    sorted.map(async (it, idx) => {
      if (!Array.isArray(it.images) || it.images.length === 0) return;
      try {
        const resp = await fetch(it.images[0]);
        if (!resp.ok) return;
        const blob = await resp.blob();
        const bmp = await createImageBitmap(blob);
        thumbMap.set(idx, bmp);
      } catch {
        // 拉图失败时降级为文字标记
      }
    })
  );

  // 预计算每行高度
  const tmpCanvas = document.createElement('canvas');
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
    const shopLines = wrapTextLines(tctx, formatShopDisplayPopup(it), cols[1].w - 16, 2);
    const contentLines = wrapTextLines(tctx, it.content || '（无文字评价）', cols[2].w - 16, 3);
    const hasThumb = thumbMap.has(idx);
    const maxL = Math.max(shopLines.length, contentLines.length, 1);
    const rowH = Math.max(hasThumb ? 64 : 42, maxL * 20 + 16);
    return { it, idx, shopLines, contentLines, rowH };
  });

  const totalRowsH = rowMetas.reduce((acc, r) => acc + r.rowH, 0);
  const H = headerH + theadH + totalRowsH + footerH + 16;
  if (H * scale > 30000) scale = 1; // 防止超出 Chrome Canvas 32767px 物理高度上限

  const canvas = document.createElement('canvas');
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  // 背景
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // 顶部深蓝渐变横幅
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
  ctx.fillText(`${rule.name}｜${dateStr} 外卖差评明细（共 ${sortedAll.length} 条）`, padX, 36);

  ctx.fillStyle = 'rgba(255,255,255,0.86)';
  ctx.font = '12.5px -apple-system, "PingFang SC", sans-serif';
  ctx.fillText(
    `1分 ${s1} · 2分 ${s2} · 3分 ${s3}  ｜  城市汇总：${cityTopStr || '暂无'}  ｜  ${platStr || ''}`,
    padX,
    64
  );

  // 表头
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

  // 数据行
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

    // 底部分割线
    ctx.strokeStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.moveTo(0, y + rowH);
    ctx.lineTo(W, y + rowH);
    ctx.stroke();

    y += rowH;
  }

  // 页脚
  ctx.fillStyle = '#94a3b8';
  ctx.font = '11.5px -apple-system, "PingFang SC", sans-serif';
  const footNote = truncated
    ? `外卖差评飞书推送助手 · 生成日期 ${dateStr}（全量 ${sortedAll.length} 条，长图展示前 ${MAX_PNG_ROWS} 条，完整请导出 CSV）`
    : `外卖差评飞书推送助手 · 生成日期 ${dateStr}`;
  ctx.fillText(footNote, padX, H - 14);

  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'));
}

async function copyOrDownloadRuleImage(rule) {
  const matched = matchRuleItems(rule, cachedItems);
  if (matched.length === 0) {
    setBanner(`「${rule.name}」今日无匹配差评，无需生成图片`, 'err');
    return;
  }
  setBanner(`正在渲染「${rule.name}」高清表格图（${matched.length} 条）...`, 'loading');
  const blob = await renderTablePngBlob(rule, dateInput.value, matched);
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    setBanner(`✓ 已复制「${rule.name}」高清表格图，去飞书群 Ctrl/Cmd+V 粘贴即可`, 'ok');
  } catch (err) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${dateInput.value}_${rule.name}_差评(${matched.length}条).png`;
    a.click();
    setBanner(`已下载「${rule.name}」高清表格 PNG 图片`, 'ok');
  }
}

function renderRules() {
  rulesListEl.innerHTML = '';
  const enabledRules = rules.filter((r) => r.enabled);
  if (enabledRules.length === 0) {
    rulesListEl.innerHTML = '<div style="color:#6b7280;font-size:12px;padding:8px;">暂无已启用的推送群规则，请点击右上角「⚙️ 配置」开启。</div>';
    return;
  }

  rules.forEach((r, idx) => {
    if (!r.enabled) return;
    const matchedCnt = dataReady ? matchRuleItems(r, cachedItems).length : null;
    const res = pushResultsMap[idx];

    const row = document.createElement('div');
    row.className = 'rule-row';
    const checked = selectedIndices.has(idx);
    const modeLabel = r.mode === 'summary' ? '汇总卡片' : r.mode === 'image_only' ? '单卡长图' : '明细表格';
    const provLabel = r.province || '全国';
    const scoreLabel = `≤${r.maxScore || 3}星`;

    let rightHtml = '';
    if (matchedCnt !== null) {
      const badgeCls = matchedCnt > 0 ? 'cnt-badge has' : 'cnt-badge ok';
      rightHtml += `<button class="mini-img-btn" data-img="${idx}" ${matchedCnt === 0 ? 'disabled' : ''} title="生成高清表格图并复制到剪贴板">🖼️ 复制图</button>`;
      rightHtml += `<span class="${badgeCls}">${matchedCnt} 条</span>`;
    } else {
      rightHtml += `<span class="cnt-badge">${r.enabled ? '待拉取' : '已停用'}</span>`;
    }
    if (res) {
      if (res.status === 'sent') {
        rightHtml += `<span class="rule-state sent">✓ 已推送</span>`;
      } else if (res.status === 'skipped_empty') {
        rightHtml += `<span class="rule-state">0条跳过</span>`;
      } else if (res.status === 'error') {
        rightHtml += `<span class="rule-state err" title="${res.error || ''}">✗ 失败</span>`;
      }
    }

    row.innerHTML = `
      <div class="rule-left">
        <input type="checkbox" ${checked ? 'checked' : ''} ${!r.enabled ? 'disabled' : ''}>
        <div style="min-width:0;">
          <div class="rule-name">${r.name || '未命名群'}</div>
          <div class="rule-meta">
            <span class="chip mode">${modeLabel}</span>
            <span class="chip">${provLabel}</span>
            <span class="chip">${scoreLabel}</span>
          </div>
        </div>
      </div>
      <div class="rule-right">${rightHtml}</div>
    `;

    const imgBtn = row.querySelector('[data-img]');
    if (imgBtn) {
      imgBtn.onclick = () => copyOrDownloadRuleImage(r);
    }

    const cb = row.querySelector('input[type="checkbox"]');
    cb.onchange = () => {
      if (cb.checked) selectedIndices.add(idx);
      else selectedIndices.delete(idx);
      updateActionButtons();
    };
    rulesListEl.appendChild(row);
  });
}

function updateActionButtons() {
  if (!dataReady) {
    btnMainAction.textContent = '1. 拉取并预览';
    btnMainAction.disabled = false;
    btnExportCsv.disabled = true;
    return;
  }
  const selCount = selectedIndices.size;
  btnMainAction.textContent = `2. 推送到已选群 (${selCount})`;
  btnMainAction.disabled = selCount === 0;
  btnExportCsv.disabled = cachedItems.length === 0 || selCount === 0;
}

async function checkLocalCacheForDate(dateStr) {
  dataReady = false;
  cachedItems = [];
  pushResultsMap = {};
  kpiStripEl.style.display = 'none';
  provSummaryHintEl.textContent = '';

  const todayStr = formatOffsetDate(0);
  if (dateStr > todayStr) {
    cacheHintEl.textContent = '日期超出范围';
    setBanner('不能选择今日以后的日期', 'err');
    renderRules();
    btnMainAction.disabled = true;
    btnForceFetch.disabled = true;
    btnExportCsv.disabled = true;
    return;
  }
  btnForceFetch.disabled = false;

  const cacheKey = `cache_v2_${dateStr}`;
  const stored = await chrome.storage.local.get([cacheKey]);
  if (Array.isArray(stored[cacheKey])) {
    applyLoadedData(stored[cacheKey], true);
  } else {
    cacheHintEl.textContent = `${dateStr} 未缓存 · 需拉取`;
    setBanner('点击「1. 拉取并预览」获取该日期差评数据');
    renderRules();
    updateActionButtons();
  }
}

function applyLoadedData(items, fromCache) {
  // 对缓存中旧的 "未知省份" 条目实时按门店名/城市补全省份
  cachedItems = items.map((it) => {
    if (!it.province || it.province === '未知省份') {
      const inferred = inferProvincePopup(`${it.city || ''} ${it.shopName || ''}`);
      if (inferred) return { ...it, province: inferred };
    }
    return it;
  });
  dataReady = true;

  const provSet = new Set();
  let severe = 0;
  for (const it of cachedItems) {
    if (it.province) provSet.add(it.province);
    if (Number(it.score) === 1) severe += 1;
  }

  kpiTotalEl.textContent = String(cachedItems.length);
  kpiSevereEl.textContent = String(severe);
  kpiProvEl.textContent = String(provSet.size);
  kpiStripEl.style.display = 'grid';

  cacheHintEl.textContent = fromCache
    ? `${dateInput.value} 已命中本地缓存（${cachedItems.length} 条）`
    : `${dateInput.value} 已实时拉取并缓存（${cachedItems.length} 条）`;
  provSummaryHintEl.textContent = `共 ${provSet.size} 个省市`;

  setBanner(
    fromCache
      ? `已加载本地缓存（${cachedItems.length} 条），可直接推送或点右上角「↻ 强制刷新」`
      : `拉取完成：共 ${cachedItems.length} 条中差评，已自动缓存`,
    'ok'
  );
  renderRules();
  updateActionButtons();
  const hasUnknownPlat = cachedItems.some((it) => it.platform === '外卖平台' || String(it.platform).startsWith('渠道('));
  btnCopyRaw.style.display = hasUnknownPlat ? 'inline-block' : 'none';
}

btnCopyRaw.onclick = async () => {
  const { lastFirstRaw } = await chrome.storage.local.get(['lastFirstRaw']);
  if (!lastFirstRaw) {
    setBanner('暂无原始字段缓存，请先点一次「↻ 强制刷新」', 'err');
    return;
  }
  await navigator.clipboard.writeText(JSON.stringify(lastFirstRaw, null, 2));
  setBanner('✓ 已复制第1条原始 JSON，直接粘贴发我即可对齐平台字段', 'ok');
};

async function runFetch(forceRefresh) {
  if (dateInput.value > formatOffsetDate(0)) {
    setBanner('不能拉取今日以后的评价数据', 'err');
    return;
  }
  try {
    btnMainAction.disabled = true;
    btnForceFetch.disabled = true;
    pushResultsMap = {};
    setBanner('正在后台自动签名并拉取美团评价数据（无需切换标签页）...', 'loading');

    const resp = await chrome.runtime.sendMessage({
      type: 'FETCH_COMMENTS',
      payload: { dateStr: dateInput.value, forceRefresh },
    });
    if (!resp.ok) throw new Error(resp.error);

    const { items, fromCache, firstRaw } = resp.data;
    if (firstRaw) console.log('[外卖差评助手] 原始第1条:', firstRaw);
    applyLoadedData(items || [], fromCache);
  } catch (err) {
    setBanner('拉取失败：' + err.message + '（请确认浏览器已登录 pos.meituan.com）', 'err');
    btnMainAction.disabled = false;
  } finally {
    btnForceFetch.disabled = false;
  }
}

async function runPush() {
  try {
    btnMainAction.disabled = true;
    btnForceFetch.disabled = true;
    setBanner('正在向已选飞书群推送表格卡片...', 'loading');

    const resp = await chrome.runtime.sendMessage({
      type: 'PUSH_ALL',
      payload: {
        dateStr: dateInput.value,
        items: cachedItems,
        createIsolatedSheets: false,
        selectedIndices: Array.from(selectedIndices),
      },
    });
    if (!resp.ok) throw new Error(resp.error);

    pushResultsMap = {};
    let sentCnt = 0;
    let errCnt = 0;
    let disabledCnt = 0;
    let emptyCnt = 0;
    for (const r of resp.data.results) {
      pushResultsMap[r.index] = r;
      if (r.status === 'sent') sentCnt += 1;
      else if (r.status === 'error') errCnt += 1;
      else if (r.status === 'disabled_or_no_webhook') disabledCnt += 1;
      else if (r.status === 'skipped_empty') emptyCnt += 1;
    }

    renderRules();
    if (errCnt > 0) {
      const firstErr = resp.data.results.find((r) => r.status === 'error')?.error || '';
      setBanner(
        `推送完成：成功 ${sentCnt} 个群，失败 ${errCnt} 个群${firstErr ? `（${firstErr}）` : ''}`,
        'err'
      );
    } else if (sentCnt === 0) {
      setBanner(
        `未发送任何群（${disabledCnt} 个未启用/缺Webhook，${emptyCnt} 个无匹配差评），请检查「⚙️ 配置」`,
        'err'
      );
    } else {
      setBanner(`全部推送成功：共发送 ${sentCnt} 个飞书群`, 'ok');
    }
  } catch (err) {
    setBanner('推送失败：' + err.message, 'err');
  } finally {
    btnForceFetch.disabled = false;
    updateActionButtons();
  }
}

btnMainAction.onclick = () => {
  if (!dataReady) runFetch(false);
  else runPush();
};

btnForceFetch.onclick = () => runFetch(true);
btnOptions.onclick = () => chrome.runtime.openOptionsPage();

btnExportCsv.onclick = () => {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  let exported = 0;
  selectedIndices.forEach((idx) => {
    const r = rules[idx];
    if (!r) return;
    const matched = matchRuleItems(r, cachedItems).sort((a, b) => Number(a.score) - Number(b.score));
    if (matched.length === 0) return;

    const header = ['评价日期', '外卖平台', '省份', '城市', '关联门店', '外卖门店ID', '商家评分', '评价内容'];
    const lines = [
      header.map(esc).join(','),
      ...matched.map((it) =>
        [it.commentTime || dateInput.value, it.platform, it.province, it.city, it.shopName, it.poiId, it.score, it.content]
          .map(esc)
          .join(',')
      ),
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${dateInput.value}_${r.name}_差评(${matched.length}条).csv`;
    a.click();
    exported += 1;
  });
  setBanner(`已导出 ${exported} 份独立 CSV 文件到本地下载目录`, 'ok');
};

function syncDatePills() {
  const y1 = formatOffsetDate(-1);
  const y2 = formatOffsetDate(-2);
  pillYesterday.classList.toggle('active', dateInput.value === y1);
  pillDayBefore.classList.toggle('active', dateInput.value === y2);
}

pillYesterday.onclick = () => {
  dateInput.value = formatOffsetDate(-1);
  syncDatePills();
  checkLocalCacheForDate(dateInput.value);
};

pillDayBefore.onclick = () => {
  dateInput.value = formatOffsetDate(-2);
  syncDatePills();
  checkLocalCacheForDate(dateInput.value);
};

dateInput.onchange = () => {
  syncDatePills();
  checkLocalCacheForDate(dateInput.value);
};

async function init() {
  dateInput.max = formatOffsetDate(0);
  dateInput.value = formatOffsetDate(-1);
  syncDatePills();
  let stored = await chrome.storage.local.get(['rules']);
  rules = Array.isArray(stored.rules) && stored.rules.length > 0 ? stored.rules : DEFAULT_FALLBACK_RULES;
  if (!Array.isArray(stored.rules) || stored.rules.length === 0) {
    await chrome.storage.local.set({ rules });
  }
  rules.forEach((r, idx) => {
    if (r.enabled) selectedIndices.add(idx);
  });
  await checkLocalCacheForDate(dateInput.value);
}

init();
