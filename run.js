/* 0. 安装底层网络请求监听器：实时统计正在进行的 XHR 和 Fetch 请求数 */
(function installNetMonitor() {
    if (window.__cpqFourNetInstalled) return;
    window.__cpqFourNetInstalled = true;
    window.__cpqFourPending = 0;

    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function () {
        window.__cpqFourPending++;
        const done = () => { window.__cpqFourPending = Math.max(0, window.__cpqFourPending - 1); };
        this.addEventListener('loadend', done);
        try { return origSend.apply(this, arguments); } catch (e) { done(); throw e; }
    };

    if (typeof window.fetch === 'function') {
        const origFetch = window.fetch.bind(window);
        window.fetch = function () {
            window.__cpqFourPending++;
            const done = () => { window.__cpqFourPending = Math.max(0, window.__cpqFourPending - 1); };
            const p = origFetch.apply(window, arguments);
            if (p && typeof p.finally === 'function') p.finally(done);
            else Promise.resolve(p).then(done, done);
            return p;
        };
    }
})();

/* 1. 定时注入按钮 + 跨页面接力检测 */
setInterval(() => {
    const saveBtn = Array.from(document.querySelectorAll('a, button')).find(e => e.innerText && e.innerText.trim() === 'Save Quote');
    if (saveBtn) {
        if (!document.getElementById('my-one-click-btn')) {
            const b1 = document.createElement('button');
            b1.id = 'my-one-click-btn'; b1.innerText = '⚡ 一键四连'; b1.type = 'button';
            b1.style.cssText = 'margin-left:8px; padding:6px 12px; background:#0070f2; color:#fff; border:none; border-radius:4px; cursor:pointer; font-weight:bold;';
            b1.onclick = startAutomation;
            saveBtn.parentElement.appendChild(b1);
        }
        if (!document.getElementById('my-project-quote-btn')) {
            const b2 = document.createElement('button');
            b2.id = 'my-project-quote-btn'; b2.innerText = '⚡ 一键项目单'; b2.type = 'button';
            b2.style.cssText = 'margin-left:8px; padding:6px 12px; background:#0a6ed1; color:#fff; border:none; border-radius:4px; cursor:pointer; font-weight:bold;';
            b2.onclick = startProjectQuoteAutomation;
            saveBtn.parentElement.appendChild(b2);
        }
    }

    if (sessionStorage.getItem('cpq_pending_delivery_block') === '1') {
        const rendered = Array.from(document.querySelectorAll('.select2-selection__rendered')).find(
            e => e.offsetParent !== null && (e.innerText || '').trim().includes('Delivery Block Status')
        );
        if (rendered && !window._isRunningDeliveryBlock) {
            window._isRunningDeliveryBlock = true;
            sessionStorage.removeItem('cpq_pending_delivery_block');
            finishOrderDeliveryBlock().finally(() => { window._isRunningDeliveryBlock = false; });
        }
    }
}, 1000);

const realClick = (el) => {
    if (!el) return;
    /* 如果命中了内部的 span/div，自动向上找到绑定了点击事件的外层 <a> 或 <button> */
    const clickable = el.closest('a, button') || el;
    if (typeof clickable.focus === 'function') clickable.focus();
    if (typeof clickable.dispatchEvent === 'function') {
        ['mousedown', 'mouseup', 'click'].forEach(t => clickable.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window })));
    } else if (typeof clickable.click === 'function') {
        clickable.click();
    }
};

/* 100% 严格等待函数：转圈消失 + 按钮恢复 + 后台网络请求彻底归零 */
const waitStrictlyComplete = async (btn, step) => {
    if (btn && step) btn.innerText = `⏳ ${step}...`;
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    await sleep(1200);

    const maxWait = 90000;
    const t0 = Date.now();
    let stableCount = 0;

    while (Date.now() - t0 < maxWait) {
        const isVisualLoading = Array.from(document.querySelectorAll(
            '#loading-indicator, .loading, .loader, .spinner, .sapUiLocalBusyIndicator, .sapUiBusy, [aria-busy="true"]'
        )).some(e => {
            const st = window.getComputedStyle(e);
            return st.display !== 'none' && st.visibility !== 'hidden' && e.offsetParent !== null;
        });

        const dd = document.querySelector('#actionsDropdown');
        const sb = Array.from(document.querySelectorAll('a, button')).find(e => (e.textContent || '').trim() === 'Save Quote');
        const isUiDisabled =
            (dd && (dd.disabled || dd.getAttribute('aria-disabled') === 'true' || dd.classList.contains('sapUiBtnDisabled'))) ||
            (sb && (sb.disabled || sb.classList.contains('disabled')));

        const pendingNet = window.__cpqFourPending || 0;

        if (!isVisualLoading && !isUiDisabled && pendingNet === 0) {
            stableCount++;
            if (stableCount >= 4) return;
        } else {
            stableCount = 0;
        }
        await sleep(400);
    }
};

/* 第 5 步：严格等待 Confirmation 弹窗出现，点击 Yes，并等待弹窗关闭和后台同步彻底完成 */
const waitAndConfirmYes = async (btn) => {
    if (btn) btn.innerText = '⏳ 5/5 确认Yes...';
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const start = Date.now();
    let clicked = false;

    /* 最多等待 10 秒让 Confirmation 弹窗出现 */
    while (Date.now() - start < 10000) {
        const modal = document.getElementById('ConfirmHighStakeActionModal');
        const yesBtn = document.getElementById('confirmHighStakesActionButton') ||
            Array.from(document.querySelectorAll('#ConfirmHighStakeActionModal button.btn-primary, .modal.in button.btn-primary, .modal.show button.btn-primary')).find(
                e => e.offsetParent !== null && (e.textContent || '').trim() === 'Yes'
            );

        const isModalVisible = modal ? (window.getComputedStyle(modal).display !== 'none') : true;

        if (yesBtn && yesBtn.offsetParent !== null && isModalVisible) {
            await sleep(500); /* 等弹窗动画完全就绪 */
            realClick(yesBtn);
            clicked = true;
            break;
        }
        await sleep(300);
    }

    if (!clicked) {
        throw new Error('第 5 步失败：未检测到 Update Sales Quote 确认弹窗 (Yes)');
    }

    /* 点击 Yes 后，严格等待同步转圈和后台网络请求彻底完成 */
    await waitStrictlyComplete(btn, '5/5 同步中');
};

async function startAutomation() {
    const btn = document.getElementById('my-one-click-btn');
    if (btn) { btn.disabled = true; btn.style.opacity = '0.7'; }
    const openMenu = async () => {
        const m = document.querySelector('[id^="actionsDropdown"]');
        if (!m) throw new Error('未找到三个点按钮');
        if (m.getAttribute('aria-expanded') !== 'true' && !(m.parentElement && m.parentElement.classList.contains('open'))) {
            realClick(m); await new Promise(r => setTimeout(r, 800));
        }
    };
    const clickAct = async (txt, menu = false, to = 15000) => {
        const st = Date.now();
        while (Date.now() - st < to) {
            if (menu) await openMenu();
            /* 优先直接查找外层 <a> 或 <button> 标签，确保触发 Knockout 绑定事件 */
            const primaryBtns = Array.from(document.querySelectorAll('a, button')).filter(
                e => (e.textContent || '').trim() === txt
            );
            const targetBtn = primaryBtns.find(e => e.getBoundingClientRect().width > 0) || (menu ? primaryBtns.at(0) : null);
            if (targetBtn) {
                realClick(targetBtn);
                return;
            }
            await new Promise(r => setTimeout(r, 400));
        }
        throw new Error(`超时未找到：【${txt}】`);
    };
    try {
        /* 第 1 步：Get Costing */
        await clickAct('Get Costing', true);
        await waitStrictlyComplete(btn, '1/5 Costing');

        /* 第 2 步：Get Lead Time */
        await clickAct('Get Lead Time', true);
        await waitStrictlyComplete(btn, '2/5 Lead Time');

        /* 第 3 步：Save Quote */
        await clickAct('Save Quote', false);
        await waitStrictlyComplete(btn, '3/5 Save');

        /* 第 4 步：Update Sales Quote（精准点击外层 <a> 标签触发弹窗） */
        await clickAct('Update Sales Quote', false);
        if (btn) btn.innerText = '⏳ 4/5 Update...';

        /* 第 5 步：等待确认框弹出 -> 点击 Yes -> 等待后台同步彻底结束 */
        await waitAndConfirmYes(btn);

        alert('🎉 全部 5 个步骤（含确认 Yes）已按顺序执行完成！');
    } catch (e) { alert('❌ ' + e.message); }
    finally { if (btn) { btn.disabled = false; btn.style.opacity = '1'; btn.innerText = '⚡ 一键四连'; } }
}
/* 阶段一：在 Quotation 页设置前两项，留下接力暗号并点击 Order 标签页 */
async function startProjectQuoteAutomation() {
    const btn = document.getElementById('my-project-quote-btn');
    if (btn) { btn.disabled = true; btn.style.opacity = '0.7'; }
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));

    const setSelect = async (labelTxt, valTxt) => {
        const ls = Array.from(document.querySelectorAll('label, span, div')).filter(e => e.offsetParent !== null && (e.innerText || '').trim() === labelTxt);
        if (!ls.length) throw new Error(`未找到标签：【${labelTxt}】`);
        const targetLabel = ls.find(e => e.tagName === 'LABEL') || ls.at(0);
        let box = targetLabel.parentElement, sel = null;
        for (let i = 0; i < 4 && box; i++) {
            if (box.querySelectorAll('label').length > 1) break;
            sel = box.querySelector('select'); if (sel) break; box = box.parentElement;
        }
        if (!sel) throw new Error(`未找到【${labelTxt}】下拉框`);
        const opt = Array.from(sel.options).find(o => {
            const t = (o.text || '').trim();
            return valTxt === 'No' ? (t === 'No' || t === 'NO' || t.startsWith('No ')) : t.includes(valTxt);
        });
        if (!opt) throw new Error(`未找到选项：【${valTxt}】`);
        sel.focus(); sel.value = opt.value; opt.selected = true;
        ['input', 'change', 'blur'].forEach(ev => sel.dispatchEvent(new Event(ev, { bubbles: true })));
        await sleep(800);
    };

    try {
        if (!Array.from(document.querySelectorAll('label, span, div')).some(e => e.offsetParent !== null && (e.innerText || '').trim() === 'Distribution Channel')) {
            const qTabs = Array.from(document.querySelectorAll('a, li, span, button')).filter(e => e.offsetParent !== null && (e.innerText || '').trim() === 'Quotation');
            if (qTabs.length) realClick(qTabs.at(-1));
            await sleep(1500);
        }

        if (btn) btn.innerText = '⏳ 1/3 渠道...';
        await setSelect('Distribution Channel', 'Sales Project');

        if (btn) btn.innerText = '⏳ 2/3 Extranet...';
        await setSelect('Item Selection Allowed on Extranet', 'No');

        if (btn) btn.innerText = '⏳ 跳转 Order...';
        sessionStorage.setItem('cpq_pending_delivery_block', '1');
        const oTabs = Array.from(document.querySelectorAll('a, li, span, button')).filter(e => e.offsetParent !== null && (e.innerText || '').trim() === 'Order');
        if (!oTabs.length) throw new Error('未找到 Order 标签页');
        realClick(oTabs.at(-1));
    } catch (e) {
        sessionStorage.removeItem('cpq_pending_delivery_block');
        alert('❌ ' + e.message);
        if (btn) { btn.disabled = false; btn.style.opacity = '1'; btn.innerText = '⚡ 一键项目单'; }
    }
}

/* 阶段二：Order 页面加载出 Delivery Block Status 后自动接力执行第 3 步 */
async function finishOrderDeliveryBlock() {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const btn = document.getElementById('my-project-quote-btn');
    if (btn) { btn.disabled = true; btn.style.opacity = '0.7'; btn.innerText = '⏳ 3/3 交货冻结...'; }

    try {
        await sleep(1000);
        const rendered = Array.from(document.querySelectorAll('.select2-selection__rendered')).find(
            e => e.offsetParent !== null && (e.innerText || '').trim().includes('Delivery Block Status')
        );
        if (!rendered) throw new Error('未找到 Delivery Block Status 控件');

        const selection = rendered.closest('.select2-selection');
        selection.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
        await sleep(800);

        const searchField = document.querySelector('input.select2-search__field');
        if (!searchField || searchField.offsetParent === null) throw new Error('未能展开 Delivery Block Status 搜索框');
        searchField.focus();
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(searchField, 'Y5');
        searchField.dispatchEvent(new Event('input', { bubbles: true }));
        searchField.dispatchEvent(new KeyboardEvent('keyup', { key: '5', keyCode: 53, which: 53, bubbles: true }));
        await sleep(800);

        const targetOpt = Array.from(document.querySelectorAll('.select2-results__option')).find(
            e => (e.innerText || '').trim().includes('Y5 Internal check')
        );
        if (!targetOpt) throw new Error('未找到选项：Y5 Internal check');

        ['mouseenter', 'mouseover', 'mousedown', 'mouseup', 'click'].forEach(evt => {
            targetOpt.dispatchEvent(new MouseEvent(evt, { bubbles: true, cancelable: true, view: window }));
        });
        await sleep(600);

        alert('✅ 项目单三项属性已全部设置完成！');
    } catch (e) {
        alert('❌ 第3步失败：' + e.message);
    } finally {
        const b = document.getElementById('my-project-quote-btn');
        if (b) { b.disabled = false; b.style.opacity = '1'; b.innerText = '⚡ 一键项目单'; }
    }
}
