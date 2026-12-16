const sidebarListEl = document.getElementById('sidebarList');
const inspectorEl = document.getElementById('inspectorPanel');
const searchInputEl = document.getElementById('searchInput');
const ruleCountBadgeEl = document.getElementById('ruleCountBadge');
const dirtyPillEl = document.getElementById('dirtyPill');
const btnAddRule = document.getElementById('btnAddRule');
const btnSave = document.getElementById('btnSave');
const btnResetDefault = document.getElementById('btnResetDefault');
const btnExport = document.getElementById('btnExport');
const btnImport = document.getElementById('btnImport');
const importFile = document.getElementById('importFile');
const schedEnabledEl = document.getElementById('schedEnabled');
const schedTimeEl = document.getElementById('schedTime');
const schedWorkdaysOnlyEl = document.getElementById('schedWorkdaysOnly');
const schedMonday3DaysEl = document.getElementById('schedMonday3Days');
const toastEl = document.getElementById('toast');

let rules = [];
let activeIdx = 0;
let searchTerm = '';
let toastTimer = null;

function mkRule(name, province, mode = 'detail', sendIfEmpty = false, enabled = false, splitByCity = false) {
  return {
    name,
    enabled,
    mode,
    province,
    maxScore: 3,
    splitByCity,
    webhook: '',
    secret: '',
    chatId: '',
    bitableUrl: '',
    sendIfEmpty,
  };
}

const DEFAULT_RULES = [
  mkRule('北京分公司', '北京', 'detail', false, true, false),
  mkRule('山东分公司', '山东', 'detail', false, false, false),
  mkRule('津冀外卖群', '天津,河北', 'detail', false, false, false),
  mkRule('河北分公司', '河北', 'detail', false, false, false),
  mkRule('鄂豫分公司外卖沟通群', '湖北,河南', 'detail', false, false, false),
  mkRule('河南分公司', '河南', 'detail', false, false, false),
  mkRule('山西分公司', '山西', 'detail', false, false, false),
  mkRule('陕西分公司', '陕西', 'detail', false, false, false),
  mkRule('上海分公司', '上海', 'detail', false, true, false),
  mkRule('江苏分公司', '江苏', 'detail', false, false, false),
  mkRule('浙江分公司', '浙江', 'detail', false, false, true),
  mkRule('广东+福建分公司', '广东,福建', 'detail', false, false, true),
  mkRule(
    '其他省区合并群（18省区）',
    '新疆,安徽,江西,内蒙古,湖南,甘肃,辽宁,四川,宁夏,广西,西藏,云南,吉林,重庆,贵州,海南,黑龙江,青海'
  ),
  mkRule('全国外卖差评汇总群', '', 'summary', true, true, false),
];

function showToast(text, isErr = false) {
  toastEl.textContent = text;
  toastEl.className = `toast show ${isErr ? 'err' : ''}`.trim();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.className = 'toast';
  }, 2800);
}

function markDirty(flag = true) {
  dirtyPillEl.classList.toggle('show', flag);
}

// Tabs switching
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
  };
});

function renderSidebar() {
  ruleCountBadgeEl.textContent = String(rules.length);
  sidebarListEl.innerHTML = '';

  const kw = searchTerm.trim().toLowerCase();
  rules.forEach((r, idx) => {
    if (kw) {
      const hay = `${r.name} ${r.province}`.toLowerCase();
      if (!hay.includes(kw)) return;
    }

    const item = document.createElement('div');
    item.className = `nav-item ${idx === activeIdx ? 'active' : ''}`.trim();

    const hasHook = r.webhook && r.webhook.startsWith('https://');
    const dotCls = !r.enabled ? '' : hasHook ? 'ok' : 'warn';
    const subText = r.province ? r.province : '全国全量汇总';
    const modeTag = r.mode === 'summary' ? '汇总' : r.mode === 'image_only' ? '单卡长图' : `≤${r.maxScore || 3}星`;

    item.innerHTML = `
      <div class="nav-left">
        <span class="dot ${dotCls}"></span>
        <div style="min-width:0;">
          <div class="nav-name">${r.name || '未命名群'}</div>
          <div class="nav-sub">${subText}</div>
        </div>
      </div>
      <span class="nav-tag">${modeTag}</span>
    `;
    item.onclick = () => {
      activeIdx = idx;
      renderSidebar();
      renderInspector();
    };
    sidebarListEl.appendChild(item);
  });
}

function escAttr(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderInspector() {
  if (rules.length === 0) {
    inspectorEl.innerHTML =
      '<div style="color:#64748b;padding:40px 0;text-align:center;">暂无规则，请点击左侧「+」新增群规则。</div>';
    return;
  }
  if (activeIdx >= rules.length) activeIdx = 0;
  const r = rules[activeIdx];

  const webhookOk = r.webhook && r.webhook.startsWith('https://open.feishu.cn/');
  const provTokens = (r.province || '')
    .split(/[,，、\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const pillsHtml =
    provTokens.length > 0
      ? provTokens.map((p) => `<span class="prov-pill">${p}</span>`).join('')
      : '<span class="prov-pill">全国全量（不限省份）</span>';

  inspectorEl.innerHTML = `
    <div class="insp-head">
      <div class="insp-title">
        <input type="checkbox" data-k="enabled" ${r.enabled ? 'checked' : ''} style="width:17px;height:17px;accent-color:var(--accent);cursor:pointer;" title="启用/停用该规则">
        <span id="inspHeaderTitle">${r.name || '未命名群'}</span>
      </div>
      <div class="insp-actions">
        <button class="btn sm" id="btnTestConn">测试连接</button>
        <button class="btn sm" id="btnDupRule">复制</button>
        <button class="btn sm danger" id="btnDelRule">删除</button>
      </div>
    </div>

    <div class="section-block">
      <div class="section-title">1. 基础路由与过滤条件</div>
      <div class="grid-2">
        <div>
          <label class="field-lbl">群名称（展示在飞书卡片标题）</label>
          <input type="text" data-k="name" value="${escAttr(r.name)}" placeholder="如：上海分公司">
        </div>
        <div>
          <label class="field-lbl">推送形式</label>
          <select data-k="mode">
            <option value="detail" ${r.mode === 'detail' ? 'selected' : ''}>汇总 + 列表明细（含行内小图）</option>
            <option value="image_only" ${r.mode === 'image_only' ? 'selected' : ''}>单卡分段长图（每100条1图，全量1张卡）</option>
            <option value="summary" ${r.mode === 'summary' ? 'selected' : ''}>全国/全量分省汇总统计表</option>
          </select>
        </div>
        <div>
          <label class="field-lbl">匹配省/直辖市（多省用逗号分隔，留空=全国）</label>
          <input type="text" data-k="province" value="${escAttr(r.province)}" placeholder="如：广东,福建">
        </div>
        <div>
          <label class="field-lbl">星级阈值</label>
          <select data-k="maxScore">
            <option value="3" ${Number(r.maxScore || 3) === 3 ? 'selected' : ''}>≤ 3 星（1~3分中差评）</option>
            <option value="2" ${Number(r.maxScore) === 2 ? 'selected' : ''}>≤ 2 星（1~2分严重差评）</option>
            <option value="1" ${Number(r.maxScore) === 1 ? 'selected' : ''}>仅 1 星</option>
          </select>
        </div>
        <div class="full">
          <div style="font-size:11.5px;color:var(--muted);">已识别路由标签（自动匹配门店名称与城市）：</div>
          <div id="provPillsBox" class="pills-preview">${pillsHtml}</div>
        </div>
      </div>
    </div>

    <div class="section-block">
      <div class="section-title" style="display:flex;justify-content:space-between;align-items:center;">
        <span>2. 飞书机器人接入</span>
        <a href="https://onepiece-group.feishu.cn/wiki/N0u3wkgpXiWzsNkxgvMcyk6Lndg" target="_blank" rel="noopener" style="font-size:11.5px;font-weight:500;color:var(--accent);text-decoration:none;text-transform:none;letter-spacing:0;">如何获取 Webhook 与签名密钥？ ↗</a>
      </div>
      <div class="grid-2">
        <div class="full">
          <label class="field-lbl">
            <span>飞书群机器人 Webhook URL</span>
            <span id="whBadge" class="badge-inline ${webhookOk ? 'ok' : 'warn'}">${webhookOk ? '格式有效' : '待填写'}</span>
          </label>
          <input type="text" data-k="webhook" value="${escAttr(r.webhook)}" placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/...">
        </div>
        <div>
          <label class="field-lbl">机器人签名密钥 Secret（开启签名校验时填写）</label>
          <input type="text" data-k="secret" value="${escAttr(r.secret)}" placeholder="选填">
        </div>
        <div>
          <label class="field-lbl">无差评时是否仍发送</label>
          <select data-k="sendIfEmpty">
            <option value="false" ${!r.sendIfEmpty ? 'selected' : ''}>0 条时静默跳过（推荐）</option>
            <option value="true" ${r.sendIfEmpty ? 'selected' : ''}>0 条时仍发零差评简报</option>
          </select>
        </div>
        <div>
          <label class="field-lbl">同群按城市分块展示</label>
          <select data-k="splitByCity">
            <option value="false" ${!r.splitByCity ? 'selected' : ''}>关闭（连续表格展示）</option>
            <option value="true" ${r.splitByCity ? 'selected' : ''}>开启（按城市分块加📍标题，广东/浙江推荐）</option>
          </select>
        </div>
      </div>
    </div>

    <div class="section-block" style="margin-bottom:0;">
      <div class="section-title">3. 高级选项（可选）</div>
      <div class="grid-2">
        <div>
          <label class="field-lbl">飞书群聊 chat_id（直传 CSV 文件时填写）</label>
          <input type="text" data-k="chatId" value="${escAttr(r.chatId)}" placeholder="oc_xxxxxxxx">
        </div>
        <div>
          <label class="field-lbl">卡片底部直达链接（多维表格/视图 URL）</label>
          <input type="text" data-k="bitableUrl" value="${escAttr(r.bitableUrl)}" placeholder="https://xxx.feishu.cn/...">
        </div>
      </div>
    </div>
  `;

  inspectorEl.querySelectorAll('input, select').forEach((el) => {
    const k = el.getAttribute('data-k');
    if (!k) return;
    el.oninput = el.onchange = () => {
      if (k === 'enabled') rules[activeIdx][k] = el.checked;
      else if (k === 'sendIfEmpty' || k === 'splitByCity') rules[activeIdx][k] = el.value === 'true';
      else rules[activeIdx][k] = el.value;

      markDirty(true);
      if (k === 'name') {
        document.getElementById('inspHeaderTitle').textContent = rules[activeIdx].name || '未命名群';
      }
      if (k === 'province') {
        const toks = (rules[activeIdx].province || '').split(/[,，、\s]+/).map((s) => s.trim()).filter(Boolean);
        document.getElementById('provPillsBox').innerHTML =
          toks.length > 0 ? toks.map((p) => `<span class="prov-pill">${p}</span>`).join('') : '<span class="prov-pill">全国全量（不限省份）</span>';
      }
      if (k === 'webhook') {
        const ok = rules[activeIdx].webhook && rules[activeIdx].webhook.startsWith('https://open.feishu.cn/');
        const b = document.getElementById('whBadge');
        b.className = `badge-inline ${ok ? 'ok' : 'warn'}`;
        b.textContent = ok ? '格式有效' : '待填写';
      }
      renderSidebar();
    };
  });

  document.getElementById('btnTestConn').onclick = async () => {
    const btn = document.getElementById('btnTestConn');
    btn.disabled = true;
    btn.textContent = '发送中...';
    try {
      const resp = await chrome.runtime.sendMessage({
        type: 'TEST_WEBHOOK',
        payload: {
          webhook: rules[activeIdx].webhook,
          secret: rules[activeIdx].secret,
          name: rules[activeIdx].name,
        },
      });
      if (!resp.ok) throw new Error(resp.error);
      showToast(`✓「${rules[activeIdx].name}」测试卡片发送成功`);
    } catch (err) {
      showToast(`✗ 发送失败：${err.message}`, true);
    } finally {
      btn.disabled = false;
      btn.textContent = '测试连接';
    }
  };

  document.getElementById('btnDupRule').onclick = () => {
    const copy = JSON.parse(JSON.stringify(rules[activeIdx]));
    copy.name = `${copy.name} (副本)`;
    rules.splice(activeIdx + 1, 0, copy);
    activeIdx += 1;
    markDirty(true);
    renderSidebar();
    renderInspector();
    showToast('已复制规则');
  };

  document.getElementById('btnDelRule').onclick = () => {
    rules.splice(activeIdx, 1);
    if (activeIdx >= rules.length) activeIdx = Math.max(0, rules.length - 1);
    markDirty(true);
    renderSidebar();
    renderInspector();
    showToast('已移除规则（记得点右上角保存）');
  };
}

function getBitableObj() {
  return {
    appId: document.getElementById('btAppId').value.trim(),
    appSecret: document.getElementById('btAppSecret').value.trim(),
    appToken: document.getElementById('btAppToken').value.trim(),
    tableId: document.getElementById('btTableId').value.trim(),
  };
}

function getScheduleObj() {
  return {
    enabled: schedEnabledEl.checked,
    time: schedTimeEl.value || '09:30',
    workdaysOnly: schedWorkdaysOnlyEl ? schedWorkdaysOnlyEl.checked : true,
    mondayLookback3Days: schedMonday3DaysEl ? schedMonday3DaysEl.checked : true,
  };
}

async function loadConfig() {
  const data = await chrome.storage.local.get(['rules', 'bitable', 'schedule']);
  rules = Array.isArray(data.rules) && data.rules.length > 0 ? data.rules : JSON.parse(JSON.stringify(DEFAULT_RULES));
  const bt = data.bitable || {};
  document.getElementById('btAppId').value = bt.appId || '';
  document.getElementById('btAppSecret').value = bt.appSecret || '';
  document.getElementById('btAppToken').value = bt.appToken || '';
  document.getElementById('btTableId').value = bt.tableId || '';

  const sc = data.schedule || {};
  schedEnabledEl.checked = !!sc.enabled;
  schedTimeEl.value = sc.time || '09:30';
  if (schedWorkdaysOnlyEl) schedWorkdaysOnlyEl.checked = sc.workdaysOnly !== false;
  if (schedMonday3DaysEl) schedMonday3DaysEl.checked = sc.mondayLookback3Days !== false;
  markDirty(false);
  renderSidebar();
  renderInspector();
}

searchInputEl.oninput = () => {
  searchTerm = searchInputEl.value;
  renderSidebar();
};

btnAddRule.onclick = () => {
  rules.push(mkRule('新区域群', ''));
  activeIdx = rules.length - 1;
  markDirty(true);
  renderSidebar();
  renderInspector();
};

[
  schedEnabledEl,
  schedTimeEl,
  schedWorkdaysOnlyEl,
  schedMonday3DaysEl,
  document.getElementById('btAppId'),
  document.getElementById('btAppSecret'),
]
  .filter(Boolean)
  .forEach((el) => {
    el.onchange = () => markDirty(true);
  });

btnSave.onclick = async () => {
  const schedule = getScheduleObj();
  await chrome.storage.local.set({ rules, bitable: getBitableObj(), schedule, rulesVersion: 2 });
  await chrome.runtime.sendMessage({ type: 'SYNC_SCHEDULE', payload: schedule });
  markDirty(false);
  showToast('✓ 全部配置与定时任务已保存');
};

btnResetDefault.onclick = async () => {
  rules = JSON.parse(JSON.stringify(DEFAULT_RULES));
  activeIdx = 0;
  await chrome.storage.local.set({ rules, rulesVersion: 2 });
  markDirty(false);
  renderSidebar();
  renderInspector();
  showToast('✓ 已重置为 14 区域标准模板');
};

btnExport.onclick = () => {
  const blob = new Blob(
    [JSON.stringify({ rules, bitable: getBitableObj(), schedule: getScheduleObj() }, null, 2)],
    { type: 'application/json' }
  );
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'meituan-feishu-config.json';
  a.click();
  showToast('已导出配置 JSON');
};

btnImport.onclick = () => importFile.click();
importFile.onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (Array.isArray(parsed.rules)) rules = parsed.rules;
    activeIdx = 0;
    await chrome.storage.local.set({
      rules,
      bitable: parsed.bitable || getBitableObj(),
      schedule: parsed.schedule || getScheduleObj(),
      rulesVersion: 2,
    });
    await loadConfig();
    showToast('✓ 配置导入成功');
  } catch (err) {
    showToast('导入失败：JSON 格式错误', true);
  }
};

loadConfig();
