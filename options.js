const rulesContainer = document.getElementById('rulesContainer');
const btnAddRule = document.getElementById('btnAddRule');
const btnSave = document.getElementById('btnSave');
const btnResetDefault = document.getElementById('btnResetDefault');
const btnExport = document.getElementById('btnExport');
const btnImport = document.getElementById('btnImport');
const importFile = document.getElementById('importFile');
const schedEnabledEl = document.getElementById('schedEnabled');
const schedTimeEl = document.getElementById('schedTime');
const toastEl = document.getElementById('toast');

let rules = [];
let toastTimer = null;

const TEST_WEBHOOK = '';
const TEST_SECRET = '';

function mkRule(name, province, mode = 'detail', sendIfEmpty = false) {
  return {
    name,
    enabled: true,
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

const DEFAULT_RULES = [
  mkRule('北京分公司', '北京'),
  mkRule('山东分公司', '山东'),
  mkRule('天津分公司', '天津'),
  mkRule('河北分公司', '河北'),
  mkRule('湖北分公司', '湖北'),
  mkRule('河南分公司', '河南'),
  mkRule('山西分公司', '山西'),
  mkRule('陕西分公司', '陕西'),
  mkRule('上海分公司', '上海'),
  mkRule('江苏分公司', '江苏'),
  mkRule('浙江分公司', '浙江'),
  mkRule('广东+福建分公司', '广东,福建'),
  mkRule(
    '其他省区合并群（18省区）',
    '新疆,安徽,江西,内蒙古,湖南,甘肃,辽宁,四川,宁夏,广西,西藏,云南,吉林,重庆,贵州,海南,黑龙江,青海'
  ),
  mkRule('全国外卖差评汇总群', '', 'summary', true),
];

function showToast(text, isErr = false) {
  toastEl.textContent = text;
  toastEl.className = `toast show ${isErr ? 'err' : ''}`.trim();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.className = 'toast';
  }, 2800);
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

function renderRules() {
  rulesContainer.innerHTML = '';
  rules.forEach((r, idx) => {
    const div = document.createElement('div');
    div.className = 'rule-card';
    div.innerHTML = `
      <div class="rule-top">
        <label class="rule-title-wrap">
          <input type="checkbox" data-k="enabled" ${r.enabled ? 'checked' : ''} style="width:16px;height:16px;accent-color:var(--accent);cursor:pointer;">
          <span>#${idx + 1} ${r.name || '未命名群'}</span>
        </label>
        <div class="rule-btns">
          <button class="btn sm" data-test="${idx}">测试连接</button>
          <button class="btn sm danger" data-del="${idx}">删除</button>
        </div>
      </div>

      <div class="grid-2">
        <div>
          <label class="field-lbl">群名称（卡片标题）</label>
          <input type="text" data-k="name" value="${r.name || ''}" placeholder="如：上海外卖沟通群">
        </div>
        <div>
          <label class="field-lbl">推送形式</label>
          <select data-k="mode">
            <option value="detail" ${r.mode === 'detail' ? 'selected' : ''}>汇总 + 原生表格明细（自动分页）</option>
            <option value="summary" ${r.mode === 'summary' ? 'selected' : ''}>全国/全量分省汇总统计表</option>
          </select>
        </div>
        <div>
          <label class="field-lbl">过滤省/直辖市（多省用逗号分隔，留空=全国）</label>
          <input type="text" data-k="province" value="${r.province || ''}" placeholder="如：广东,福建">
        </div>
        <div>
          <label class="field-lbl">星级阈值</label>
          <select data-k="maxScore">
            <option value="3" ${Number(r.maxScore || 3) === 3 ? 'selected' : ''}>≤ 3 星（1~3分中差评）</option>
            <option value="2" ${Number(r.maxScore) === 2 ? 'selected' : ''}>≤ 2 星（1~2分严重差评）</option>
            <option value="1" ${Number(r.maxScore) === 1 ? 'selected' : ''}>仅 1 星</option>
          </select>
        </div>
        <div>
          <label class="field-lbl">飞书群机器人 Webhook URL</label>
          <input type="text" data-k="webhook" value="${r.webhook || ''}" placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/...">
        </div>
        <div>
          <label class="field-lbl">机器人签名密钥 Secret（开启签名校验时填写）</label>
          <input type="text" data-k="secret" value="${r.secret || ''}" placeholder="选填，如 LCoPnmC6...">
        </div>
      </div>

      <details class="adv">
        <summary>高级选项（群 chat_id 发 CSV 文件 / 自定义跳转链接）</summary>
        <div class="grid-2">
          <div>
            <label class="field-lbl">飞书群聊 chat_id（需已配飞书应用）</label>
            <input type="text" data-k="chatId" value="${r.chatId || ''}" placeholder="如 oc_xxxxxxxx">
          </div>
          <div>
            <label class="field-lbl">卡片底部直达链接（可选）</label>
            <input type="text" data-k="bitableUrl" value="${r.bitableUrl || ''}" placeholder="https://xxx.feishu.cn/...">
          </div>
        </div>
      </details>
    `;

    div.querySelectorAll('input, select').forEach((el) => {
      const k = el.getAttribute('data-k');
      if (!k) return;
      el.onchange = () => {
        rules[idx][k] = el.type === 'checkbox' ? el.checked : el.value;
        if (k === 'name') {
          div.querySelector('.rule-title-wrap span').textContent = `#${idx + 1} ${rules[idx].name || '未命名群'}`;
        }
      };
    });

    const testBtn = div.querySelector('[data-test]');
    testBtn.onclick = async () => {
      testBtn.disabled = true;
      testBtn.textContent = '发送中...';
      try {
        const resp = await chrome.runtime.sendMessage({
          type: 'TEST_WEBHOOK',
          payload: {
            webhook: rules[idx].webhook,
            secret: rules[idx].secret,
            name: rules[idx].name,
          },
        });
        if (!resp.ok) throw new Error(resp.error);
        showToast(`✓「${rules[idx].name}」测试卡片发送成功`);
      } catch (err) {
        showToast(`✗ 发送失败：${err.message}`, true);
      } finally {
        testBtn.disabled = false;
        testBtn.textContent = '测试连接';
      }
    };

    div.querySelector('[data-del]').onclick = () => {
      rules.splice(idx, 1);
      renderRules();
      showToast('已移除该规则（记得点右上角保存）');
    };
    rulesContainer.appendChild(div);
  });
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
    time: schedTimeEl.value || '09:00',
  };
}

async function loadConfig() {
  const data = await chrome.storage.local.get(['rules', 'bitable', 'schedule']);
  rules = Array.isArray(data.rules) && data.rules.length > 0 ? data.rules : DEFAULT_RULES;
  const bt = data.bitable || {};
  document.getElementById('btAppId').value = bt.appId || '';
  document.getElementById('btAppSecret').value = bt.appSecret || '';
  document.getElementById('btAppToken').value = bt.appToken || '';
  document.getElementById('btTableId').value = bt.tableId || '';

  const sc = data.schedule || {};
  schedEnabledEl.checked = !!sc.enabled;
  schedTimeEl.value = sc.time || '09:00';
  renderRules();
}

btnAddRule.onclick = () => {
  rules.push({
    name: '新省份群',
    enabled: true,
    mode: 'detail',
    province: '',
    maxScore: 3,
    webhook: '',
    secret: '',
    chatId: '',
    bitableUrl: '',
    sendIfEmpty: false,
  });
  renderRules();
};

btnSave.onclick = async () => {
  const schedule = getScheduleObj();
  await chrome.storage.local.set({ rules, bitable: getBitableObj(), schedule });
  await chrome.runtime.sendMessage({ type: 'SYNC_SCHEDULE', payload: schedule });
  showToast('✓ 全部配置与定时任务设置已保存');
};

btnResetDefault.onclick = async () => {
  rules = JSON.parse(JSON.stringify(DEFAULT_RULES));
  await chrome.storage.local.set({ rules });
  renderRules();
  showToast('✓ 已重置为默认规则（≤3星 + 全国/上海测试群）');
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
    await chrome.storage.local.set({
      rules,
      bitable: parsed.bitable || getBitableObj(),
      schedule: parsed.schedule || getScheduleObj(),
    });
    await loadConfig();
    showToast('✓ 配置导入成功');
  } catch (err) {
    showToast('导入失败：JSON 格式错误', true);
  }
};

loadConfig();
