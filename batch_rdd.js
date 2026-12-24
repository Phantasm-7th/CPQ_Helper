(function initBatchSelectedDate() {
    function injectBatchSelector() {
        const rddSection = document.getElementById('rdd-section');
        if (!rddSection) return;

        // 匹配所有可见的 Selected Date 表头（兼容固定表头和普通表头）
        const targetThs = Array.from(
            rddSection.querySelectorAll('th[class*="QT-COL-Order_Requested_Delivery_Date-Selected_Date"]')
        );

        targetThs.forEach(targetTh => {
            if (targetTh.querySelector('.cpq-batch-selected-date')) return;

            const batchSelect = document.createElement('select');
            batchSelect.className = 'cpq-batch-selected-date form-control';
            batchSelect.style.cssText = 'margin-bottom: 6px; height: 26px; padding: 2px 4px; font-size: 12px; width: 100%; border: 1px solid #0070d2; border-radius: 3px; background-color: #f4f8fb; color: #333; cursor: pointer;';

            const options = [
                { text: '⚡ 批量设置...', value: '' },
                { text: 'Current', value: 'Current' },
                { text: 'Target', value: 'Target' },
                { text: 'Customer', value: 'Customer' }
            ];

            options.forEach(opt => {
                const optionEl = document.createElement('option');
                optionEl.value = opt.value;
                optionEl.textContent = opt.text;
                batchSelect.appendChild(optionEl);
            });

            batchSelect.addEventListener('click', (e) => e.stopPropagation());

            batchSelect.addEventListener('change', function (e) {
                e.stopPropagation();
                const chosenText = this.value;
                if (!chosenText) return;

                // 1. 扩大范围：直接在整个 rdd-section 区域查找目标列的下拉框（解决表头与表体分离的 table 问题）
                let cellSelects = Array.from(
                    rddSection.querySelectorAll('td[class*="QT-COL-Order_Requested_Delivery_Date-Selected_Date"] select')
                );

                // 2. 兜底匹配：如果 td 上没有该类名，则按内部选项特征（包含 Current/Target/Customer）查找
                if (cellSelects.length === 0) {
                    cellSelects = Array.from(rddSection.querySelectorAll('tbody select')).filter(sel => {
                        if (sel.classList.contains('cpq-batch-selected-date')) return false;
                        const opts = Array.from(sel.options).map(o => o.text.trim());
                        return opts.includes('Current') && opts.includes('Target') && opts.includes('Customer');
                    });
                }

                // 获取原生 value setter，绕过框架拦截
                const nativeSelectSetter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
                let updatedCount = 0;

                cellSelects.forEach(sel => {
                    const matchedOption = Array.from(sel.options).find(
                        o => o.text.trim() === chosenText || o.value.trim() === chosenText
                    );

                    if (matchedOption && sel.value !== matchedOption.value) {
                        nativeSelectSetter.call(sel, matchedOption.value);
                        matchedOption.selected = true;

                        // 同时触发原生事件、jQuery 事件以及 Knockout 数据更新
                        sel.dispatchEvent(new Event('input', { bubbles: true }));
                        sel.dispatchEvent(new Event('change', { bubbles: true }));
                        if (window.jQuery) {
                            window.jQuery(sel).trigger('change');
                        }
                        updatedCount++;
                    }
                });

                console.log(`[CPQ Helper - Batch RDD] 匹配到 ${cellSelects.length} 个下拉框，成功将 ${updatedCount} 行批量设为: ${chosenText}`);
            });

            targetTh.insertBefore(batchSelect, targetTh.firstChild);
        });
    }

    const observer = new MutationObserver(() => injectBatchSelector());
    observer.observe(document.body, { childList: true, subtree: true });
    injectBatchSelector();
})();
