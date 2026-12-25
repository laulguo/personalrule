// ==UserScript==
// @name         极简鼠标手势
// @namespace    local.mousegesture
// @version      2.0.4
// @description  纯逻辑极简右键鼠标手势，PointerEvent 高刷采样 + 分段杂波/回弹过滤，无划线无提示无冷却，document-start 注入
// @match        *://*/*
// @match        file:///*
// @grant        none
// @run-at       document-start
// @charset      UTF-8
// ==/UserScript==

(() => {
'use strict';

/* ══════════════ 配置区（直接改这里即可） ══════════════ */

const CFG = {
    threshold: 2,              // 触发手势的最小拖动距离（px）
    step: 2,                   // 次方向最小有效段长（px）
    noiseRatio: 0.25,          // 次方向杂波占比阈值（相对最长段）
    noiseCap: 20,              // 杂波过滤上限（px），超过此长度必保留
    scrollRatio: 0.85,         // 向上/向下单次滚动屏占比（0.85 = 85% 视口高度）
    scrollBehavior: 'instant', // 'instant' 瞬间滚动（连续触发不吞距离）| 'smooth' 平滑滚动
    excludeHosts: []           // 排除站点（hostname 片段，如 ['docs.qq.com']）
};

if (CFG.excludeHosts.some(h => location.hostname.includes(h))) return;

/* ══════════════ 动作表（增删自定义动作改这里） ══════════════ */

const ACTIONS = {
    back:           () => history.back(),
    forward:        () => history.forward(),
    scrollUp:       (ctx) => scrollPage(ctx.target, -1),
    scrollDown:     (ctx) => scrollPage(ctx.target, 1),
    scrollToTop:    (ctx) => scrollEdge(ctx.target, 'top'),
    scrollToBottom: (ctx) => scrollEdge(ctx.target, 'bottom'),
    reload:         () => reloadPage()
};

/* ══════════════ 手势映射（U上 D下 L左 R右） ══════════════ */

const GESTURES = {
    L:  'back',           // ← 后退
    R:  'forward',        // → 前进
    U:  'scrollUp',       // ↑ 向上滚动
    D:  'scrollDown',     // ↓ 向下滚动
    LU: 'scrollToTop',    // ← ↑ 到顶部
    LD: 'scrollToBottom', // ← ↓ 到底部
    UD: 'reload',         // ↑ ↓ 刷新
    DU: 'reload'          // ↓ ↑ 刷新
};

/* ══════════════ 动作实现 ══════════════ */

function reloadPage() {
    try { (window.top || window).location.reload(); }
    catch { location.reload(); }
}

function findScrollable(startEl, dir) {
    const root = document.scrollingElement || document.documentElement;
    let el = startEl instanceof Element ? startEl : null;
    while (el && el !== root && el !== document.body && el !== document.documentElement) {
        if (el.scrollHeight > el.clientHeight + 2) {
            const ov = getComputedStyle(el).overflowY;
            if (ov === 'auto' || ov === 'scroll' || ov === 'overlay') {
                const canMove = dir < 0
                    ? el.scrollTop > 1
                    : el.scrollTop + el.clientHeight < el.scrollHeight - 1;
                if (canMove) return el;
            }
        }
        el = el.parentElement || (el.getRootNode && el.getRootNode().host) || null;
    }
    return null;
}

function scrollPage(target, dir) {
    const box = findScrollable(target, dir);
    if (box) {
        box.scrollBy({ top: Math.round(box.clientHeight * CFG.scrollRatio) * dir, behavior: CFG.scrollBehavior });
    } else {
        window.scrollBy({ top: Math.round(window.innerHeight * CFG.scrollRatio) * dir, behavior: CFG.scrollBehavior });
    }
}

function scrollEdge(target, edge) {
    const dir = edge === 'top' ? -1 : 1;
    const box = findScrollable(target, dir);
    if (box) {
        box.scrollTo({ top: edge === 'top' ? 0 : box.scrollHeight, behavior: CFG.scrollBehavior });
    } else {
        const maxY = Math.max(
            document.documentElement ? document.documentElement.scrollHeight : 0,
            document.body ? document.body.scrollHeight : 0
        );
        window.scrollTo({ top: edge === 'top' ? 0 : maxY, behavior: CFG.scrollBehavior });
    }
}

/* ══════════════ 手势核心（PointerEvent 高刷采样 + 分段回弹过滤） ══════════════ */

let state = 'idle'; // 'idle' | 'pending' | 'active' | 'canceled'
let activePointerId = null;
let refX = 0, refY = 0;
let startTarget = null;
let segs = []; // [{ dir, len }]
let suppressMenu = false;

function getDir(dx, dy) {
    return Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'R' : 'L') : (dy > 0 ? 'D' : 'U');
}

function pushSeg(dir, len) {
    const last = segs[segs.length - 1];
    if (last && last.dir === dir) last.len += len;
    else segs.push({ dir, len });
}

function reset() {
    state = 'idle';
    activePointerId = null;
    segs = [];
    startTarget = null;
}

function resolveGesture() {
    let list = segs;
    while (list.length > 1) {
        let maxLen = 0, maxIdx = 0;
        for (let i = 0; i < list.length; i++) {
            if (list[i].len > maxLen) {
                maxLen = list[i].len;
                maxIdx = i;
            }
        }
        const cut = Math.max(CFG.step, Math.min(maxLen * CFG.noiseRatio, CFG.noiseCap));
        const next = [];
        for (let i = 0; i < list.length; i++) {
            const s = list[i];
            if (i !== maxIdx && s.len < cut) continue;
            const prev = next[next.length - 1];
            if (prev && prev.dir === s.dir) prev.len += s.len;
            else next.push({ dir: s.dir, len: s.len });
        }
        if (next.length === list.length) break;
        list = next;
    }
    return list.map(s => s.dir).join('');
}

function finishGesture() {
    const code = resolveGesture();
    const target = startTarget;
    reset();
    const fn = ACTIONS[GESTURES[code]];
    if (fn) fn({ target, gesture: code });
}

function trackPoint(x, y, flush = false) {
    const dx = x - refX, dy = y - refY;
    const dist = Math.hypot(dx, dy);

    if (state === 'pending') {
        if (dist < CFG.threshold) return;
        state = 'active';
        pushSeg(getDir(dx, dy), dist);
        refX = x;
        refY = y;
        return;
    }

    if (dist === 0) return;
    const d = getDir(dx, dy);
    const last = segs[segs.length - 1];
    if (last && d === last.dir) {
        last.len += dist;
        refX = x;
        refY = y;
    } else if (dist >= (flush ? 1 : CFG.step)) {
        pushSeg(d, dist);
        refX = x;
        refY = y;
    }
}

function beginGesture(e) {
    suppressMenu = false;
    state = 'pending';
    activePointerId = e.pointerId !== undefined ? e.pointerId : null;
    refX = e.clientX;
    refY = e.clientY;
    startTarget = (e.composedPath && e.composedPath()[0]) || e.target;
    segs = [];
}

function matchPointer(e) {
    if (activePointerId === null && e.pointerId !== undefined) activePointerId = e.pointerId;
    return activePointerId === null || e.pointerId === activePointerId;
}

function feedMoveEvents(e, flush = false) {
    const list = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
    if (list && list.length) {
        for (let i = 0; i < list.length; i++) {
            trackPoint(list[i].clientX, list[i].clientY, flush && i === list.length - 1);
        }
    } else {
        trackPoint(e.clientX, e.clientY, flush);
    }
}

window.addEventListener('pointerdown', (e) => {
    if (!e.isTrusted || e.button !== 2 || e.pointerType === 'touch') return;
    beginGesture(e);
}, true);

window.addEventListener('mousedown', (e) => {
    if (!e.isTrusted || e.button !== 2 || state !== 'idle') return;
    beginGesture(e);
}, true);

window.addEventListener('pointermove', (e) => {
    if (!e.isTrusted || e.pointerType === 'touch') return;
    if (state === 'idle') {
        if (e.button === 2 && (e.buttons & 2) !== 0) beginGesture(e);
        return;
    }
    if ((state !== 'pending' && state !== 'active') || !matchPointer(e)) return;

    const released = (e.buttons & 2) === 0;
    feedMoveEvents(e, released);

    if (released) {
        if (state === 'active') {
            suppressMenu = true;
            finishGesture();
        } else {
            reset();
        }
    }
}, true);

window.addEventListener('pointerup', (e) => {
    if (!e.isTrusted || !matchPointer(e) || e.button !== 2) return;
    if (state === 'pending' || state === 'active') trackPoint(e.clientX, e.clientY, true);
    if (state === 'active') {
        suppressMenu = true;
        finishGesture();
    } else if (state === 'canceled') {
        suppressMenu = true;
        reset();
    } else if (state === 'pending') {
        reset();
    }
}, true);

window.addEventListener('pointercancel', (e) => {
    if (!e.isTrusted || !matchPointer(e)) return;
    if (state === 'active') {
        suppressMenu = true;
        finishGesture();
    } else if (state !== 'idle') {
        reset();
    }
}, true);

window.addEventListener('contextmenu', (e) => {
    if (!e.isTrusted) return;
    if (state === 'pending' || state === 'active') trackPoint(e.clientX, e.clientY, true);
    if (state === 'active') {
        e.preventDefault();
        e.stopImmediatePropagation();
        finishGesture();
    } else if (state === 'canceled' || suppressMenu) {
        e.preventDefault();
        e.stopImmediatePropagation();
        suppressMenu = false;
        if (state === 'canceled') reset();
    }
}, true);

window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state === 'active') {
        state = 'canceled';
        segs = [];
    }
}, true);

window.addEventListener('blur', (e) => {
    if (e.target !== window) return;
    if (state !== 'idle') reset();
    suppressMenu = false;
}, false);

})();
