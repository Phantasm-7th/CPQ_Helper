(function () {
  'use strict';

  const WRAP_ID = 'cpqBatchIndexWrap';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /* 0. 挂载网络监听，用于感知统一转圈何时结束 */
  if (!window.__cpqBatchIdxNetInstalled) {
    window.__cpqBatchIdxNetInstalled = true;
    window.__cpqBatchIdxPending = 0;

    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function () {
      window.__cpqBatchIdxPending++;
      const done = () => { window.__cpqBatchIdxPending = Math.max(0, window.__cpqBatchIdxPending - 1); };
      this.addEventListener('loadend', done);
      try { return origSend.apply(this, arguments); } catch (e) { done(); throw e; }
    };

    if (typeof window.fetch === 'function') {
      const origFetch = window.fetch.bind(window);
      window.fetch = function () {
        window.__cpqBatchIdxPending++;
        const done = () => { window.__cpqBatchIdxPending = Math.max(0, window.__cpqBatchIdxPending - 1); };
        const p = origFetch.apply(window, arguments);
        if (p && typeof p.finally === 'function') p.finally(done);
        else Promise.resolve(p).then(done, done);
        return p;
      };
    }
  }

  /* 1. 样式注入 */
  function injectStyle() {
    if (document.getElementById('cpqBatchIndexStyle')) return;
    const s = document.createElement('style');
    s.id = 'cpqBatchIndexStyle';
    s.textContent =
      '#' + WRAP_ID + '{display:flex;align-items:center;justify-content:center;gap:4px;' +
      'margin:0 auto 4px auto;padding:2px 0;font-weight:normal;line-height:normal;}' +
      '#' + WRAP_ID + ' input{width:62px;height:22px;padding:0 5px;font-size:12px;color:#333;' +
      'border:1.5px solid #9D00CC;border-radius:4px;background:#fff;outline:none;box-sizing:border-box;}' +
      '#' + WRAP_ID + ' input:focus{box-shadow:0 0 0 2px rgba(157,0,204,.25);}' +
      '#' + WRAP_ID + ' button{height:22px;padding:0 7px;font-size:11px;font-weight:600;color:#fff;' +
      'background:linear-gradient(135deg,#CC00FF 0%,#9D00CC 100%);border:none;border-radius:4px;' +
      'cursor:pointer;white-space:nowrap;line-height:1;}' +
      '#' + WRAP_ID + ' button:hover{filter:brightness(1.08);}' +
      '#' + WRAP_ID + ' button:disabled{opacity:.65;cursor:wait;}';
    (document.head || document.documentElement).appendChild(s);
  }

  /* 2. 获取所有可见商品行的 Item GRP Index 单元格 */
  function getIndexCells() {
    const table = document.getElementById('itemsTable');
    if (!table) return [];
    return Array.from(table.querySelectorAll('tbody tr'))
      .filter((tr) => tr.offsetParent !== null)
      .map((tr) => tr.querySelector('td[dta-data-title="Item GRP Index"]'))
      .filter(Boolean);
  }

  /* 3. 等待统一算价的转圈结束 */
  async function waitAllDone() {
    await sleep(400);
    const t0 = Date.now();
    let stable = 0;
    while (Date.now() - t0 < 25000) {
      const isBusy = Array.from(document.querySelectorAll(
        '.sapUiLocalBusyIndicator, .sapUiBusy, #loading-indicator, .loading, .spinner, [aria-busy="true"]'
      )).some((e) => {
        const st = window.getComputedStyle(e);
        return st.display !== 'none' && st.visibility !== 'hidden' && e.offsetParent !== null;
      });
      const pending = window.__cpqBatchIdxPending || 0;
      if (!isBusy && pending === 0) {
        stable++;
        if (stable >= 3) return;
      } else {
        stable = 0;
      }
      await sleep(250);
    }
  }

  /* 4. 一次性展开 -> 并发写入所有行的 Knockout 模型 -> 统一等待一次转圈 */
  async function applyBatchIndexFast(valStr, btn, inputEl) {
    const val = String(valStr || '').trim();
    if (!val || isNaN(Number(val))) {
      alert('请输入有效的数字！');
      inputEl.focus();
      return;
    }

    let cells = getIndexCells();
    if (!cells.length) {
      alert('未找到可修改的产品行');
      return;
    }

    btn.disabled = true;
    inputEl.disabled = true;
    const oldText = btn.textContent;
    btn.textContent = '写入中...';

    try {
      /* 第一步：如果单元格还是链接状态，先点开激活整列输入框 */
      const hasVisibleInput = cells.some((td) =>
        Array.from(td.querySelectorAll('input')).some((inp) => inp.offsetParent !== null)
      );

      if (!hasVisibleInput) {
        const firstTd = cells[0];
        const trigger = firstTd.querySelector('a, span[data-bind], .editable-column') || firstTd;
        trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
        trigger.click();
        await sleep(350);
        cells = getIndexCells();
      }

      /* 第二步：确保每一行都已展开成输入框 */
      for (let i = 0; i < cells.length; i++) {
        const td = cells[i];
        const inp = Array.from(td.querySelectorAll('input')).find((el) => el.offsetParent !== null);
        if (!inp) {
          const trigger = td.querySelector('a, span[data-bind], .editable-column') || td;
          trigger.click();
          await sleep(100);
        }
      }

      /* 第三步：获取所有可见输入框，依次写入值并触发 change（真正写入 Knockout 模型，不等待） */
      cells = getIndexCells();
      const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      const inputs = [];

      for (let i = 0; i < cells.length; i++) {
        const inp = Array.from(cells[i].querySelectorAll('input')).find((el) => el.offsetParent !== null);
        if (!inp) continue;
        nativeSetter.call(inp, val);
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        inputs.push(inp);
      }

      /* 第四步：在最后一个输入框上确认提交，然后统一等待一次算价完成 */
      if (inputs.length > 0) {
        const last = inputs[inputs.length - 1];
        last.focus();
        last.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, which: 13, bubbles: true }));
        last.blur();
        btn.textContent = '算价中...';
        await waitAllDone();
      }
    } catch (e) {
      alert('批量修改出错：' + (e && e.message ? e.message : e));
    } finally {
      btn.disabled = false;
      inputEl.disabled = false;
      btn.textContent = oldText;
    }
  }

  /* 5. 挂载控件到 Item GRP Index 表头上方 */
  function ensureBatchControl() {
    if (!document.getElementById('itemsTable')) return;
    if (document.getElementById(WRAP_ID)) return;

    const allThs = Array.from(document.querySelectorAll('th'));
    const targetTh = allThs.find((th) => {
      if (th.offsetParent === null) return false;
      const txt = (th.textContent || '').replace(/\s+/g, ' ').trim();
      return /^Item\s*GRP\s*Index$/i.test(txt);
    });

    if (!targetTh) return;
    injectStyle();

    const wrap = document.createElement('div');
    wrap.id = WRAP_ID;

    const inp = document.createElement('input');
    inp.type = 'text';
    inp.placeholder = 'Index值';
    inp.title = '输入要批量设置的 Item GRP Index 数值';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '批量改';

    ['click', 'mousedown', 'mouseup'].forEach((evt) => {
      wrap.addEventListener(evt, (e) => e.stopPropagation());
    });

    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        applyBatchIndexFast(inp.value, btn, inp);
      }
    });

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      applyBatchIndexFast(inp.value, btn, inp);
    });

    wrap.appendChild(inp);
    wrap.appendChild(btn);

    targetTh.insertBefore(wrap, targetTh.firstChild);
  }

  setInterval(ensureBatchControl, 1000);
})();
