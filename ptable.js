// ==UserScript==
// @name         CPQ 产品清单表格按钮5.0
// @namespace    http://tampermonkey.net/
// @version      2.9
// @description  在 CPQ 报价页 Products 区右下角加一个“生成产品表格”按钮，点击后读取 #itemsTable 里每个商品并弹出自适应表格（无滚动条），可一键复制成 Excel 可粘贴的格式。v2.9 备注字段按 label 名全页扫描（兼容 notesdetail_ / pricingdetail_ 等不同弹窗），并修正明细表把列名当值的问题，附控制台日志。
// @author       Phantasm-7th
// @match        https://*.cpq.cloud.sap/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

// 说明：
// 1. @grant none → 脚本直接跑在 CPQ 页面里，不需要 unsafeWindow。
// 2. 只在含有 #itemsTable（Products 表格）的帧里显示按钮，其他页面静默不出现。
// 3. 编码/描述/各列数据都是从页面实时读取的，换报价单、改行数都不用改脚本。
// 4. 数值列用每个数据单元格自带的 dta-data-title="列名" 属性定位，列顺序调整也不影响。
// 5. 备注（Material Sales Text / Customer Material Text）在 CPQ 不同部署里位置完全不同，
//    v2.9 按 label 名全页扫描 + 逐行直读，见 collectRemarkSource() / rowRemark()。
// 6. 控制台：打开 F12 看 [CPQ产品表格] 开头的日志；执行 cpqPtableDebug() 可打印完整诊断。

(function () {
  'use strict';

  const VERSION  = '2.9';
  const TAG      = '[CPQ产品表格]';
  const BTN_ID   = 'cpqPtableBtn';
  const MODAL_ID = 'cpqPtableModal';

  // ─── 控制台日志 ───────────────────────────────────────────────────
  const DEBUG = true;
  function log() {
    if (!DEBUG) return;
    try { console.log.apply(console, [TAG].concat([].slice.call(arguments))); } catch (_) {}
  }
  function warn() {
    try { console.warn.apply(console, [TAG].concat([].slice.call(arguments))); } catch (_) {}
  }
  function fail(where, e) {
    try { console.error(TAG + ' ' + where + ' 出错：', e); } catch (_) {}
  }

  // ─── 输出表格的列定义 ─────────────────────────────────────────────
  // 布局规则：每个编码占 2 行。
  //  - 主列（序号 → Tax Rate）：两行纵向合并（rowspan=2），只显示一次；
  //  - 备注：不合并，第 1 行放 Material Sales Text，第 2 行放 Customer Material Text。
  const COLUMNS = [
    { label: '序号',             special: 'itemNo' },
    { label: '编码',             key: 'code' },
    { label: '描述',             key: 'desc' },
    { label: 'Quantity',        title: 'Quantity' },
    { label: 'Q',               title: 'Q Act' },
    { label: 'H',               title: 'H Act' },
    { label: 'Power',           title: 'Motor Power (kw)' },
    { label: 'Speed',           title: 'Motor Speed (rpm)' },
    { label: 'GRP',             title: 'Item GRP' },
    { label: 'Unit List Price', compute: 'unitListPrice' },       // = Total Gross ÷ Quantity
    { label: 'Index',           title: 'Item GRP Index' },
    { label: 'Discount',        title: 'Item Discount' },
    { label: 'Net Price',       title: 'Net Price' },
    { label: 'Tax Rate',        title: 'Tax Rate' }
  ];
  const REMARK = { label: '备注', cls: 'remark' };

  // 备注字段的「可能名称」（label 的 name / 列名 / KO 列 headerLabel 都可能是这些）
  const F_SALES = ['Material Sales Text', 'Material_Sales_Text', 'Material Sales Note', 'Sales_Note', 'Sales Note'];
  const F_CUST  = ['Customer Material Text', 'Customer_Material_Text', 'Customer Material Note'];

  // ─── 样式 ─────────────────────────────────────────────────────────
  function injectStyle() {
    if (document.getElementById('cpqPtableStyle')) return;
    const s = document.createElement('style');
    s.id = 'cpqPtableStyle';
    s.textContent =
      '.cpq-ptable-btn{display:inline-flex;margin-right:8px;white-space:nowrap;flex:0 0 auto;align-items:center;justify-content:center;gap:6px;' +
      'border:none;outline:none;border-radius:6px;' +
      'background:linear-gradient(135deg,#CC00FF 0%,#9D00CC 100%);' +
      'color:#fff;font-family:Arial,"Segoe UI","Microsoft YaHei",sans-serif;' +
      'font-weight:600;letter-spacing:.3px;cursor:pointer;' +
      'box-shadow:0 2px 8px rgba(157,0,204,.35);padding:3px 10px;font-size:12px;' +
      'transition:transform .12s ease,box-shadow .12s ease,filter .12s ease;' +
      'user-select:none;vertical-align:middle}' +
      '.cpq-ptable-btn:hover{filter:brightness(1.08);transform:translateY(-1px);' +
      'box-shadow:0 5px 14px rgba(157,0,204,.45)}' +
      '.cpq-ptable-btn:active{transform:translateY(0);filter:brightness(.94)}' +
      '#' + MODAL_ID + '{position:fixed;top:0;left:0;width:100%;height:100%;z-index:2147483647;' +
      'background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center}' +
      '#' + MODAL_ID + ' .card{background:#fff;border-radius:10px;width:max-content;' +
      'max-width:96vw;max-height:92vh;display:flex;flex-direction:column;overflow:hidden;' +
      'font-family:Arial,"Segoe UI","Microsoft YaHei",sans-serif;' +
      'box-shadow:0 10px 40px rgba(0,0,0,.3)}' +
      '#' + MODAL_ID + ' .hd{display:flex;align-items:center;justify-content:space-between;' +
      'padding:12px 16px;border-bottom:1px solid #eee;flex:0 0 auto}' +
      '#' + MODAL_ID + ' .hd b{font-size:15px;color:#333}' +
      '#' + MODAL_ID + ' .hd .cnt{font-size:12px;color:#888;margin-left:8px;font-weight:400}' +
      '#' + MODAL_ID + ' .x{cursor:pointer;border:none;background:none;font-size:20px;color:#999;' +
      'line-height:1;padding:2px 6px;border-radius:4px}' +
      '#' + MODAL_ID + ' .x:hover{background:#f2f2f2;color:#333}' +
      '#' + MODAL_ID + ' .bd{flex:1 1 auto;min-height:0;overflow:auto;padding:0 14px 8px}' +
      '#' + MODAL_ID + ' table{border-collapse:collapse;width:auto;font-size:11px;margin:10px 0 4px}' +
      '#' + MODAL_ID + ' th{background:#F3F0FA;color:#534AB7;text-align:left;' +
      'padding:5px 7px;border:1px solid #ddd;white-space:normal;word-break:break-word}' +
      '#' + MODAL_ID + ' td{padding:5px 7px;border:1px solid #e5e5e5;color:#333;white-space:normal;word-break:break-word}' +
      '#' + MODAL_ID + ' td.code{white-space:nowrap;font-family:Consolas,monospace}' +
      '#' + MODAL_ID + ' td.desc{white-space:normal;min-width:120px;max-width:240px;word-break:break-word}' +
      '#' + MODAL_ID + ' td.remark{white-space:normal;min-width:160px;max-width:320px;word-break:break-word;vertical-align:top}' +
      '#' + MODAL_ID + ' .ft{display:flex;gap:8px;justify-content:flex-end;padding:10px 16px;' +
      'border-top:1px solid #eee}' +
      '#' + MODAL_ID + ' .ft button{padding:7px 14px;border-radius:6px;border:1px solid #ccc;' +
      'background:#fff;cursor:pointer;font-size:13px;color:#333}' +
      '#' + MODAL_ID + ' .ft button.primary{background:#534AB7;border-color:#534AB7;color:#fff}' +
      '#' + MODAL_ID + ' .ft button.primary:hover{filter:brightness(1.1)}';
    (document.head || document.documentElement).appendChild(s);
  }

  // ─── 基础工具 ─────────────────────────────────────────────────────

  function findTable() {
    return document.getElementById('itemsTable');
  }

  // 元素是否被隐藏：优先用真实盒模型判断；盒模型不可用时沿祖先查内联 display:none / hidden。
  function isHidden(el) {
    try {
      if (el.getClientRects().length > 0) return false;
    } catch (_) {}
    let n = el;
    while (n && n.nodeType === 1) {
      if (n.hasAttribute && n.hasAttribute('hidden')) return true;
      const st = n.getAttribute && n.getAttribute('style');
      if (st && /display\s*:\s*none/i.test(st)) return true;
      n = n.parentNode;
    }
    return false;
  }

  function normText(t) {
    return String(t == null ? '' : t).replace(/\s+/g, ' ').trim();
  }

  // 名称归一化：忽略大小写、空格、下划线、连字符，便于匹配各种命名变体
  function normName(t) {
    return normText(t).toLowerCase().replace(/[\s_\-]+/g, '');
  }

  // 清掉网页里的空值占位：'-'、'NO LABEL'、'N/A'
  function cleanVal(t) {
    const s = normText(t);
    if (!s) return '';
    if (s === '-' || s === '--') return '';
    if (/^no\s*label$/i.test(s)) return '';
    if (/^n\/a$/i.test(s)) return '';
    return s;
  }

  function matchNames(cand, nameList) {
    const n = normName(cand);
    if (!n) return false;
    for (let i = 0; i < nameList.length; i++) {
      if (n === normName(nameList[i])) return true;
    }
    return false;
  }

  // 行内同一种元素可能出现多次（比如编码有一个藏在 display:none 的链接里），只取真正可见且有文字的第一个
  function visibleText(row, selector) {
    const els = row.querySelectorAll(selector);
    for (const el of els) {
      if (isHidden(el)) continue;
      const t = normText(el.textContent);
      if (t) return t;
    }
    return '';
  }

  function cellText(td) {
    return normText(td.textContent);
  }

  function readTitle(tr, title) {
    const td = tr.querySelector('td[dta-data-title="' + title + '"]');
    return td ? cellText(td) : '';
  }

  function parseMoney(s) {
    if (!s) return NaN;
    const m = String(s).replace(/[^\d.\-]/g, '');
    return parseFloat(m);
  }

  function normCode(s) {
    return normText(s).toLowerCase();
  }

  // ─── 备注取值：从「值容器」里拿文字 ────────────────────────────────
  // CPQ 明细块的结构是：
  //   <div style="width:100%">                        ← 字段块
  //     <div style="float:left;width:50%">
  //       <label class="detail-label" name="Material Sales Text">NO LABEL</label>
  //     </div>
  //     <div style="float:left;width:50%">            ← 右侧值单元格
  //       <div data-bind="template:..."><div><span data-bind="textOrNbsp: value">默认备注1</span></div></div>
  //     </div>
  //   </div>
  // stripText：容器里的字段名/列名文字，兜底取整块文字时先剔掉，避免把「列名」当成值
  function valueFromBox(box, stripText) {
    if (!box || box.nodeType !== 1) return '';
    const candidates = [
      '[data-bind*="textOrNbsp: value"]',
      '[data-bind*="html: value"]',
      '[data-bind*="text: value"]',
      'a.editable-column'
    ];
    for (let i = 0; i < candidates.length; i++) {
      let el = null;
      try { el = box.querySelector(candidates[i]); } catch (_) { el = null; }
      if (!el) continue;
      const t = cleanVal(el.textContent);
      if (t) return t;
    }
    // 兜底：容器整体文字
    let raw = normText(box.textContent);
    if (stripText && raw) {
      const st = normText(stripText);
      if (st) raw = normText(raw.split(st).join(' '));
    }
    return cleanVal(raw);
  }

  // 给定 <label name="字段名">，找它的值
  function valueByLabel(label) {
    if (!label) return '';
    const labText = normText(label.textContent) || (label.getAttribute('name') || '');
    // 1) 左半格 → 右半格（CPQ 明细块标准结构）
    const left = label.parentElement;
    if (left && left.nextElementSibling) {
      const v = valueFromBox(left.nextElementSibling, labText);
      if (v) return v;
    }
    // 2) label 自己的下一个兄弟
    if (label.nextElementSibling) {
      const v = valueFromBox(label.nextElementSibling, labText);
      if (v) return v;
    }
    // 注意：不要再往上一层找「父容器的下一个兄弟」——那是下一个字段块，
    // 会把相邻字段的值（YELLOW / 另一列的文本）当成这个字段的值（网页1 踩过这个坑）。
    return '';
  }

  // 在某个 root 里按字段名列表找值；返回第一个非空值
  function findFieldValue(root, nameList) {
    if (!root) return '';
    const labels = root.querySelectorAll('label');
    for (let i = 0; i < labels.length; i++) {
      const lab = labels[i];
      const nm = lab.getAttribute('name') || lab.textContent || '';
      if (!matchNames(nm, nameList)) continue;
      const v = valueByLabel(lab);
      if (v) return v;
    }
    return '';
  }

  // ─── 备注汇总：多路来源，全部归一化后供逐行取用 ───────────────────

  const TABID_RE = /_(\d+)_\d+$/;   // id 末尾的 _<tabId>_<editableGroup>

  // 找出 label 所在的「明细块」上下文：tabId + 商品编码
  // 关键：网页5 里这两个字段在 notesdetail_<tabId> 弹窗里（不是 pricingdetail_），
  // 不同环境前缀可能不同，所以按「祖先 id 末尾的数字」+「弹窗头里的编码」双路取。
  function ctxOfLabel(label) {
    const out = { tabId: '', part: '' };
    let n = label;
    for (let i = 0; i < 12 && n && n.nodeType === 1; i++, n = n.parentElement) {
      const id = n.id || '';
      if (!out.tabId) {
        const m = id.match(/(\d{4,})\s*$/);   // notesdetail_3908320 / pricingdetail_3908320 / xxx_3908320
        if (m) out.tabId = m[1];
      }
      if (!out.part && n.querySelector) {
        const isModal = /modal/i.test(n.className || '') || /detail_/i.test(id);
        if (isModal) {
          const h = n.querySelector('.modal-header h3, .modal-header h2, .modal-header h1');
          if (h) out.part = normText(h.textContent);
        }
      }
      if (out.tabId && out.part) break;
    }
    return out;
  }

  // 收集所有来源：
  //   byPart / byTab / byCode(bulk 明细表) / byIndex(bulk 行号)
  function collectRemarkSource() {
    const S = {
      salesByPart: {}, custByPart: {},
      salesByTab:  {}, custByTab:  {},
      salesByCode: {}, custByCode: {},
      salesByIndex: [], custByIndex: [],
      stats: { detail: 0, labelHits: 0, inlineA: 0, bulk: 0, bulkRow: 0 }
    };

    // ── 来源 1：全页扫 label，按字段名取值 ──
    // 不绑定具体弹窗 id 前缀（pricingdetail_ / notesdetail_ / 以后可能的新名字都能覆盖）；
    // 网页5 的 Material Sales Text / Customer Material Text 就在 notesdetail_<tabId> 里。
    let detailEls = [];
    try { detailEls = document.querySelectorAll('[id^="pricingdetail_"], [id^="notesdetail_"]'); } catch (_) {}
    S.stats.detail = detailEls.length;

    let labels = [];
    try { labels = document.querySelectorAll('label'); } catch (_) { labels = []; }
    for (let i = 0; i < labels.length; i++) {
      const lab = labels[i];
      const nm = lab.getAttribute('name') || '';
      const isSales = matchNames(nm, F_SALES);
      const isCust  = !isSales && matchNames(nm, F_CUST);
      if (!isSales && !isCust) continue;
      const val = valueByLabel(lab);
      if (!val) continue;
      S.stats.labelHits++;
      const ctx = ctxOfLabel(lab);
      const key = ctx.part ? normCode(ctx.part) : '';
      if (isSales) {
        if (ctx.tabId && !S.salesByTab[ctx.tabId]) S.salesByTab[ctx.tabId] = val;
        if (key && !S.salesByPart[key]) S.salesByPart[key] = val;
      } else {
        if (ctx.tabId && !S.custByTab[ctx.tabId]) S.custByTab[ctx.tabId] = val;
        if (key && !S.custByPart[key]) S.custByPart[key] = val;
      }
    }

    // ── 来源 2：行内可编辑 <a>（网页1：Sales_Note_<tabId>_<grp> / Customer_Material_Text_<tabId>_<grp>）──
    const aSales = ['a[id^="Sales_Note_"]', 'a[id^="Material_Sales_Text_"]'];
    const aCust  = ['a[id^="Customer_Material_Text_"]'];
    function scanAnchors(sels, map) {
      for (let k = 0; k < sels.length; k++) {
        let list = [];
        try { list = document.querySelectorAll(sels[k]); } catch (_) { list = []; }
        for (let i = 0; i < list.length; i++) {
          const a = list[i];
          const m = (a.id || '').match(TABID_RE);
          if (!m) continue;
          const t = cleanVal(a.textContent);
          if (t && !map[m[1]]) { map[m[1]] = t; S.stats.inlineA++; }
        }
      }
    }
    scanAnchors(aSales, S.salesByTab);
    scanAnchors(aCust,  S.custByTab);

    // ── 来源 3：Product_Bulk_Entry 明细表（列头含 Part Number / 两个备注列）──
    const bulk = findBulkTable();
    if (bulk) {
      S.stats.bulk = 1;
      let trs = [];
      try { trs = bulk.querySelectorAll('tbody > tr'); } catch (_) { trs = []; }
      let idx = 0;
      for (let i = 0; i < trs.length; i++) {
        const tr = trs[i];
        if (isHidden(tr)) continue;
        const code  = normCode(bulkCellText(tr, 'Part Number'));
        const sales = bulkCellText(tr, 'Material Sales Text');
        const cust  = bulkCellText(tr, 'Customer Material Text');
        if (!code && !sales && !cust) continue;
        if (sales) S.salesByIndex[idx] = sales;
        if (cust)  S.custByIndex[idx]  = cust;
        if (code) {
          if (sales && !S.salesByCode[code]) S.salesByCode[code] = sales;
          if (cust  && !S.custByCode[code])  S.custByCode[code]  = cust;
        }
        idx++;
        if (sales || cust) S.stats.bulkRow++;
      }
    }

    return S;
  }

  // 找含「Customer Material Text」列头的明细表（不写死 section 序号）
  function findBulkTable() {
    let ths = [];
    try { ths = document.querySelectorAll('th'); } catch (_) { return null; }
    for (let i = 0; i < ths.length; i++) {
      const txt = normText(ths[i].textContent);
      if (!/customer\s*material\s*text/i.test(txt)) continue;
      let t = ths[i];
      while (t && t.tagName !== 'TABLE') t = t.parentElement;
      if (t && t.id !== 'itemsTable') return t;
    }
    return null;
  }

  // 明细表某行里，按列名 label 取该单元格的值
  // 注意：明细表的空单元格里只有「列名」（如 "Part Number"），必须剔掉，
  // 否则会把列名当成值（v2.8 的 备注 显示成 "Customer Material Text" 就是这个原因）。
  function bulkCellText(row, label) {
    let tds = [];
    try { tds = row.querySelectorAll('td'); } catch (_) { return ''; }
    for (let k = 0; k < tds.length; k++) {
      const td = tds[k];
      let lblSpan = null;
      try { lblSpan = td.querySelector('[data-bind*="column.label"]'); } catch (_) { lblSpan = null; }
      const lblText = lblSpan ? normText(lblSpan.textContent) : '';
      if (!matchNames(lblText, [label])) continue;
      return valueFromBox(td, lblText);
    }
    return '';
  }

  // ─── KO 视图模型兜底：直接读数据，不依赖 DOM 渲染 ──────────────────
  function koUnwrap(v) {
    try { return (typeof v === 'function') ? v() : v; } catch (_) { return undefined; }
  }

  function koFieldValue(tr, nameList) {
    try {
      const ko = window.ko;
      if (!ko || typeof ko.dataFor !== 'function') return '';
      const data = ko.dataFor(tr);
      if (!data) return '';
      const values = koUnwrap(data.values);
      if (!values || !values.length) return '';
      for (let i = 0; i < values.length; i++) {
        const v = values[i];
        if (!v) continue;
        const col = koUnwrap(v.column) || v.column;
        if (!col) continue;
        const lbl = koUnwrap(col.headerLabel) || koUnwrap(col.label) || koUnwrap(col.name);
        if (!matchNames(lbl, nameList)) continue;
        const val = cleanVal(koUnwrap(v.value));
        if (val) return val;
      }
    } catch (e) {
      fail('读取 KO 数据', e);
    }
    return '';
  }

  // ─── 逐行取备注：优先级从「最贴身的 DOM」到「数据模型」 ────────────

  function rowRemark(tr, src, code, tid, index, dbg) {
    const key = normCode(code);

    // 1) 行内直读：网页5 的明细弹窗块就在这一行的 tr 里
    let top = findFieldValue(tr, F_SALES);
    let bot = findFieldValue(tr, F_CUST);
    let fromTop = top ? '行内明细块' : '';
    let fromBot = bot ? '行内明细块' : '';

    // 2) 按编码关联（弹窗 header 里的编码）
    if (!top && key && src.salesByPart[key]) { top = src.salesByPart[key]; fromTop = '弹窗按编码'; }
    if (!bot && key && src.custByPart[key])  { bot = src.custByPart[key];  fromBot = '弹窗按编码'; }

    // 3) tabId
    if (!top && tid && src.salesByTab[tid]) { top = src.salesByTab[tid]; fromTop = 'tabId'; }
    if (!bot && tid && src.custByTab[tid])  { bot = src.custByTab[tid];  fromBot = 'tabId'; }

    // 4) 明细表按编码
    if (!top && key && src.salesByCode[key]) { top = src.salesByCode[key]; fromTop = '明细表编码'; }
    if (!bot && key && src.custByCode[key])  { bot = src.custByCode[key];  fromBot = '明细表编码'; }

    // 5) KO 视图模型（能从数据层面拿到值，命中率高于按行号猜）
    if (!top) { const v = koFieldValue(tr, F_SALES); if (v) { top = v; fromTop = 'KO 数据'; } }
    if (!bot) { const v = koFieldValue(tr, F_CUST);  if (v) { bot = v; fromBot = 'KO 数据'; } }

    // 6) 明细表按行号（最不可靠，放最后）
    if (!top && src.salesByIndex[index]) { top = src.salesByIndex[index]; fromTop = '明细表行号'; }
    if (!bot && src.custByIndex[index])  { bot = src.custByIndex[index];  fromBot = '明细表行号'; }

    if (dbg) { dbg.fromTop = fromTop; dbg.fromBot = fromBot; }
    return { top: top, bottom: bot };
  }

  function rowTabId(tr) {
    let els = [];
    try { els = tr.querySelectorAll('[id]'); } catch (_) { return null; }
    for (let i = 0; i < els.length; i++) {
      const m = (els[i].id || '').match(TABID_RE);
      if (m) return m[1];
    }
    return null;
  }

  // 读取网页里每个 Item 自带的序号（1/2/3/4…）
  function rowItemNumber(tr) {
    const span = tr.querySelector('span.item-number');
    if (span && !isHidden(span)) {
      const t = normText(span.textContent);
      if (t) return t;
    }
    const input = tr.querySelector('input.item-number-input');
    if (input) {
      const v = (input.value || '').trim();
      if (v) return v;
    }
    return '';
  }

  // ─── 读取所有商品行 ───────────────────────────────────────────────

  function collectRows(verbose) {
    const table = findTable();
    if (!table) {
      warn('页面上找不到 #itemsTable，未读取到任何商品行');
      return null;
    }
    let src;
    try { src = collectRemarkSource(); }
    catch (e) {
      fail('收集备注来源', e);
      src = { salesByPart: {}, custByPart: {}, salesByTab: {}, custByTab: {}, salesByCode: {}, custByCode: {}, salesByIndex: [], custByIndex: [], stats: {} };
    }

    const rows = [];
    const debugRows = [];
    let trs = [];
    try { trs = table.querySelectorAll('tr'); } catch (e) { fail('查询表格行', e); }

    for (let i = 0; i < trs.length; i++) {
      const tr = trs[i];
      if (isHidden(tr)) continue;
      const code = visibleText(tr, '.item-part-number');
      if (!code) continue;

      let desc = readTitle(tr, 'Description');
      if (!desc) desc = visibleText(tr, 'p.item-description');

      const row = {};
      COLUMNS.forEach(function (c) {
        if (c.key === 'code') row[c.label] = code;
        else if (c.key === 'desc') row[c.label] = desc;
        else if (c.special === 'itemNo') row[c.label] = rowItemNumber(tr);
        else if (c.compute === 'unitListPrice') {
          const gross = parseMoney(readTitle(tr, 'Total Gross'));
          const qty = parseFloat(normText(readTitle(tr, 'Quantity'))) || 0;
          row[c.label] = (qty > 0 && !isNaN(gross))
            ? '¥ ' + (gross / qty).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
            : '';
        } else if (c.label === 'Tax Rate') {
          const tax = parseFloat(readTitle(tr, c.title));
          row[c.label] = !isNaN(tax) ? tax.toFixed(0) + ' %' : '';
        } else {
          row[c.label] = readTitle(tr, c.title);
        }
      });

      const tid = rowTabId(tr);
      const dbg = {};
      const rk = rowRemark(tr, src, code, tid, rows.length, dbg);
      row.__remarkTop = rk.top;
      row.__remarkBottom = rk.bottom;
      rows.push(row);

      if (verbose) {
        debugRows.push({
          序号: row['序号'], 编码: code, tabId: tid || '(无)',
          'Material Sales Text': rk.top, '来源(上)': dbg.fromTop || '(空)',
          'Customer Material Text': rk.bottom, '来源(下)': dbg.fromBot || '(空)'
        });
      }
    }

    if (verbose) {
      const st = src.stats || {};
      const hitTop = rows.filter(function (r) { return !!r.__remarkTop; }).length;
      const hitBot = rows.filter(function (r) { return !!r.__remarkBottom; }).length;
      log('读取完成：商品行 ' + rows.length + ' 项');
      log('备注命中：Material Sales Text ' + hitTop + '/' + rows.length +
          '，Customer Material Text ' + hitBot + '/' + rows.length);
      log('来源统计：明细弹窗 ' + (st.detail || 0) + ' 个，label 命中 ' + (st.labelHits || 0) +
          '，行内 <a> ' + (st.inlineA || 0) + ' 个，明细表 ' + (st.bulk ? '有' : '无') +
          '（有值行 ' + (st.bulkRow || 0) + '）');
      try { console.table(debugRows); } catch (_) {}
      if (hitTop === 0 && hitBot === 0) {
        warn('两类备注都没读到。请在控制台执行 cpqPtableDebug() 查看候选节点与映射明细。');
      }
    }
    return rows;
  }

  // ─── 弹窗展示 ─────────────────────────────────────────────────────

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function cellClass(c) {
    if (c.cls) return ' class="' + c.cls + '"';
    if (c.key === 'code') return ' class="code"';
    if (c.key === 'desc') return ' class="desc"';
    return '';
  }

  function showTable(rows) {
    closeModal();
    injectStyle();

    const head = COLUMNS.map(function (c) {
      return '<th>' + esc(c.label) + '</th>';
    }).join('') + '<th>' + esc(REMARK.label) + '</th>';

    const body = rows.map(function (r) {
      const mainTds = COLUMNS.map(function (c) {
        return '<td rowspan="2"' + cellClass(c) + '>' + esc(r[c.label]) + '</td>';
      }).join('');
      const tr1 = '<tr>' + mainTds + '<td class="' + REMARK.cls + '">' + esc(r.__remarkTop) + '</td></tr>';
      const tr2 = '<tr><td class="' + REMARK.cls + '">' + esc(r.__remarkBottom) + '</td></tr>';
      return tr1 + tr2;
    }).join('');

    const modal = document.createElement('div');
    modal.id = MODAL_ID;
    modal.innerHTML =
      '<div class="card">' +
        '<div class="hd">' +
          '<div><b>产品清单</b><span class="cnt">共 ' + rows.length + ' 项</span></div>' +
          '<button class="x" title="关闭">&times;</button>' +
        '</div>' +
        '<div class="bd">' +
          '<table>' +
            '<thead><tr>' + head + '</tr></thead>' +
            '<tbody>' + body + '</tbody>' +
          '</table>' +
        '</div>' +
        '<div class="ft">' +
          '<button class="copy primary">复制（可粘贴到 Excel）</button>' +
          '<button class="close">关闭</button>' +
        '</div>' +
      '</div>';

    modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });
    modal.querySelector('.x').addEventListener('click', closeModal);
    modal.querySelector('.close').addEventListener('click', closeModal);
    modal.querySelector('.copy').addEventListener('click', function () { copyTsv(rows); });

    document.body.appendChild(modal);
    log('已弹出产品清单表格（' + rows.length + ' 项）');
  }

  function closeModal() {
    const m = document.getElementById(MODAL_ID);
    if (m) m.remove();
  }

  function copyTsv(rows) {
    const header = COLUMNS.map(function (c) { return c.label; }).join('\t') + '\t' + REMARK.label;
    const text = header + '\n' + rows.map(function (r) {
      const top = COLUMNS.map(function (c) { return r[c.label]; }).join('\t') + '\t' + r.__remarkTop;
      const empties = COLUMNS.map(function () { return ''; }).join('\t');
      const bottom = empties + '\t' + r.__remarkBottom;
      return top + '\n' + bottom;
    }).join('\n');

    function done() {
      const btn = document.querySelector('#' + MODAL_ID + ' .copy');
      if (btn) {
        const old = btn.textContent;
        btn.textContent = '已复制';
        setTimeout(function () { btn.textContent = old; }, 1200);
      }
    }

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function (e) {
        warn('剪贴板 API 复制失败，改用 execCommand：', e);
        fallback();
      });
    } else {
      fallback();
    }

    function fallback() {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        done();
      } catch (e) {
        fail('复制到剪贴板', e);
      }
    }
  }

  // ─── 按钮：有 Products 表格时才出现 ───────────────────────────────

  function onGenerate() {
    try {
      log('开始生成产品表格…');
      const rows = collectRows(true);
      if (!rows || rows.length === 0) {
        warn('没有读到产品数据：页面上找不到 #itemsTable 或其中没有商品行');
        alert('没有读到产品数据：页面上找不到 #itemsTable 或其中没有商品行。\n可能页面还没加载完，或结构有变化。\n（控制台 [CPQ产品表格] 有详细日志）');
        return;
      }
      showTable(rows);
    } catch (e) {
      fail('生成产品表格', e);
      alert('生成产品表格出错：' + (e && e.message ? e.message : e) + '\n详见控制台 [CPQ产品表格] 日志。');
    }
  }

  function ensureButton() {
    try {
      const table = findTable();
      const hasTable = !!table && table.querySelectorAll('.item-part-number').length > 0;
      let btn = document.getElementById(BTN_ID);

      let h3 = null;
      if (hasTable) {
        document.querySelectorAll('h3').forEach(function (h) {
          if (!h3 && /^Products/i.test(normText(h.textContent))) h3 = h;
        });
      }

      if (hasTable && h3 && !btn) {
        injectStyle();
        btn = document.createElement('button');
        btn.id = BTN_ID;
        btn.type = 'button';
        btn.className = 'cpq-ptable-btn';
        btn.textContent = '生成产品表格';
        btn.addEventListener('click', onGenerate);
        const holder = document.createElement('span');
        holder.id = BTN_ID + '_holder';
        holder.style.cssText = 'position:absolute;left:100%;top:50%;' +
          'transform:translateY(-50%);margin-left:30px;white-space:nowrap;';
        h3.style.position = 'relative';
        holder.appendChild(btn);
        h3.appendChild(holder);
        log('已挂载「生成产品表格」按钮');
      } else if ((!hasTable || !h3) && btn) {
        const holder = document.getElementById(BTN_ID + '_holder');
        if (holder) holder.remove(); else btn.remove();
      }
    } catch (e) {
      fail('刷新按钮状态', e);
    }
  }

  // ─── 控制台诊断入口：cpqPtableDebug() ─────────────────────────────
  function dumpDebug() {
    try {
      const table = findTable();
      console.group(TAG + ' 诊断信息 v' + VERSION);
      console.log('URL：', location.href);
      console.log('#itemsTable：', table ? ('存在，行数 ' + table.querySelectorAll('tr').length) : '不存在');
      console.log('明细弹窗：pricingdetail', document.querySelectorAll('[id^="pricingdetail_"]').length,
                  '个，notesdetail', document.querySelectorAll('[id^="notesdetail_"]').length, '个');
      console.log('label[name] 总数：', document.querySelectorAll('label[name]').length);
      console.log('Material Sales Text 的 label：', document.querySelectorAll('label[name="Material Sales Text"]').length,
                  '；Customer Material Text 的 label：', document.querySelectorAll('label[name="Customer Material Text"]').length);
      console.log('行内 <a> Sales_Note_/Customer_Material_Text_：',
                  document.querySelectorAll('a[id^="Sales_Note_"]').length + '/' +
                  document.querySelectorAll('a[id^="Customer_Material_Text_"]').length);
      console.log('明细表（含 Customer Material Text 列头）：', findBulkTable() ? '存在' : '不存在');

      const src = collectRemarkSource();
      console.group('备注映射');
      console.log('salesByTab：', src.salesByTab);
      console.log('custByTab：', src.custByTab);
      console.log('salesByPart：', src.salesByPart);
      console.log('custByPart：', src.custByPart);
      console.log('salesByCode（明细表）：', src.salesByCode);
      console.log('custByCode（明细表）：', src.custByCode);
      console.log('统计：', src.stats);
      console.groupEnd();

      const rows = collectRows(true);
      console.log('最终行数据：', rows);
      console.groupEnd();
      return { src: src, rows: rows };
    } catch (e) {
      fail('诊断', e);
      return null;
    }
  }

  try { window.cpqPtableDebug = dumpDebug; } catch (_) {}

  // ─── 启动 ─────────────────────────────────────────────────────────
  log('v' + VERSION + ' 已注入：' + location.href);
  try {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', ensureButton);
    } else {
      ensureButton();
    }
    setInterval(ensureButton, 1500);
  } catch (e) {
    fail('初始化', e);
  }

})();
