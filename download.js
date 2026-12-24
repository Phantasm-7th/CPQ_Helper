(function () {
  'use strict';

  const uw = window;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function waitFor(cond, timeout, label) {
    return new Promise((resolve, reject) => {
      const start = Date.now();
      (function poll() {
        let ok = false;
        try { ok = cond(); } catch (e) { ok = false; }
        if (ok) return resolve();
        if (Date.now() - start > (timeout || 30000)) return reject(new Error('超时等待: ' + (label || '')));
        setTimeout(poll, 400);
      })();
    });
  }

  function installNetWatch() {
    if (uw.__cpqNetWatched) return;
    uw.__cpqNetWatched = true;
    let pending = 0;
    const setP = function () { try { uw.__cpqPending = pending; } catch (_) {} };
    setP();
    try {
      const proto = uw.XMLHttpRequest && uw.XMLHttpRequest.prototype;
      if (proto && proto.send) {
        const _send = proto.send;
        proto.send = function () {
          pending++; setP();
          const done = function () { pending = Math.max(0, pending - 1); setP(); };
          this.addEventListener('loadend', done);
          try { return _send.apply(this, arguments); } catch (e) { done(); throw e; }
        };
      }
    } catch (_) {}
    try {
      if (typeof uw.fetch === 'function') {
        const _fetch = uw.fetch.bind(uw);
        uw.fetch = function () {
          pending++; setP();
          const p = _fetch.apply(uw, arguments);
          const done = function () { pending = Math.max(0, pending - 1); setP(); };
          if (p && typeof p.finally === 'function') p.finally(done);
          else Promise.resolve(p).then(done, done);
          return p;
        };
      }
    } catch (_) {}
  }
  installNetWatch();

  async function waitForLoaded(doc) {
    const t0 = Date.now();
    const timeoutMs = 90000, settleMs = 500, fallbackMs = 20000;
    let idleSince = 0, busyGoneSince = 0;
    while (true) {
      const elapsed = Date.now() - t0;
      if (elapsed > timeoutMs) break;
      const busy = doc.querySelector('.sapUiLocalBusyIndicator') || doc.querySelector('.sapUiBusy');
      const a = doc.querySelector('#actionsDropdown');
      const disabled = a && (a.disabled ||
        a.getAttribute('aria-disabled') === 'true' ||
        a.classList.contains('sapUiBtnDisabled'));
      const ddOpen = a && a.getAttribute('aria-expanded') === 'true';
      const pending = uw.__cpqPending || 0;
      const noBusy = !busy && !disabled && !ddOpen;
      const idle = noBusy && pending === 0;
      if (noBusy && busyGoneSince === 0) busyGoneSince = Date.now();
      if (!noBusy) busyGoneSince = 0;
      if (idle) {
        if (idleSince === 0) idleSince = Date.now();
        if (Date.now() - idleSince >= settleMs) break;
      } else {
        idleSince = 0;
      }
      if (busyGoneSince && Date.now() - busyGoneSince >= fallbackMs) break;
      await sleep(300);
    }
  }

  function injectStyle() {
    if (document.getElementById('cpqBulkDlStyle')) return;
    const s = document.createElement('style');
    s.id = 'cpqBulkDlStyle';
    s.textContent =
      '.cpq-dl-btn{display:inline-flex;align-items:center;justify-content:center;' +
      'border:none;outline:none;border-radius:6px;' +
      'background:linear-gradient(135deg,#CC00FF 0%,#9D00CC 100%);' +
      'color:#fff;font-family:Arial,"Segoe UI","Microsoft YaHei",sans-serif;' +
      'font-weight:600;letter-spacing:.3px;cursor:pointer;' +
      'box-shadow:0 2px 8px rgba(157,0,204,.35);' +
      'transition:transform .12s ease,box-shadow .12s ease,filter .12s ease;' +
      '-webkit-appearance:none;appearance:none;user-select:none;vertical-align:middle;' +
      'padding:0 14px;height:33px;margin-left:8px;box-sizing:border-box;}' +
      '.cpq-dl-btn:hover{filter:brightness(1.08);transform:translateY(-1px);' +
      'box-shadow:0 5px 14px rgba(157,0,204,.45);}' +
      '.cpq-dl-btn:active{transform:translateY(0);filter:brightness(.94);' +
      'box-shadow:0 1px 4px rgba(157,0,204,.4);}' +
      '.cpq-dl-btn:disabled{opacity:.7;cursor:wait;filter:none;transform:none;}';
    (document.head || document.documentElement).appendChild(s);
  }
  function xpath(expr, node) {
    node = node || document;
    const res = node.evaluate(expr, node, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
    return res.singleNodeValue;
  }

  const COL_PREFIX = 'QT-COL-Product_Bulk_Entry-';
  const COLS = [
    { k: 'Item_Number',            l: 'Item Number' },
    { k: 'Part_Number',            l: 'Part Number' },
    { k: 'Description',            l: 'Description' },
    { k: 'Q_Act',                  l: 'Q Act' },
    { k: 'H_Act',                  l: 'H Act' },
    { k: 'Motor_Power_KW',         l: 'Power' },
    { k: 'Motor_Speed_RPM',        l: 'Speed' },
    { k: 'Quantity',               l: 'Quantity' },
    { k: 'Customer_Material_Text', l: 'Customer Material Text' },
    { k: 'Unit_List_Price_YRCR',   l: 'List Price' },
    { k: 'Manual_Net',             l: 'Manual Net' },
    { k: 'Item_GRP',               l: 'Item GRP' },
    { k: 'Item_GRP_Index',         l: 'Item GRP Index' }
  ];

  function buildColumnMap(table) {
    const map = {};
    const thead = table.querySelector('thead');
    if (thead) {
      const headerRow = thead.querySelector('tr');
      if (headerRow) {
        const ths = headerRow.querySelectorAll('th');
        ths.forEach((th, i) => {
          const cls = th.className || '';
          const idx = cls.indexOf(COL_PREFIX);
          if (idx !== -1) {
            const suffix = cls.substring(idx + COL_PREFIX.length).replace(/\s+$/, '');
            map[suffix] = i;
          }
        });
      }
    }
    return map;
  }

  function cellText(td) {
    if (!td) return '';
    const input = td.querySelector('input');
    if (input) return (input.value || '').trim();
    const span = td.querySelector('span[id]');
    if (span) return (span.textContent || '').trim();
    const label = td.querySelector('.column-label-in-row');
    if (label) {
      const c = td.cloneNode(true);
      const l = c.querySelector('.column-label-in-row');
      if (l) l.remove();
      return (c.textContent || '').trim();
    }
    return (td.textContent || '').trim();
  }

  function csvEscape(v) {
    v = (v == null) ? '' : String(v);
    if (/[",\n\r]/.test(v)) return '"' + v.replace(/"/g, '""') + '"';
    return v;
  }

  function parseNum(s) {
    s = (s == null) ? '' : String(s).trim();
    if (s === '') return NaN;
    s = s.replace(/[^0-9.,-]/g, '');
    if (s.indexOf(',') !== -1 && s.indexOf('.') !== -1) {
      if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
      else s = s.replace(/,/g, '');
    } else if (s.indexOf(',') !== -1) {
      s = s.replace(',', '.');
    }
    s = s.replace(/,/g, '');
    return parseFloat(s);
  }

  function isRowHidden(el) {
    try { if (el.getClientRects().length > 0) return false; } catch (_) {}
    let n = el;
    while (n && n.nodeType === 1) {
      if (n.hasAttribute && n.hasAttribute('hidden')) return true;
      const st = n.getAttribute && n.getAttribute('style');
      if (st && /display\s*:\s*none/i.test(st)) return true;
      n = n.parentNode;
    }
    return false;
  }

  function buildPtableUnitPriceMap() {
    const byPartQueue = {};
    const byIndex = [];
    const itemsTable = document.getElementById('itemsTable');
    if (!itemsTable) return { byPartQueue, byIndex };

    itemsTable.querySelectorAll('tr').forEach((tr) => {
      if (isRowHidden(tr)) return;
      let code = '';
      tr.querySelectorAll('.item-part-number').forEach((el) => {
        if (!code && !isRowHidden(el)) {
          const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
          if (t) code = t.toLowerCase();
        }
      });
      if (!code) return;

      const grossTd = tr.querySelector('td[dta-data-title="Total Gross"]');
      const qtyTd = tr.querySelector('td[dta-data-title="Quantity"]');
      const gross = grossTd ? parseNum(cellText(grossTd)) : NaN;
      const qty = qtyTd ? (parseFloat((cellText(qtyTd) || '').replace(/\s+/g, '')) || 0) : 0;

      const priceStr = (qty > 0 && !isNaN(gross)) ? (gross / qty).toFixed(2) : '';
      if (!byPartQueue[code]) byPartQueue[code] = [];
      byPartQueue[code].push(priceStr);
      byIndex.push(priceStr);
    });

    return { byPartQueue, byIndex };
  }
  function ensurePageSize100(pagerId) {
    const dd = document.getElementById(pagerId + '_pagerDropDown');
    if (!dd) return false;
    const span = dd.querySelector('span');
    const cur = span ? (span.textContent || '').trim() : '';
    if (cur === '100') return false;
    const menu = document.getElementById(pagerId + '_itemsPerPageDropdownMenu');
    if (!menu) return false;
    let target = null;
    menu.querySelectorAll('li').forEach((li) => {
      const a = li.querySelector('a');
      const t = ((a && a.textContent) || li.textContent || '').trim();
      if (t === '100') target = li;
    });
    if (!target) return false;
    target.click();
    return true;
  }

  function getQuoteDescription() {
    const xp = '//*[@id="custom-fields-section"]/div/div[' + 1 + ']/div/div[' + 2 + ']/div/span[' + 2 + ']';
    const span = xpath(xp);
    if (span) return (span.textContent || '').trim();
    const info = document.querySelector('#custom-fields-section .short-quote-section-info');
    if (info) {
      const secs = info.querySelectorAll('.short-info-section');
      for (let i = 0; i < secs.length; i++) {
        const spans = secs.item(i).querySelectorAll('span');
        if (spans.length >= 2 && /description/i.test(spans.item(0).textContent || '')) {
          return (spans.item(1).textContent || '').trim();
        }
      }
    }
    return '';
  }

  function getElText(id) {
    const el = document.getElementById(id);
    return el ? (el.textContent || '').trim() : '';
  }

  function buildCsv(table, quoteNo, quoteDesc, b1Val, c1Val) {
    const map = buildColumnMap(table);
    const { byPartQueue, byIndex } = buildPtableUnitPriceMap();
    const rows = [];
    if (quoteDesc || b1Val || c1Val) {
      rows.push([csvEscape(quoteDesc), csvEscape(b1Val), csvEscape(c1Val)].join(','));
    }
    rows.push(COLS.map((c) => csvEscape(c.l)).join(','));
    const tbody = table.querySelector('tbody');
    if (tbody) {
      const trs = Array.from(tbody.querySelectorAll('tr'));
      trs.forEach((tr, rowIdx) => {
        const tds = tr.querySelectorAll('td');
        const out = COLS.map((c) => {
          if (c.k === 'Item_Number') {
            const idx = map['Item_Number'];
            let val = (idx !== undefined && idx < tds.length) ? cellText(tds.item(idx)) : '';
            if (val !== '' && quoteNo) val = quoteNo + '-' + val;
            return csvEscape(val);
          }
          if (c.k === 'Unit_List_Price_YRCR') {
            const partIdx = map['Part_Number'];
            const partVal = (partIdx !== undefined && partIdx < tds.length) ? cellText(tds.item(partIdx)).toLowerCase() : '';
            let price = '';
            if (partVal && byPartQueue[partVal] && byPartQueue[partVal].length > 0) {
              price = byPartQueue[partVal].shift();
            } else if (rowIdx < byIndex.length) {
              price = byIndex[rowIdx];
            }
            return csvEscape(price);
          }
          const idx = map[c.k];
          if (idx === undefined || idx >= tds.length) return '';
          return csvEscape(cellText(tds.item(idx)));
        });
        rows.push(out.join(','));
      });
    }
    return rows.join('\r\n');
  }

  function nativeDownloadCsv(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try { document.body.removeChild(a); } catch (_) {}
      try { URL.revokeObjectURL(url); } catch (_) {}
    }, 1500);
  }

  async function onDownload() {
    const btn = document.getElementById('cpqBulkDownloadBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Processing…'; }
    try {
      const copyBtn = document.getElementById('executeAction_95');
      if (!copyBtn) throw new Error('找不到 executeAction_95 (Copy Quote Items)');
      copyBtn.click();
      await sleep(600);
      await waitForLoaded(document);
      try {
        await waitFor(
          () => { const t = document.getElementById('table_4'); return t && t.querySelectorAll('tbody tr').length > 0; },
          30000, 'table_4 数据行渲染'
        );
      } catch (_) {}

      let pageSizeChanged = false;
      if (ensurePageSize100('cartPager')) pageSizeChanged = true;
      if (ensurePageSize100('4')) pageSizeChanged = true;
      if (pageSizeChanged) {
        await waitForLoaded(document);
        try {
          await waitFor(
            () => { const t = document.getElementById('table_4'); return t && t.querySelectorAll('tbody tr').length > 0; },
            30000, 'table_4 分页后重渲'
          );
        } catch (_) {}
      }

      const table = document.getElementById('table_4');
      if (!table) throw new Error('找不到 table_4');

      const titleRoot = document.getElementById('quoteTitleHeaderId');
      let fname = '', suffix = '', quoteNo = '';
      if (titleRoot) {
        const spans = titleRoot.querySelectorAll('span');
        const baseSpan = spans.item(0) || titleRoot;
        const baseText = (baseSpan.textContent || '').trim();
        fname = baseText;
        const qm = baseText.match(/\d+/);
        if (qm) quoteNo = qm.at(0);
        if (spans.item(1)) {
          const s2 = (spans.item(1).textContent || '').trim().replace(/^\/+/, '').trim();
          if (!/^master$/i.test(s2)) {
            const m = s2.match(/revision\s+(\d+)/i);
            if (m) suffix = '_Revision_' + m.at(1);
          }
        }
      }
      if (!fname) fname = 'CPQ_Quote';
      fname = fname.replace(/#/g, '').replace(/[\/\\:*?"<>|]/g, '_').trim() + suffix + '.csv';

      const csv = buildCsv(table, quoteNo, getQuoteDescription(), getElText('readOnly_199'), getElText('readOnly_202'));
      nativeDownloadCsv(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }), fname);
    } catch (err) {
      alert('CPQ Download 出错: ' + (err && err.message ? err.message : err));
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Download'; }
    }
  }

  function ensureDownloadButton() {
    const section = document.getElementById('productbulkentry-section');
    if (!section || document.getElementById('cpqBulkDownloadBtn')) return;
    injectStyle();

    const btn = document.createElement('button');
    btn.id = 'cpqBulkDownloadBtn';
    btn.type = 'button';
    btn.className = 'cpq-dl-btn';
    btn.textContent = 'Download';
    btn.addEventListener('click', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      onDownload();
    });

    const header = section.querySelector('.fiori3-quote-section-header') || section;
    const h3 = header.querySelector('h3') || section.querySelector('h3');
    if (h3 && h3.parentNode) h3.parentNode.insertBefore(btn, h3.nextSibling);
    else if (header && header.parentNode) header.parentNode.insertBefore(btn, header.nextSibling);
    else section.appendChild(btn);
  }

  setInterval(ensureDownloadButton, 1500);
})();
