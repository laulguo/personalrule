// ==UserScript==
// @name         干掉百度首页推荐标签 (增强版)
// @namespace    http://tampermonkey.net/
// @version      2.3
// @description  仅保留导航标签，强制「我的导航」链接在当前页打开，并无闪烁隐藏「百度搭子」
// @author       sitorhy & laulguo
// @match        https://www.baidu.com/
// @icon         https://www.baidu.com/favicon.ico
// @run-at       document-start
// @grant        GM_addStyle
// @license      MIT
// @updateURL    https://gitee.com/laulguo/personalrule/raw/master/%E5%B9%B2%E6%8E%89%E7%99%BE%E5%BA%A6%E9%A6%96%E9%A1%B5%E6%8E%A8%E8%8D%90%E6%A0%87%E7%AD%BE%E4%B8%AA%E4%BA%BA%E4%BF%AE%E6%94%B9%E7%89%88.user.js
// ==/UserScript==

(function () {
    'use strict';

    // =================================================================
    // 1. 最优先：在首帧渲染前注入 CSS，彻底杜绝「一闪而过」
    // =================================================================
    const SLOT_PX = 72;

    const HIDE_SELECTOR = [
        '#chat-input-extension',
        '#chat-input-extension div[class^="panel-list"]',
        '#chat-input-extension div[class*="panel-sample"]',
        '#chat-input-extension div[class*="guide-bub"]',
        '#s_lm_wrap',
        '#s_new_search_guide',
        'a[data-name="tjdumate"]',
        'a[href*="dumate.baidu.com"]'
    ].join(',');

    const EARLY_CSS = `
        ${HIDE_SELECTOR} {
            display: none !important;
            visibility: hidden !important;
            height: 0 !important;
            min-height: 0 !important;
            margin: 0 !important;
            padding: 0 !important;
            border: 0 !important;
        }

        /* 收掉百度给搭子气泡预留的 ${SLOT_PX}px 槽位 */
        .smart_input_height_superman #head_wrapper.search-box-new-head-wrapper {
            height: calc(22vh + 172px - ${SLOT_PX}px) !important;
            min-height: calc(165px + var(--input-height, 100px)) !important;
        }
        #head_wrapper #s_lm_wrap {
            margin: 0 auto !important;
        }

        /* 原始脚本的隐藏样式也提前注入，一并消除闪烁 */
        .ai_app_wrapper_1ZRN3,
        [class^="ai_app_wrapper"],
        #s_menus_wrapper > span:nth-child(2) {
            display: none !important;
        }
    `;

    if (typeof GM_addStyle === 'function') {
        GM_addStyle(EARLY_CSS);
    } else {
        const style = document.createElement('style');
        style.textContent = EARLY_CSS;
        (document.head || document.documentElement).appendChild(style);
    }

    // =================================================================
    // 2. 等待 DOM 就绪后再执行 JS 逻辑（避免 document-start 时 body 为 null）
    // =================================================================
    function onDOMReady(fn) {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', fn, { once: true });
        } else {
            fn();
        }
    }

    onDOMReady(() => {
        // -------------------------------------------------------------
        // 仅强制「我的导航」内的链接在当前标签页打开
        // -------------------------------------------------------------
        const NAV_LINK_SELECTOR = '#s_xmancard_desktop .site-wrapper a[target="_blank"]';

        function forceNavLinksInCurrentTab() {
            const processLinks = () => {
                document.querySelectorAll(NAV_LINK_SELECTOR).forEach(link => {
                    link.removeAttribute('target');
                });
            };

            processLinks();

            const observeTarget = document.querySelector('#s_content_100')
                || document.querySelector('#s_mancard_main')
                || document.body;

            new MutationObserver((mutationsList) => {
                for (const mutation of mutationsList) {
                    if (mutation.type === 'childList' && mutation.addedNodes.length > 0) {
                        processLinks();
                        break;
                    }
                }
            }).observe(observeTarget, { childList: true, subtree: true });
        }

        forceNavLinksInCurrentTab();

        // 注意：不再通过 JS 删除 #chat-input-extension 节点，
        // 否则会破坏百度新版搜索框（San.js）的组件结构导致单击搜索失效；
        // 顶部 EARLY_CSS 已无闪烁隐藏「百度搭子」。

        // -------------------------------------------------------------
        // 原始脚本功能：仅保留「我的常用 / 关注」标签
        // -------------------------------------------------------------
        const allFavTabText = ['关注', '我的常用'];
        const removeAiWrapper = true;

        const s_menus_wrapper = document.querySelector('#s_menus_wrapper');
        if (!s_menus_wrapper) return;

        const favTabs = Array.from(s_menus_wrapper.childNodes).filter(i =>
            i.id === 's_menu_mine' ||
            (i.innerText && allFavTabText.some(j => i.innerText.indexOf(j) >= 0))
        );

        function createClickTask(t) {
            return new Promise((resolve) => {
                const mine_tab = document.querySelector('#s_menu_mine');
                if (mine_tab) mine_tab.click();
                setTimeout(() => {
                    resolve(Boolean(mine_tab && mine_tab.classList.contains('current')));
                }, t);
            });
        }

        function clearOther() {
            setTimeout(() => {
                document.querySelector('.hot-news-wrapper')?.remove();
                document.querySelector('.s-news-list-wrapper')?.remove();

                if (s_menus_wrapper) {
                    Array.from(s_menus_wrapper.childNodes)
                        .filter(i => !favTabs.includes(i))
                        .forEach(j => j.remove());
                }

                const removeAi = () => {
                    const ai_wrapper = document.querySelector('[class^="ai_app_wrapper"]');
                    if (removeAiWrapper && ai_wrapper) ai_wrapper.remove();
                };

                const targetNode = document.querySelector('.san-card');
                if (!targetNode) return;

                removeAi();
                new MutationObserver(removeAi).observe(targetNode, {
                    attributes: true,
                    childList: true,
                    subtree: true
                });
            }, 0);
        }

        function* tryClick() {
            for (const i of [50, 100, 100, 100, 100, 200, 200, 300, 300, 300]) {
                const success = yield createClickTask(i);
                if (success) {
                    clearOther();
                    break;
                }
            }
        }

        function checkClick(g, success) {
            const { value, done } = success === undefined ? g.next() : g.next(success);
            if (!done) {
                value.then(res => checkClick(g, res));
            }
        }

        const mine_tab = document.querySelector('#s_menu_mine');
        if (mine_tab) {
            if (mine_tab.classList.contains('current')) {
                clearOther();
            } else {
                checkClick(tryClick(), undefined);
            }
        }
    });
})();
