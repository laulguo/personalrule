// ==UserScript==
// @name         超级拖拽（任意方向后台打开）
// @namespace    local.superdrag
// @version      1.1.1
// @description  任意方向拖拽链接/伪链接/图片/网址文字→后台新标签页打开，拖拽普通文字→后台搜索（默认百度，支持油猴菜单切换引擎与站点开关）
// @match        *://*/*
// @match        file:///*
// @grant        GM_openInTab
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        unsafeWindow
// @run-at       document-start
// @charset      UTF-8
// ==/UserScript==

(() => {
'use strict';

/* ══════════════ 配置与常量 ══════════════ */

const CFG = {
    minPx: 15,            // 最小拖动距离（px），防止轻点或框选时误触
    maxUrlChars: 200,     // 文本按网址直开时的最大长度
    maxSearchChars: 2000, // 普通文字拖拽搜索的最大长度
    excludeHosts: []      // 代码内置排除站点（hostname 片段，如 ['docs.qq.com']），与菜单开关合并生效
};

const SEARCH_ENGINES = {
    baidu:  { name: '百度',   url: 'https://www.baidu.com/s?wd=%s' },
    google: { name: 'Google', url: 'https://www.google.com/search?q=%s' },
    bing:   { name: 'Bing',   url: 'https://www.bing.com/search?q=%s' }
};

const STORE_KEYS = {
    engine: 'superdrag_engine_key',
    customUrl: 'superdrag_custom_search_url',
    disabledHosts: 'superdrag_disabled_hosts'
};

// 实例互斥（兼容旧版属性名并升级版本号，避免旧脚本未关闭时重复触发）
const OWNER_ATTR = 'data-dragopen-owner';
const OWNER_VER = 5.2;

const NON_TEXT_INPUT_TYPES = new Set([
    'button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'image', 'hidden'
]);
const PSEUDO_SKIP_TAGS = new Set([
    'HTML', 'BODY', 'MAIN', 'INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'VIDEO', 'AUDIO', 'CANVAS', 'IFRAME'
]);
const WINDOW_OPEN_RE = /\b(?:window|self|globalThis)\.open\s*\(/;
const LOCATION_NAV_RE = /\blocation\s*(?:\.href\s*=|\.(?:assign|replace)\s*\()/;
const STATIC_URL_RE = /\b(?:(?:window|self|globalThis)\.open|location\.(?:assign|replace))\s*\(\s*(['"`])([^'"`]+)\1|\blocation\.href\s*=\s*(['"`])([^'"`]+)\3/;

/* ══════════════ 存储与油猴菜单 ══════════════ */

const gmGet = (k, d) => { try { return typeof GM_getValue === 'function' ? GM_getValue(k, d) : d; } catch { return d; } };
const gmSet = (k, v) => { try { if (typeof GM_setValue === 'function') GM_setValue(k, v); } catch {} };
const getHostKey = () => location.hostname || (location.protocol === 'file:' ? 'file://' : '');
const getCustomUrl = () => String(gmGet(STORE_KEYS.customUrl, '') || '').trim();

function getEngineKey() {
    const key = String(gmGet(STORE_KEYS.engine, 'baidu') || 'baidu');
    return (key === 'custom' || Object.prototype.hasOwnProperty.call(SEARCH_ENGINES, key)) ? key : 'baidu';
}

function buildSearchUrl(text) {
    const key = getEngineKey();
    const tpl = (key === 'custom' ? getCustomUrl() : SEARCH_ENGINES[key]?.url) || SEARCH_ENGINES.baidu.url;
    const encoded = encodeURIComponent(text);
    const url = tpl.includes('%s') ? tpl.replace(/%s/g, encoded) : (tpl + encoded);
    return /^https?:\/\//i.test(url) ? url : SEARCH_ENGINES.baidu.url.replace('%s', encoded);
}

function getDisabledHosts() {
    const raw = gmGet(STORE_KEYS.disabledHosts, []);
    if (Array.isArray(raw)) return raw.filter(Boolean);
    if (typeof raw === 'string') {
        try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) return parsed.filter(Boolean);
        } catch {}
    }
    return [];
}

function isHostDisabled() {
    const host = getHostKey();
    return Boolean(host) && (
        CFG.excludeHosts.some(h => h && host.includes(h)) ||
        getDisabledHosts().includes(host)
    );
}

const menuIds = [];

function refreshMenu() {
    if (window.top !== window.self || typeof GM_registerMenuCommand !== 'function') return;
    if (typeof GM_unregisterMenuCommand === 'function') {
        while (menuIds.length) { try { GM_unregisterMenuCommand(menuIds.pop()); } catch {} }
    }

    const addMenu = (label, fn) => {
        const id = GM_registerMenuCommand(label, fn);
        if (id !== undefined) menuIds.push(id);
    };

    const curKey = getEngineKey();
    const customUrl = getCustomUrl();

    for (const [key, info] of Object.entries(SEARCH_ENGINES)) {
        addMenu(`${curKey === key ? '✓ ' : '　 '}搜索引擎：${info.name}`, () => {
            gmSet(STORE_KEYS.engine, key);
            refreshMenu();
        });
    }

    addMenu(`${curKey === 'custom' ? '✓ ' : '　 '}${customUrl ? '自定义引擎（已配置）' : '自定义搜索引擎...'}`, () => {
        const input = window.prompt(
            '请输入自定义搜索地址（用 %s 代表搜索词，或直接填前缀）：\n例如：https://duckduckgo.com/?q=%s',
            customUrl || 'https://duckduckgo.com/?q=%s'
        );
        if (input === null) return;
        const trimmed = input.trim();
        if (!/^https?:\/\//i.test(trimmed)) {
            window.alert('请输入以 http:// 或 https:// 开头的有效搜索地址。');
            return;
        }
        gmSet(STORE_KEYS.customUrl, trimmed);
        gmSet(STORE_KEYS.engine, 'custom');
        refreshMenu();
    });

    const host = getHostKey();
    if (host) {
        const disabled = getDisabledHosts().includes(host);
        addMenu(
            disabled ? `🚫 当前站点已禁用（点击启用：${host}）` : `✅ 当前站点已启用（点击禁用：${host}）`,
            () => {
                const list = getDisabledHosts();
                const i = list.indexOf(host);
                if (i >= 0) list.splice(i, 1);
                else list.push(host);
                gmSet(STORE_KEYS.disabledHosts, list);
                refreshMenu();
            }
        );
    }
}

/* ══════════════ URL、图片与 DOM 工具 ══════════════ */

const safeGet = (dt, type) => { try { return String(dt.getData(type) || ''); } catch { return ''; } };
const isHttpUrl = url => /^https?:\/\/\S+$/i.test(String(url || '').trim());
const isOpenableImageUrl = url => /^(?:https?:\/\/\S+|blob:|data:image\/)/i.test(String(url || '').trim());
const isLinkTypes = types => types.includes('text/x-moz-url') || types.includes('text/uri-list');
const pageWin = () => { try { return (typeof unsafeWindow !== 'undefined' && unsafeWindow) || window; } catch { return window; } };
const unwrap = node => { try { return (node && node.wrappedJSObject) || node; } catch { return node; } };

function resolveUrl(raw) {
    const s = String(raw || '').trim();
    if (!s || s.startsWith('#') || /^(?:javascript|about):/i.test(s)) return '';
    if (isHttpUrl(s)) return s;
    try {
        const abs = new URL(s, document.baseURI || location.href).href;
        return isHttpUrl(abs) ? abs : '';
    } catch {
        return '';
    }
}

function urlFromTransfer(dt) {
    if (!dt) return '';
    const u1 = safeGet(dt, 'text/x-moz-url').split('\n')[0].trim();
    if (isHttpUrl(u1)) return u1;
    for (const line of safeGet(dt, 'text/uri-list').split('\n')) {
        const s = line.trim();
        if (s && s[0] !== '#' && isHttpUrl(s)) return s;
    }
    return '';
}

function asUrl(text) {
    text = String(text || '').trim();
    if (!text || text.length > CFG.maxUrlChars || /\s/.test(text)) return '';
    if (/^https?:\/\/\S+$/i.test(text)) return text;
    if (/^www\.[a-z0-9-]+(\.[a-z0-9-]+)+([/?#]\S*)?$/i.test(text)) return 'https://' + text;
    if (/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}(?::\d{1,5})?(?:[/?#]\S*)?$/i.test(text)) {
        return 'https://' + text;
    }
    if (/^(?:localhost|\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}(?:[/?#]\S*)?$/i.test(text)) {
        return 'http://' + text;
    }
    return '';
}

function resolveAnchorUrl(anchor) {
    if (!anchor || anchor.tagName !== 'A') return '';
    const raw = (anchor.getAttribute('href') || '').trim();
    if (!raw || raw.startsWith('#') || /^javascript:/i.test(raw)) return '';
    const href = (anchor.href || '').trim();
    return isHttpUrl(href) ? href : '';
}

function resolveImageUrl(img) {
    if (!img || img.tagName !== 'IMG') return '';
    const candidates = [img.currentSrc, img.src, img.getAttribute('data-src'), img.getAttribute('data-original')];
    for (const raw of candidates) {
        const s = String(raw || '').trim();
        if (!s) continue;
        if (isOpenableImageUrl(s)) return s;
        try {
            const abs = new URL(s, document.baseURI || location.href).href;
            if (isOpenableImageUrl(abs)) return abs;
        } catch {}
    }
    return '';
}

function dataUrlToBlobUrl(dataUrl) {
    const m = /^data:([^;,]+)?(;base64)?,(.*)$/is.exec(dataUrl);
    if (!m) return '';
    const type = (m[1] || 'image/png').trim();
    const payload = m[3] || '';
    try {
        const blob = m[2]
            ? new Blob([Uint8Array.from(atob(payload.replace(/\s+/g, '')), c => c.charCodeAt(0))], { type })
            : new Blob([decodeURIComponent(payload)], { type });
        const url = URL.createObjectURL(blob);
        setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 300000);
        return url;
    } catch {
        return '';
    }
}

function walkEventElements(event) {
    if (typeof event.composedPath === 'function') {
        const path = event.composedPath().filter(n => n && n.nodeType === 1);
        if (path.length) return path;
    }
    const out = [];
    let el = event.target?.nodeType === 3 ? event.target.parentElement : event.target;
    while (el && el.nodeType === 1) {
        out.push(el);
        el = el.parentElement || el.getRootNode?.()?.host || null;
    }
    return out;
}

function isEditableNode(node) {
    let el = node?.nodeType === 3 ? node.parentElement : node;
    if (el?.nodeType === 1 && el.isContentEditable) return true;
    while (el && el.nodeType === 1) {
        if (el.getAttribute?.('contenteditable') === 'false') return false;
        if (el.tagName === 'TEXTAREA') return !el.disabled && !el.readOnly;
        if (el.tagName === 'INPUT') {
            if (!NON_TEXT_INPUT_TYPES.has(String(el.type || 'text').toLowerCase())) {
                return !el.disabled && !el.readOnly;
            }
        }
        if (el.getAttribute?.('role') === 'textbox') return true;
        el = el.parentElement || el.getRootNode?.()?.host || null;
    }
    return false;
}

const isEditableEvent = event => walkEventElements(event).some(isEditableNode);

function isPointInSelection(x, y) {
    try {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
        for (let i = 0; i < sel.rangeCount; i++) {
            for (const r of sel.getRangeAt(i).getClientRects()) {
                if (x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 2 && y <= r.bottom + 2) return true;
            }
        }
    } catch {}
    return false;
}

/* ══════════════ JS 伪链接识别（React / Vue / onclick / data-href） ══════════════ */

function extractStaticUrl(src) {
    const m = STATIC_URL_RE.exec(String(src || ''));
    return m ? resolveUrl(m[2] || m[4]) : '';
}

function collectClickHandlers(el) {
    const out = [];
    const raw = unwrap(el);
    if (!raw || raw.nodeType !== 1) return out;

    try {
        for (const k of Object.getOwnPropertyNames(raw)) {
            if (k.startsWith('__reactProps$') || k.startsWith('__reactEventHandlers$')) {
                const fn = raw[k]?.onClick;
                if (typeof fn === 'function') out.push(fn);
            }
        }
    } catch {}

    try {
        const v = raw._vei?.onClick;
        const val = v && (v.value || v);
        if (typeof val === 'function') out.push(val);
        else if (Array.isArray(val)) out.push(...val.filter(f => typeof f === 'function'));
    } catch {}

    try {
        if (typeof raw.onclick === 'function') out.push(raw.onclick);
    } catch {}

    return out;
}

function inspectPseudoLink(el) {
    if (!el || el.nodeType !== 1 || PSEUDO_SKIP_TAGS.has(el.tagName) || isEditableNode(el)) return null;

    for (const fn of collectClickHandlers(el)) {
        let src = '';
        try { src = Function.prototype.toString.call(fn); } catch { continue; }
        if (!src || src.length > 800 || !WINDOW_OPEN_RE.test(src) || LOCATION_NAV_RE.test(src)) continue;
        const url = extractStaticUrl(src);
        return url ? { el, url, handler: null } : { el, url: '', handler: fn };
    }

    const inlineOnclick = el.getAttribute?.('onclick');
    if (inlineOnclick) {
        const url = extractStaticUrl(inlineOnclick);
        if (url) return { el, url, handler: null };
    }

    const dataHref = el.getAttribute?.('data-href') || el.getAttribute?.('data-link') || '';
    if (dataHref) {
        const url = resolveUrl(dataHref);
        if (url) {
            let clickable = el.getAttribute('role') === 'link' || Boolean(inlineOnclick);
            if (!clickable) { try { clickable = getComputedStyle(el).cursor === 'pointer'; } catch {} }
            if (clickable) return { el, url, handler: null };
        }
    }

    return null;
}

function captureOpenUrl(fn, el) {
    if (typeof fn !== 'function') return '';
    const win = pageWin();
    const rawEl = unwrap(el);
    const hadOwn = Object.prototype.hasOwnProperty.call(win, 'open');
    const origOpen = win.open;
    const noop = () => {};
    let captured = '';

    const fakeEvent = {
        type: 'click', target: rawEl, currentTarget: rawEl,
        bubbles: false, cancelable: true, defaultPrevented: false,
        isPropagationStopped: () => true, isDefaultPrevented: () => false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation: noop, stopImmediatePropagation: noop, persist: noop,
        nativeEvent: { preventDefault: noop, stopPropagation: noop, stopImmediatePropagation: noop }
    };

    try {
        win.open = url => {
            if (!captured && url != null) captured = resolveUrl(String(url));
            return null;
        };
        fn.call(rawEl, fakeEvent);
    } catch {} finally {
        try {
            if (hadOwn) win.open = origOpen;
            else delete win.open;
        } catch {
            try { win.open = origOpen; } catch {}
        }
    }
    return captured;
}

function findDragTarget(event) {
    let firstImg = null;
    for (const el of walkEventElements(event)) {
        if (el.tagName === 'BODY' || el.tagName === 'HTML') break;

        if (el.tagName === 'A') {
            const url = resolveAnchorUrl(el);
            if (url) return { kind: 'link', payload: url };
        }
        if (!firstImg && el.tagName === 'IMG') firstImg = el;

        const pseudo = inspectPseudoLink(el);
        if (pseudo) {
            return {
                kind: 'pseudo-link',
                payload: pseudo.url,
                el: pseudo.el,
                handler: pseudo.handler,
                fallbackImg: firstImg ? resolveImageUrl(firstImg) : ''
            };
        }
    }
    const imgUrl = resolveImageUrl(firstImg);
    return imgUrl ? { kind: 'image', payload: imgUrl } : null;
}

/* ══════════════ 实例互斥 ══════════════ */

function claimOwner() {
    const stamp = () => {
        const el = document.documentElement;
        if (!el) return false;
        try {
            if ((parseFloat(el.getAttribute(OWNER_ATTR) || '0') || 0) >= OWNER_VER) return false;
            el.setAttribute(OWNER_ATTR, String(OWNER_VER));
        } catch {}
        return true;
    };
    if (document.documentElement) return stamp();

    const onReady = () => {
        if (!document.documentElement) return;
        document.removeEventListener('readystatechange', onReady, true);
        document.removeEventListener('DOMContentLoaded', onReady, true);
        stamp();
    };
    document.addEventListener('readystatechange', onReady, true);
    document.addEventListener('DOMContentLoaded', onReady, true);
    return true;
}

/* ══════════════ 主拖拽控制器 ══════════════ */

class SuperDrag {
    constructor() {
        this.armed = null;
        this.seq = 0;
        this.reset();
    }

    bindEvent() {
        for (const t of ['mousedown', 'mouseup', 'dragstart', 'dragend', 'keydown']) {
            window.addEventListener(t, this, { capture: true, passive: true });
        }
        for (const t of ['dragenter', 'dragover', 'drop']) {
            window.addEventListener(t, this, { capture: true, passive: false });
        }
        window.addEventListener('blur', this);
    }

    handleEvent(e) {
        this[e.type]?.(e);
    }

    armPseudoLink(el) {
        this.disarmPseudoLink();
        try {
            const hadAttr = el.hasAttribute('draggable');
            const prevAttr = hadAttr ? (el.getAttribute('draggable') || '') : '';
            if (prevAttr !== 'true') el.setAttribute('draggable', 'true');

            let touchedUserDrag = false, prevUserDrag = '', prevUserDragPrio = '';
            if (getComputedStyle(el).webkitUserDrag === 'none') {
                touchedUserDrag = true;
                prevUserDrag = el.style.getPropertyValue('-webkit-user-drag');
                prevUserDragPrio = el.style.getPropertyPriority('-webkit-user-drag');
                el.style.setProperty('-webkit-user-drag', 'element', 'important');
            }
            this.armed = { el, hadAttr, prevAttr, touchedUserDrag, prevUserDrag, prevUserDragPrio };
        } catch {}
    }

    disarmPseudoLink() {
        const a = this.armed;
        if (!a) return;
        this.armed = null;
        try {
            if (a.hadAttr) a.el.setAttribute('draggable', a.prevAttr);
            else a.el.removeAttribute('draggable');
            if (a.touchedUserDrag) {
                if (a.prevUserDrag) a.el.style.setProperty('-webkit-user-drag', a.prevUserDrag, a.prevUserDragPrio);
                else a.el.style.removeProperty('-webkit-user-drag');
            }
        } catch {}
    }

    reset() {
        this.disarmPseudoLink();
        this.leftDown = false;
        this.drag = null;
        this.activeSeq = 0;
        this.dragOrigin = null;
        this.start = { sx: 0, sy: 0, cx: 0, cy: 0 };
        this.last = { sx: 0, sy: 0, cx: 0, cy: 0 };
        this.opened = false;
        this.cancelled = false;
    }

    mousedown(e) {
        if (e.button !== 0 || isHostDisabled()) return;
        this.reset();
        this.seq++;
        this.leftDown = true;
        this.start = { sx: e.screenX || 0, sy: e.screenY || 0, cx: e.clientX || 0, cy: e.clientY || 0 };

        if (!isEditableEvent(e) && !isPointInSelection(this.start.cx, this.start.cy)) {
            const hit = findDragTarget(e);
            if (hit?.kind === 'pseudo-link') this.armPseudoLink(hit.el);
        }
    }

    mouseup() {
        this.disarmPseudoLink();
    }

    keydown(e) {
        if (e.key === 'Escape' && this.drag) {
            this.cancelled = true;
            this.drag = null;
        }
    }

    dragstart(e) {
        if (!this.leftDown || isHostDisabled() || !e.dataTransfer) return;
        this.activeSeq = this.seq;
        this.dragOrigin = e.target || null;
        const dt = e.dataTransfer;
        if (!this.start.sx && !this.start.sy) { this.start.sx = e.screenX || 0; this.start.sy = e.screenY || 0; }
        if (!this.start.cx && !this.start.cy) { this.start.cx = e.clientX || 0; this.start.cy = e.clientY || 0; }

        let types = [];
        try { types = Array.from(dt.types || []); } catch {}
        const targetIsText = e.target?.nodeType === 3;

        // 1. 元素拖拽（非纯文本选区）：由内向外优先识别 <a> 链接、JS 伪链接，再回退 <img>
        if (!targetIsText) {
            const hit = findDragTarget(e);
            if (hit) {
                this.drag = hit;
                if (hit.kind === 'pseudo-link' && !types.length) {
                    try { dt.setData('text/plain', hit.payload || String(hit.el.textContent || '').trim().slice(0, 120) || ' '); } catch {}
                }
                return;
            }
            if (isLinkTypes(types)) {
                this.drag = { kind: 'link', payload: urlFromTransfer(dt) };
                return;
            }
        }

        // 2. 选中文字拖拽（含输入框选区）：网址直开，普通文字后台搜索
        try {
            let text = '';
            const t = e.target;
            if (t?.nodeType === 1 && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) {
                if (typeof t.selectionStart === 'number' && t.selectionEnd > t.selectionStart) {
                    text = String(t.value || '').slice(t.selectionStart, t.selectionEnd);
                }
            }
            if (!text) {
                const sel = window.getSelection();
                text = sel && !sel.isCollapsed ? sel.toString() : '';
            }
            text = String(text || safeGet(dt, 'text/plain') || '').trim();
            if (text) {
                const url = asUrl(text);
                if (url) { this.drag = { kind: 'link', payload: url }; return; }
                if (text.length <= CFG.maxSearchChars) { this.drag = { kind: 'search', payload: text }; return; }
            }
        } catch {}

        // 3. 文本节点但无选区时的链接兜底
        if (isLinkTypes(types)) {
            this.drag = { kind: 'link', payload: urlFromTransfer(dt) };
        }
    }

    dragDistance(e) {
        const sx = (e?.screenX || e?.screenY) ? e.screenX : this.last.sx;
        const sy = (e?.screenX || e?.screenY) ? e.screenY : this.last.sy;
        if ((this.start.sx || this.start.sy) && (sx || sy)) {
            return Math.hypot(sx - this.start.sx, sy - this.start.sy);
        }
        const cx = (e?.clientX || e?.clientY) ? e.clientX : this.last.cx;
        const cy = (e?.clientX || e?.clientY) ? e.clientY : this.last.cy;
        if ((this.start.cx || this.start.cy) && (cx || cy)) {
            return Math.hypot(cx - this.start.cx, cy - this.start.cy);
        }
        return 0;
    }

    dragenter(e) {
        if (!this.drag || this.cancelled) return;
        if (!isEditableEvent(e)) e.preventDefault();
    }

    dragover(e) {
        if (!this.drag || this.cancelled) return;
        if (e.screenX || e.screenY) { this.last.sx = e.screenX; this.last.sy = e.screenY; }
        if (e.clientX || e.clientY) { this.last.cx = e.clientX; this.last.cy = e.clientY; }
        if (!isEditableEvent(e)) e.preventDefault();
    }

    drop(e) {
        if (!this.drag || this.cancelled) return;

        // 投放到输入框/富文本编辑区：放行原生行为并取消本次打开
        if (isEditableEvent(e)) {
            this.disarmPseudoLink();
            this.cancelled = true;
            this.drag = null;
            return;
        }

        e.preventDefault();
        e.stopImmediatePropagation();
        this.disarmPseudoLink();

        const d = this.drag;
        this.drag = null;
        if (this.dragDistance(e) < CFG.minPx) {
            this.cancelled = true;
            return;
        }
        if (d.kind === 'link' && !d.payload) d.payload = urlFromTransfer(e.dataTransfer);
        this.finishDrag(d);
    }

    dragend(e) {
        if (this.activeSeq !== this.seq || (this.dragOrigin && e.target !== this.dragOrigin)) return;
        if (!this.opened && !this.cancelled && this.drag) {
            const effect = e.dataTransfer?.dropEffect || 'none';
            if (effect !== 'none' && this.dragDistance(e) >= CFG.minPx) {
                this.finishDrag(this.drag);
            }
        }
        this.reset();
    }

    finishDrag(d) {
        if (!d) return;
        if (d.kind === 'link') {
            this.openTab(d.payload);
        } else if (d.kind === 'pseudo-link') {
            const url = d.payload || captureOpenUrl(d.handler, d.el);
            if (url) this.openTab(url);
            else if (d.fallbackImg) this.finishDrag({ kind: 'image', payload: d.fallbackImg });
        } else if (d.kind === 'image') {
            const url = /^data:image\//i.test(d.payload) ? dataUrlToBlobUrl(d.payload) : d.payload;
            if (/^(?:https?:\/\/|blob:)/i.test(url)) this.openTab(url);
        } else if (d.kind === 'search') {
            const text = String(d.payload || '').trim();
            if (text) this.openTab(buildSearchUrl(text));
        }
    }

    openTab(url) {
        if (!url) return;
        this.opened = true;
        GM_openInTab(url, { active: false, insert: true });
    }

    blur() {
        this.reset();
    }
}

if (claimOwner()) {
    refreshMenu();
    new SuperDrag().bindEvent();
}
})();
