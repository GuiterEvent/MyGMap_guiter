#!/usr/bin/env node
/**
 * ============================================================================
 * MyGMap inject_script.js 真實執行 DOM 行為回歸測試套件 (scripts/test_inject_dom.mjs)
 *
 * 純開源 Node.js 實作（零外部商業/第三方相依），真實載入並執行
 * app/src/main/assets/inject_script.js，驗證 Google 我的地圖 DOM 行為：
 *   1. 巢狀 Wrapper 儲存按鈕測試（核心回歸測試）
 *   2. 儲存失敗不假報成功測試
 *   3. 無 type="text" <input> 標題自動帶入與空說明欄寫入測試
 *   4. 禁止無 preventScroll 聚焦與地圖捲動歸零測試
 *   5. 點選 POI 零閃跳狀態測試 (mygmap-addtomap-visible)
 *   6. 圖層抽屜與地圖保護回歸測試 (360px 窄螢幕 + backdrop left)
 *   7. !3d!4d 高精準座標優先序回歸測試
 * ============================================================================
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const INJECT_SCRIPT_PATH = path.join(PROJECT_ROOT, 'app', 'src', 'main', 'assets', 'inject_script.js');
const INJECT_SCRIPT_SOURCE = fs.readFileSync(INJECT_SCRIPT_PATH, 'utf8');

// ============================================================================
// 輕量級標準 DOM / Event / Selector 模擬環境（真實支援事件冒泡 child -> parent）
// ============================================================================
function splitTopLevel(str, delimiter) {
    const parts = [];
    let current = '';
    let bracketDepth = 0;
    let parenDepth = 0;
    let inQuote = null;
    for (let i = 0; i < str.length; i++) {
        const ch = str[i];
        if (inQuote) {
            current += ch;
            if (ch === inQuote && str[i - 1] !== '\\') inQuote = null;
            continue;
        }
        if (ch === '"' || ch === "'") {
            inQuote = ch;
            current += ch;
            continue;
        }
        if (ch === '[') bracketDepth++;
        else if (ch === ']') bracketDepth--;
        else if (ch === '(') parenDepth++;
        else if (ch === ')') parenDepth--;

        if (ch === delimiter && bracketDepth === 0 && parenDepth === 0) {
            parts.push(current);
            current = '';
        } else {
            current += ch;
        }
    }
    if (current.length > 0) parts.push(current);
    return parts;
}

function splitWhitespaceTopLevel(str) {
    const tokens = [];
    let current = '';
    let bracketDepth = 0;
    let parenDepth = 0;
    let inQuote = null;
    for (let i = 0; i < str.length; i++) {
        const ch = str[i];
        if (inQuote) {
            current += ch;
            if (ch === inQuote && str[i - 1] !== '\\') inQuote = null;
            continue;
        }
        if (ch === '"' || ch === "'") {
            inQuote = ch;
            current += ch;
            continue;
        }
        if (ch === '[') bracketDepth++;
        else if (ch === ']') bracketDepth--;
        else if (ch === '(') parenDepth++;
        else if (ch === ')') parenDepth--;

        if (/\s/.test(ch) && bracketDepth === 0 && parenDepth === 0) {
            if (current) {
                tokens.push(current);
                current = '';
            }
        } else {
            current += ch;
        }
    }
    if (current) tokens.push(current);
    return tokens;
}

function matchesSimpleSelector(el, selector) {
    if (!el || el.nodeType !== 1) return false;
    let s = selector.trim();
    if (!s || s === '*') return true;

    // Extract :not(...) groups first
    const notGroups = [];
    let stripped = '';
    for (let i = 0; i < s.length; i++) {
        if (s.slice(i, i + 5) === ':not(') {
            let depth = 1;
            let j = i + 5;
            let inner = '';
            let inQ = null;
            while (j < s.length && depth > 0) {
                const c = s[j];
                if (inQ) {
                    if (c === inQ && s[j - 1] !== '\\') inQ = null;
                    inner += c;
                } else {
                    if (c === '"' || c === "'") inQ = c;
                    else if (c === '(') depth++;
                    else if (c === ')') {
                        depth--;
                        if (depth === 0) break;
                    }
                    inner += c;
                }
                j++;
            }
            notGroups.push(inner.trim());
            i = j;
        } else {
            stripped += s[i];
        }
    }

    for (const ng of notGroups) {
        if (matchesSimpleSelector(el, ng)) return false;
    }

    // Parse attribute selectors [...]
    const attrRegex = /\[([^\]=*^$]+)(?:([*^$]?=)(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/g;
    let match;
    while ((match = attrRegex.exec(stripped)) !== null) {
        const attrName = match[1].trim();
        const op = match[2];
        const expected = match[3] ?? match[4] ?? match[5] ?? '';
        const hasAttr = el.hasAttribute(attrName);
        if (!op) {
            if (!hasAttr) return false;
        } else {
            if (!hasAttr) return false;
            const actual = String(el.getAttribute(attrName) ?? '');
            if (op === '=' && actual !== expected) return false;
            if (op === '*=' && !actual.includes(expected)) return false;
            if (op === '^=' && !actual.startsWith(expected)) return false;
            if (op === '$=' && !actual.endsWith(expected)) return false;
        }
    }

    const base = stripped.replace(attrRegex, '').trim();
    if (!base) return true;

    // Tag, #id, .class parts
    const tagMatch = base.match(/^([a-zA-Z0-9_-]+)/);
    if (tagMatch) {
        if (el.tagName.toUpperCase() !== tagMatch[1].toUpperCase()) return false;
    }

    const idMatches = base.matchAll(/#([a-zA-Z0-9_\u4e00-\u9fff-]+)/g);
    for (const im of idMatches) {
        if (el.id !== im[1]) return false;
    }

    const clsMatches = base.matchAll(/\.([a-zA-Z0-9_-]+)/g);
    for (const cm of clsMatches) {
        if (!el.classList.contains(cm[1])) return false;
    }

    return true;
}

function matchesSelector(el, selectorList) {
    if (!el || el.nodeType !== 1 || !selectorList) return false;
    const groups = splitTopLevel(selectorList, ',');
    for (const rawGroup of groups) {
        const group = rawGroup.trim();
        if (!group) continue;
        const parts = splitWhitespaceTopLevel(group);
        if (parts.length === 0) continue;
        if (!matchesSimpleSelector(el, parts[parts.length - 1])) continue;

        let ok = true;
        let curr = el.parentElement;
        for (let idx = parts.length - 2; idx >= 0; idx--) {
            let found = false;
            while (curr) {
                if (matchesSimpleSelector(curr, parts[idx])) {
                    found = true;
                    curr = curr.parentElement;
                    break;
                }
                curr = curr.parentElement;
            }
            if (!found) {
                ok = false;
                break;
            }
        }
        if (ok) return true;
    }
    return false;
}

function createMockEnvironment(options = {}) {
    const viewportWidth = options.viewportWidth ?? 360;
    const viewportHeight = options.viewportHeight ?? 740;
    const initialHref = options.href ?? 'https://www.google.com/maps/d/edit?mid=test-map-id-123';
    const focusCalls = [];
    const scrollToCalls = [];
    const bridgeCalls = {
        onPageModeChanged: [],
        onDrawerStateChanged: [],
        onMobileModeChanged: [],
        onSelectedPinStateChanged: [],
        onPinEditFormReady: [],
        onPinEditResult: [],
        onGpsPinStatus: [],
        onAccidentalEditDetected: []
    };

    class MockEvent {
        constructor(type, init = {}) {
            this.type = type;
            this.bubbles = Boolean(init.bubbles);
            this.cancelable = Boolean(init.cancelable);
            this.defaultPrevented = false;
            this.target = null;
            this.currentTarget = null;
            this._stopped = false;
            this._immediateStopped = false;
            Object.assign(this, init);
        }
        preventDefault() {
            if (this.cancelable) this.defaultPrevented = true;
        }
        stopPropagation() {
            this._stopped = true;
        }
        stopImmediatePropagation() {
            this._stopped = true;
            this._immediateStopped = true;
        }
    }

    class MockStyle {
        constructor() {
            this._map = new Map();
            return new Proxy(this, {
                get(target, prop) {
                    if (prop in target) return target[prop];
                    if (typeof prop === 'string') return target._map.get(prop) ?? '';
                    return undefined;
                },
                set(target, prop, value) {
                    if (prop in target) {
                        target[prop] = value;
                        return true;
                    }
                    target._map.set(String(prop), String(value));
                    return true;
                }
            });
        }
        setProperty(name, value) {
            this._map.set(String(name), String(value));
        }
        removeProperty(name) {
            this._map.delete(String(name));
        }
        getPropertyValue(name) {
            return this._map.get(String(name)) ?? '';
        }
    }

    class MockClassList {
        constructor(el) {
            this._el = el;
            this._set = new Set();
        }
        add(...names) {
            for (const n of names) if (n) this._set.add(n);
            this._sync();
        }
        remove(...names) {
            for (const n of names) this._set.delete(n);
            this._sync();
        }
        contains(name) {
            return this._set.has(name);
        }
        _setFromString(str) {
            this._set = new Set(String(str || '').trim().split(/\s+/).filter(Boolean));
        }
        _sync() {
            this._el._attrs.set('class', Array.from(this._set).join(' '));
        }
        toString() {
            return Array.from(this._set).join(' ');
        }
    }

    class MockElement {
        constructor(tagName, ownerDoc) {
            this.nodeType = 1;
            this.tagName = String(tagName || 'DIV').toUpperCase();
            this.ownerDocument = ownerDoc;
            this.parentElement = null;
            this.children = [];
            this._attrs = new Map();
            this.classList = new MockClassList(this);
            this.style = new MockStyle();
            this._listeners = new Map();
            this._textContent = '';
            this._rect = { left: 0, top: 0, width: 120, height: 40, right: 120, bottom: 40 };
            this._computed = { display: 'block', visibility: 'visible', position: 'static' };
            this.scrollLeft = 0;
            this.scrollTop = 0;
            this.disabled = false;
            this.readOnly = false;
        }

        get id() {
            return this._attrs.get('id') || '';
        }
        set id(v) {
            this.setAttribute('id', v);
        }

        get className() {
            return this.classList.toString();
        }
        set className(v) {
            this.setAttribute('class', v);
        }

        get isContentEditable() {
            if (!this.hasAttribute('contenteditable')) return false;
            return String(this.getAttribute('contenteditable') || '').toLowerCase() !== 'false';
        }

        get textContent() {
            if (this.children.length === 0) return this._textContent;
            const childTexts = this.children.map((c) => c.textContent).filter(Boolean);
            return [this._textContent, ...childTexts].filter(Boolean).join('\n');
        }
        set textContent(val) {
            this._textContent = String(val ?? '');
            this.children = [];
        }

        get innerText() {
            return this.textContent;
        }
        set innerText(val) {
            this.textContent = val;
        }

        setAttribute(name, value) {
            const key = String(name);
            const val = String(value);
            this._attrs.set(key, val);
            if (key === 'class') {
                this.classList._setFromString(val);
            }
        }
        getAttribute(name) {
            const key = String(name);
            return this._attrs.has(key) ? this._attrs.get(key) : null;
        }
        hasAttribute(name) {
            return this._attrs.has(String(name));
        }
        removeAttribute(name) {
            const key = String(name);
            this._attrs.delete(key);
            if (key === 'class') this.classList._setFromString('');
        }

        appendChild(child) {
            if (child.parentElement) child.parentElement.removeChild(child);
            child.parentElement = this;
            this.children.push(child);
            return child;
        }
        removeChild(child) {
            const idx = this.children.indexOf(child);
            if (idx !== -1) {
                this.children.splice(idx, 1);
                child.parentElement = null;
            }
            return child;
        }
        contains(other) {
            let cur = other;
            while (cur) {
                if (cur === this) return true;
                cur = cur.parentElement;
            }
            return false;
        }

        matches(selector) {
            return matchesSelector(this, selector);
        }
        closest(selector) {
            let cur = this;
            while (cur) {
                if (matchesSelector(cur, selector)) return cur;
                cur = cur.parentElement;
            }
            return null;
        }
        querySelectorAll(selector) {
            const results = [];
            const walk = (node) => {
                for (const child of node.children) {
                    if (matchesSelector(child, selector)) results.push(child);
                    walk(child);
                }
            };
            walk(this);
            return results;
        }
        querySelector(selector) {
            const all = this.querySelectorAll(selector);
            return all.length > 0 ? all[0] : null;
        }

        setRect(rect) {
            const left = rect.left ?? 0;
            const top = rect.top ?? 0;
            const width = rect.width ?? 120;
            const height = rect.height ?? 40;
            this._rect = { left, top, width, height, right: left + width, bottom: top + height };
        }
        getBoundingClientRect() {
            return { ...this._rect };
        }
        getClientRects() {
            let cur = this;
            while (cur) {
                if (cur.style.display === 'none' || cur._computed.display === 'none') return [];
                cur = cur.parentElement;
            }
            return [this.getBoundingClientRect()];
        }

        addEventListener(type, fn, opts) {
            const capture = typeof opts === 'boolean' ? opts : Boolean(opts && opts.capture);
            if (!this._listeners.has(type)) this._listeners.set(type, []);
            this._listeners.get(type).push({ fn, capture });
        }

        /**
         * 真實 DOM 事件傳遞：Capture (root -> target) + Target + Bubble (target -> root)
         * 嚴格遵守「絕不向下傳遞給子節點」規則！
         */
        dispatchEvent(evt) {
            evt.target = this;
            const chain = [];
            let cur = this;
            while (cur) {
                chain.push(cur);
                cur = cur.parentElement;
            }
            if (this.ownerDocument) chain.push(this.ownerDocument);

            // Capture phase (excluding target)
            for (let i = chain.length - 1; i >= 1; i--) {
                const node = chain[i];
                const list = node._listeners ? (node._listeners.get(evt.type) || []) : [];
                for (const entry of list) {
                    if (!entry.capture) continue;
                    evt.currentTarget = node;
                    entry.fn.call(node, evt);
                    if (evt._immediateStopped) return !evt.defaultPrevented;
                }
                if (evt._stopped) return !evt.defaultPrevented;
            }

            // Target phase
            const targetList = this._listeners.get(evt.type) || [];
            for (const entry of targetList) {
                evt.currentTarget = this;
                entry.fn.call(this, evt);
                if (evt._immediateStopped) return !evt.defaultPrevented;
            }
            if (evt._stopped || !evt.bubbles) return !evt.defaultPrevented;

            // Bubble phase (parent -> root; NEVER downwards to children!)
            for (let i = 1; i < chain.length; i++) {
                const node = chain[i];
                const list = node._listeners ? (node._listeners.get(evt.type) || []) : [];
                for (const entry of list) {
                    if (entry.capture) continue;
                    evt.currentTarget = node;
                    entry.fn.call(node, evt);
                    if (evt._immediateStopped) return !evt.defaultPrevented;
                }
                if (evt._stopped) return !evt.defaultPrevented;
            }
            return !evt.defaultPrevented;
        }

        click() {
            this.dispatchEvent(new MockEvent('click', { bubbles: true, cancelable: true }));
        }
        focus(opts) {
            focusCalls.push({ element: this, id: this.id, tagName: this.tagName, options: opts });
            this.ownerDocument.activeElement = this;
        }
        blur() {
            if (this.ownerDocument.activeElement === this) {
                this.ownerDocument.activeElement = this.ownerDocument.body;
            }
        }
        scrollIntoView() {}
    }

    class MockInputElement extends MockElement {
        constructor(ownerDoc) {
            super('INPUT', ownerDoc);
            this._value = '';
        }
        get value() {
            return this._value;
        }
        set value(v) {
            this._value = String(v ?? '');
        }
        get type() {
            return this.getAttribute('type') || 'text';
        }
    }

    class MockTextAreaElement extends MockElement {
        constructor(ownerDoc) {
            super('TEXTAREA', ownerDoc);
            this._value = '';
        }
        get value() {
            return this._value;
        }
        set value(v) {
            this._value = String(v ?? '');
        }
    }

    const docListeners = new Map();
    const document = {
        nodeType: 9,
        _listeners: docListeners,
        activeElement: null,
        createElement(tag) {
            const upper = String(tag).toUpperCase();
            if (upper === 'INPUT') return new MockInputElement(document);
            if (upper === 'TEXTAREA') return new MockTextAreaElement(document);
            return new MockElement(upper, document);
        },
        getElementById(id) {
            const walk = (node) => {
                if (node.id === id) return node;
                for (const c of node.children) {
                    const hit = walk(c);
                    if (hit) return hit;
                }
                return null;
            };
            return walk(document.documentElement);
        },
        getElementsByTagName(tag) {
            return document.documentElement.querySelectorAll(tag);
        },
        querySelectorAll(selector) {
            return document.documentElement.querySelectorAll(selector);
        },
        querySelector(selector) {
            return document.documentElement.querySelector(selector);
        },
        addEventListener(type, fn, opts) {
            const capture = typeof opts === 'boolean' ? opts : Boolean(opts && opts.capture);
            if (!docListeners.has(type)) docListeners.set(type, []);
            docListeners.get(type).push({ fn, capture });
        },
        dispatchEvent(evt) {
            const list = docListeners.get(evt.type) || [];
            for (const entry of list) {
                entry.fn.call(document, evt);
            }
            return true;
        }
    };

    document.documentElement = new MockElement('HTML', document);
    document.head = new MockElement('HEAD', document);
    document.body = new MockElement('BODY', document);
    document.documentElement.appendChild(document.head);
    document.documentElement.appendChild(document.body);
    document.activeElement = document.body;

    const winListeners = new Map();
    const urlObj = new URL(initialHref);
    const activeTimers = new Set();

    const wrappedSetTimeout = (fn, ms, ...args) => {
        const handle = setTimeout(() => {
            activeTimers.delete(handle);
            fn(...args);
        }, ms);
        activeTimers.add(handle);
        return handle;
    };
    const wrappedClearTimeout = (handle) => {
        activeTimers.delete(handle);
        clearTimeout(handle);
    };
    const wrappedSetInterval = (fn, ms, ...args) => {
        const handle = setInterval(fn, ms, ...args);
        activeTimers.add(handle);
        return handle;
    };
    const wrappedClearInterval = (handle) => {
        activeTimers.delete(handle);
        clearInterval(handle);
    };

    const windowObj = {
        innerWidth: viewportWidth,
        innerHeight: viewportHeight,
        location: {
            href: urlObj.href,
            pathname: urlObj.pathname,
            search: urlObj.search
        },
        document,
        HTMLElement: MockElement,
        Element: MockElement,
        HTMLInputElement: MockInputElement,
        HTMLTextAreaElement: MockTextAreaElement,
        Event: MockEvent,
        MouseEvent: MockEvent,
        PointerEvent: MockEvent,
        KeyboardEvent: MockEvent,
        InputEvent: MockEvent,
        FocusEvent: MockEvent,
        MutationObserver: class {
            observe() {}
            disconnect() {}
        },
        requestAnimationFrame(cb) {
            return wrappedSetTimeout(cb, 0);
        },
        setTimeout: wrappedSetTimeout,
        clearTimeout: wrappedClearTimeout,
        setInterval: wrappedSetInterval,
        clearInterval: wrappedClearInterval,
        scrollTo(x, y) {
            scrollToCalls.push({ x, y });
        },
        getComputedStyle(el) {
            return {
                display: el.style.display || el._computed.display || 'block',
                visibility: el.style.visibility || el._computed.visibility || 'visible',
                position: el.style.position || el._computed.position || 'static',
                backgroundImage: el.style.backgroundImage || 'none',
                backgroundColor: el.style.backgroundColor || el._computed.backgroundColor || 'rgba(0, 0, 0, 0)',
                borderColor: el.style.borderColor || el._computed.borderColor || '',
                color: el.style.color || el._computed.color || ''
            };
        },
        addEventListener(type, fn) {
            if (!winListeners.has(type)) winListeners.set(type, []);
            winListeners.get(type).push(fn);
        },
        dispatchEvent(evt) {
            const list = winListeners.get(evt.type) || [];
            for (const fn of list) fn.call(windowObj, evt);
            return true;
        },
        AndroidBridge: {
            onPageModeChanged(v) { bridgeCalls.onPageModeChanged.push(v); },
            onDrawerStateChanged(v) { bridgeCalls.onDrawerStateChanged.push(v); },
            onMobileModeChanged(v) { bridgeCalls.onMobileModeChanged.push(v); },
            onSelectedPinStateChanged(json) { bridgeCalls.onSelectedPinStateChanged.push(JSON.parse(json)); },
            onPinEditFormReady(json) { bridgeCalls.onPinEditFormReady.push(JSON.parse(json)); },
            onPinEditResult(json) { bridgeCalls.onPinEditResult.push(JSON.parse(json)); },
            onGpsPinStatus(json) { bridgeCalls.onGpsPinStatus.push(JSON.parse(json)); },
            onAccidentalEditDetected(reason) { bridgeCalls.onAccidentalEditDetected.push(String(reason || '')); }
        },
        console: {
            info() {},
            log() {},
            warn() {},
            error() {}
        }
    };
    windowObj.window = windowObj;
    windowObj.self = windowObj;

    function loadScript() {
        const ctx = vm.createContext(windowObj);
        vm.runInContext(INJECT_SCRIPT_SOURCE, ctx, { filename: 'inject_script.js' });
        return windowObj.MyGMapHelper;
    }

    function cleanup() {
        for (const h of activeTimers) {
            clearTimeout(h);
            clearInterval(h);
        }
        activeTimers.clear();
    }

    return {
        window: windowObj,
        document,
        focusCalls,
        scrollToCalls,
        bridgeCalls,
        loadScript,
        cleanup
    };
}

function waitFor(predicate, timeoutMs = 4000, intervalMs = 20) {
    return new Promise((resolve, reject) => {
        const start = Date.now();
        const check = () => {
            if (predicate()) return resolve();
            if (Date.now() - start >= timeoutMs) {
                return reject(new Error(`waitFor timed out after ${timeoutMs}ms`));
            }
            setTimeout(check, intervalMs);
        };
        check();
    });
}

// ============================================================================
// 7 組真實行為回歸測試
// ============================================================================
const tests = [];
function registerTest(name, fn) {
    tests.push({ name, fn });
}

// ----------------------------------------------------------------------------
// 測試 1：巢狀 Wrapper 儲存按鈕測試（Phase 17 核心回歸測試！）
// ----------------------------------------------------------------------------
registerTest('1. 巢狀 Wrapper 儲存按鈕：穿透點擊內層 [role="button"] 寫入標題與說明並退出編輯模式', async () => {
    const env = createMockEnvironment();
    try {
        const { document, bridgeCalls } = env;
        const mapCanvas = document.createElement('div');
        mapCanvas.id = 'map-canvas';
        mapCanvas.setRect({ left: 0, top: 0, width: 360, height: 740 });
        document.body.appendChild(mapCanvas);

        const iw = document.createElement('div');
        iw.id = 'map-infowindow-container';
        iw.setRect({ left: 20, top: 40, width: 280, height: 220 });
        document.body.appendChild(iw);

        let savedTitle = '原始標題';
        let savedDesc = '';
        let innerSaveClicks = 0;

        function renderViewMode() {
            iw.children = [];
            const titleDiv = document.createElement('div');
            titleDiv.id = 'map-infowindow-attr-名稱-value';
            titleDiv.textContent = savedTitle;
            iw.appendChild(titleDiv);

            const descDiv = document.createElement('div');
            descDiv.id = 'map-infowindow-attr-說明-value';
            descDiv.textContent = savedDesc;
            iw.appendChild(descDiv);

            const editWrapper = document.createElement('div');
            editWrapper.id = 'map-infowindow-edit-button';
            const editInner = document.createElement('div');
            editInner.setAttribute('role', 'button');
            editInner.className = 'jfk-button';
            editInner.textContent = '編輯';
            editInner.addEventListener('click', () => {
                renderEditMode();
            });
            editWrapper.appendChild(editInner);
            iw.appendChild(editWrapper);
        }

        function renderEditMode() {
            iw.children = [];
            const titleInput = document.createElement('input');
            titleInput.id = 'map-infowindow-attr-名稱-value';
            titleInput.value = savedTitle;
            iw.appendChild(titleInput);

            const descTextarea = document.createElement('textarea');
            descTextarea.id = 'map-infowindow-attr-說明-value';
            descTextarea.value = savedDesc;
            iw.appendChild(descTextarea);

            // 模擬真實 Google 我的地圖結構：外層 Wrapper <div> 無事件，只有內層 [role="button"] 綁定儲存監聽器
            const saveWrapper = document.createElement('div');
            saveWrapper.id = 'map-infowindow-done-editing-button';
            const innerSaveBtn = document.createElement('div');
            innerSaveBtn.setAttribute('role', 'button');
            innerSaveBtn.className = 'jfk-button';
            innerSaveBtn.textContent = '儲存';
            innerSaveBtn.addEventListener('click', () => {
                innerSaveClicks++;
                savedTitle = titleInput.value;
                savedDesc = descTextarea.value;
                renderViewMode();
            });
            saveWrapper.appendChild(innerSaveBtn);
            iw.appendChild(saveWrapper);
        }

        renderViewMode();
        const helper = env.loadScript();

        helper.openNativePinEdit();
        assert.equal(bridgeCalls.onPinEditFormReady.length, 1);
        assert.equal(bridgeCalls.onPinEditFormReady[0].ok, true);
        assert.equal(bridgeCalls.onPinEditFormReady[0].title, '原始標題');

        helper.saveNativePinEdit(JSON.stringify({
            title: '北角觀景台',
            description: '夕陽與海景絕佳，車停入口免費停車場',
            extraFields: []
        }));

        await waitFor(() => bridgeCalls.onPinEditResult.length > 0, 2500);

        const res = bridgeCalls.onPinEditResult[0];
        assert.equal(res.ok, true, '內層儲存按鈕被正確觸發後必須回報 ok: true');
        assert.equal(res.action, 'save');
        assert.ok(innerSaveClicks >= 1, '必須實際觸發內層 [role="button"] 的 click 監聽器');
        assert.equal(savedTitle, '北角觀景台', '標題必須確實寫入 Google 狀態');
        assert.equal(savedDesc, '夕陽與海景絕佳，車停入口免費停車場', '說明必須確實寫入 Google 狀態');
        assert.equal(helper._state.nativePinEditing, false, '儲存後必須解除 nativePinEditing');
        assert.equal(document.body.classList.contains('mygmap-native-pin-editing'), false, '儲存後必須清除 mygmap-native-pin-editing');
        assert.equal(document.body.classList.contains('mygmap-pin-editing'), false, '儲存後必須清除 mygmap-pin-editing');
        assert.equal(document.getElementById('map-infowindow-done-editing-button'), null, '背景氣泡窗必須已退出編輯模式回到檢視模式');
    } finally {
        env.cleanup();
    }
});

// ----------------------------------------------------------------------------
// 測試 2：儲存失敗不假報成功測試
// ----------------------------------------------------------------------------
registerTest('2. 儲存失敗不假報成功：按鈕無反應時嚴格回報 ok: false 且不鎖死 nativePinEditing', async () => {
    const env = createMockEnvironment();
    try {
        const { document, bridgeCalls } = env;
        const iw = document.createElement('div');
        iw.id = 'map-infowindow-container';
        iw.setRect({ left: 20, top: 40, width: 280, height: 220 });
        document.body.appendChild(iw);

        const titleInput = document.createElement('input');
        titleInput.id = 'map-infowindow-attr-名稱-value';
        titleInput.value = '卡住的地點';
        iw.appendChild(titleInput);

        const descTextarea = document.createElement('textarea');
        descTextarea.id = 'map-infowindow-attr-說明-value';
        descTextarea.value = '';
        iw.appendChild(descTextarea);

        // 刻意不綁定任何退出編輯模式的事件監聽器，模擬儲存按鈕完全失效
        const brokenSaveWrapper = document.createElement('div');
        brokenSaveWrapper.id = 'map-infowindow-done-editing-button';
        const brokenInner = document.createElement('div');
        brokenInner.setAttribute('role', 'button');
        brokenInner.className = 'jfk-button';
        brokenInner.textContent = '儲存';
        brokenSaveWrapper.appendChild(brokenInner);
        iw.appendChild(brokenSaveWrapper);

        // 取消按鈕可正常退出編輯模式（驗證逾時會安全還原）
        let cancelTriggered = false;
        const cancelWrapper = document.createElement('div');
        cancelWrapper.id = 'map-infowindow-cancel-editing-button';
        const cancelInner = document.createElement('div');
        cancelInner.setAttribute('role', 'button');
        cancelInner.textContent = '取消';
        cancelInner.addEventListener('click', () => {
            cancelTriggered = true;
            iw.children = [];
            const titleView = document.createElement('div');
            titleView.id = 'map-infowindow-attr-名稱-value';
            titleView.textContent = '卡住的地點';
            iw.appendChild(titleView);
        });
        cancelWrapper.appendChild(cancelInner);
        iw.appendChild(cancelWrapper);

        const helper = env.loadScript();
        helper.saveNativePinEdit(JSON.stringify({
            title: '新標題',
            description: '新說明',
            extraFields: []
        }));

        await waitFor(() => bridgeCalls.onPinEditResult.length > 0, 3500);

        const res = bridgeCalls.onPinEditResult[0];
        assert.equal(res.ok, false, '逾時仍停在編輯模式時絕不可假報 ok: true');
        assert.equal(res.action, 'save');
        assert.equal(cancelTriggered, true, '儲存逾時時應自動嘗試取消退出編輯模式，避免地圖鎖死回彈');
        assert.equal(helper._state.nativePinEditing, false, '儲存失敗後不可讓 nativePinEditing 永遠鎖死');
        assert.equal(document.body.classList.contains('mygmap-native-pin-editing'), false);
    } finally {
        env.cleanup();
    }
});

// ----------------------------------------------------------------------------
// 測試 3：無 type="text" <input> 標題自動帶入與空說明欄寫入測試
// ----------------------------------------------------------------------------
registerTest('3. 無 type="text" <input> 標題自動帶入與空說明欄 <textarea> 寫入及事件派發', async () => {
    const env = createMockEnvironment();
    try {
        const { document, bridgeCalls } = env;
        const iw = document.createElement('div');
        iw.id = 'map-infowindow-container';
        iw.setRect({ left: 16, top: 40, width: 280, height: 200 });
        document.body.appendChild(iw);

        // 無顯式 type="text" 屬性之 <input>
        const titleInput = document.createElement('input');
        titleInput.id = 'map-infowindow-attr-名稱-value';
        titleInput.value = '九份老街觀海平台';
        iw.appendChild(titleInput);

        // 帶 Closure label-input-label class 的空 <textarea>
        const descTextarea = document.createElement('textarea');
        descTextarea.id = 'map-infowindow-attr-說明-value';
        descTextarea.className = 'label-input-label';
        descTextarea.value = '';
        const descEvents = [];
        descTextarea.addEventListener('focus', () => descEvents.push('focus'));
        descTextarea.addEventListener('input', () => descEvents.push('input'));
        descTextarea.addEventListener('change', () => descEvents.push('change'));
        descTextarea.addEventListener('keyup', () => descEvents.push('keyup'));
        descTextarea.addEventListener('blur', () => descEvents.push('blur'));
        iw.appendChild(descTextarea);

        const saveBtn = document.createElement('div');
        saveBtn.id = 'map-infowindow-done-editing-button';
        const innerSave = document.createElement('button');
        innerSave.textContent = '儲存';
        let capturedDescOnSave = '';
        innerSave.addEventListener('click', () => {
            capturedDescOnSave = descTextarea.value;
            iw.children = [];
            const viewTitle = document.createElement('div');
            viewTitle.id = 'map-infowindow-attr-名稱-value';
            viewTitle.textContent = titleInput.value;
            iw.appendChild(viewTitle);
        });
        saveBtn.appendChild(innerSave);
        iw.appendChild(saveBtn);

        const helper = env.loadScript();
        helper.openNativePinEdit();

        assert.equal(bridgeCalls.onPinEditFormReady.length, 1);
        assert.equal(bridgeCalls.onPinEditFormReady[0].ok, true);
        assert.equal(bridgeCalls.onPinEditFormReady[0].title, '九份老街觀海平台', '無 type="text" 的 <input> 標題必須自動帶入');

        helper.saveNativePinEdit(JSON.stringify({
            title: '九份老街觀海平台',
            description: '傍晚點燈很美，建議搭公車上山',
            extraFields: []
        }));

        await waitFor(() => bridgeCalls.onPinEditResult.length > 0, 2500);

        assert.equal(bridgeCalls.onPinEditResult[0].ok, true);
        assert.equal(capturedDescOnSave, '傍晚點燈很美，建議搭公車上山');
        assert.equal(descTextarea.classList.contains('label-input-label'), false, '應清除 Closure label-input-label');
        assert.ok(descEvents.includes('input'), '寫入說明欄時必須派發 input 事件');
        assert.ok(descEvents.includes('change'), '寫入說明欄時必須派發 change 事件');
        assert.ok(descEvents.includes('focus'), '寫入說明欄前必須派發 focus 事件');
    } finally {
        env.cleanup();
    }
});

// ----------------------------------------------------------------------------
// 測試 4：禁止無 preventScroll 聚焦與地圖捲動歸零測試
// ----------------------------------------------------------------------------
registerTest('4. 禁止無 preventScroll 聚焦與 resetMapViewportScrollLock 地圖祖先捲動歸零', async () => {
    const env = createMockEnvironment();
    try {
        const { document, focusCalls, scrollToCalls } = env;

        const rootShell = document.createElement('div');
        rootShell.id = 'map-root-shell';
        rootShell.scrollLeft = 185;
        rootShell.scrollTop = 92;

        const mapCanvas = document.createElement('div');
        mapCanvas.id = 'map-canvas';
        mapCanvas.scrollLeft = 64;
        mapCanvas.scrollTop = 48;
        rootShell.appendChild(mapCanvas);
        document.body.appendChild(rootShell);

        document.documentElement.scrollLeft = 30;
        document.documentElement.scrollTop = 20;
        document.body.scrollLeft = 15;
        document.body.scrollTop = 10;

        const iw = document.createElement('div');
        iw.id = 'map-infowindow-container';
        iw.setRect({ left: 10, top: 20, width: 240, height: 180 });
        const titleInput = document.createElement('input');
        titleInput.id = 'map-infowindow-attr-名稱-value';
        titleInput.value = '測試地點';
        const saveWrapper = document.createElement('div');
        saveWrapper.id = 'map-infowindow-done-editing-button';
        const saveInner = document.createElement('div');
        saveInner.setAttribute('role', 'button');
        saveInner.textContent = '儲存';
        saveInner.addEventListener('click', () => {
            iw.children = [];
            const vt = document.createElement('div');
            vt.id = 'map-infowindow-attr-名稱-value';
            vt.textContent = titleInput.value;
            iw.appendChild(vt);
        });
        saveWrapper.appendChild(saveInner);
        iw.appendChild(titleInput);
        iw.appendChild(saveWrapper);
        document.body.appendChild(iw);

        const helper = env.loadScript();
        focusCalls.length = 0;

        helper.saveNativePinEdit(JSON.stringify({
            title: '測試地點更新',
            description: '',
            extraFields: []
        }));

        await waitFor(() => env.bridgeCalls.onPinEditResult.length > 0, 2500);

        assert.ok(focusCalls.length > 0, '應有執行到聚焦呼叫');
        for (const call of focusCalls) {
            assert.equal(
                Boolean(call.options && call.options.preventScroll === true),
                true,
                `所有 focus() 必須帶入 { preventScroll: true }，實際呼叫於 ${call.tagName}#${call.id}: ${JSON.stringify(call.options)}`
            );
        }

        // 再次人為偏移捲動，驗證 resetMapViewportScrollLock() 強制歸零
        rootShell.scrollLeft = 210;
        rootShell.scrollTop = 115;
        mapCanvas.scrollLeft = 77;
        mapCanvas.scrollTop = 33;
        scrollToCalls.length = 0;

        helper.resetMapViewportScrollLock(true);

        assert.equal(rootShell.scrollLeft, 0);
        assert.equal(rootShell.scrollTop, 0);
        assert.equal(mapCanvas.scrollLeft, 0);
        assert.equal(mapCanvas.scrollTop, 0);
        assert.equal(document.documentElement.scrollLeft, 0);
        assert.equal(document.documentElement.scrollTop, 0);
        assert.equal(document.body.scrollLeft, 0);
        assert.equal(document.body.scrollTop, 0);
        assert.ok(scrollToCalls.some((c) => c.x === 0 && c.y === 0), '必須呼叫 window.scrollTo(0, 0)');
    } finally {
        env.cleanup();
    }
});

// ----------------------------------------------------------------------------
// 測試 5：點選 POI 零閃跳狀態測試
// ----------------------------------------------------------------------------
registerTest('5. 點選 POI 零閃跳狀態：一般 POI 不加 mygmap-addtomap-visible，搜尋綠釘才加', async () => {
    const env = createMockEnvironment();
    try {
        const { document } = env;
        const iw = document.createElement('div');
        iw.id = 'map-infowindow-container';
        iw.setRect({ left: 10, top: 20, width: 260, height: 150 });
        const titleDiv = document.createElement('div');
        titleDiv.id = 'map-infowindow-attr-名稱-value';
        titleDiv.textContent = '象山觀景台';
        iw.appendChild(titleDiv);
        document.body.appendChild(iw);

        const helper = env.loadScript();
        helper.scanAndTagDom();

        assert.equal(
            document.body.classList.contains('mygmap-addtomap-visible'),
            false,
            '一般已儲存 POI 不可加上 mygmap-addtomap-visible'
        );

        // 切換為搜尋結果綠釘氣泡窗（含可見 #addtomap-button）
        const addToMapBtn = document.createElement('div');
        addToMapBtn.id = 'addtomap-button';
        addToMapBtn.setAttribute('role', 'button');
        addToMapBtn.textContent = '+ 新增至地圖';
        iw.appendChild(addToMapBtn);

        helper.scanAndTagDom();

        assert.equal(
            document.body.classList.contains('mygmap-addtomap-visible'),
            true,
            '搜尋結果綠釘含 #addtomap-button 時必須加上 mygmap-addtomap-visible'
        );
    } finally {
        env.cleanup();
    }
});

// ----------------------------------------------------------------------------
// 測試 6：圖層抽屜與地圖保護回歸測試 (360px 窄螢幕)
// ----------------------------------------------------------------------------
registerTest('6. 圖層抽屜與地圖保護：360px 窄螢幕不誤標共用外殼，展開時動態設定 backdrop left', async () => {
    const env = createMockEnvironment({ viewportWidth: 360, viewportHeight: 740 });
    try {
        const { document } = env;

        // 模擬同時包裹 #featurelist-pane 與 #map-canvas 的 360px 共用外殼
        const sharedRoot = document.createElement('div');
        sharedRoot.id = 'shared-editor-root';
        sharedRoot.setRect({ left: 0, top: 0, width: 360, height: 740 });

        const featurePane = document.createElement('div');
        featurePane.id = 'featurelist-pane';
        featurePane.setRect({ left: 0, top: 0, width: 306, height: 740 });

        const mapCanvas = document.createElement('div');
        mapCanvas.id = 'map-canvas';
        mapCanvas.setRect({ left: 0, top: 0, width: 360, height: 740 });

        sharedRoot.appendChild(featurePane);
        sharedRoot.appendChild(mapCanvas);
        document.body.appendChild(sharedRoot);

        const helper = env.loadScript();
        helper.scanAndTagDom();

        assert.notEqual(
            sharedRoot.getAttribute('data-mygmap-role'),
            'layer-panel',
            '360px 窄螢幕下絕不可將含 #map-canvas 的共用外殼標記為 layer-panel'
        );
        assert.equal(
            featurePane.getAttribute('data-mygmap-role'),
            'layer-panel',
            '#featurelist-pane 應被精準標記為 layer-panel'
        );
        assert.equal(
            mapCanvas.getAttribute('data-mygmap-role'),
            'map-canvas',
            '#map-canvas 應被標記為 map-canvas'
        );

        helper.setDrawerOpen(true);
        const backdrop = document.getElementById('mygmap-drawer-backdrop');
        assert.ok(backdrop, '應建立 #mygmap-drawer-backdrop');
        assert.equal(
            backdrop.style.getPropertyValue('left'),
            '306px',
            'setDrawerOpen(true) 必須將 #mygmap-drawer-backdrop 的 left 動態設為抽屜實際寬度 306px'
        );
    } finally {
        env.cleanup();
    }
});

// ----------------------------------------------------------------------------
// 測試 7：!3d!4d 高精準座標優先序回歸測試
// ----------------------------------------------------------------------------
registerTest('7. !3d!4d 高精準座標優先序：優先回傳 !3d!4d 而非畫面中心 /@lat,lng', async () => {
    const env = createMockEnvironment();
    try {
        const helper = env.loadScript();
        const sampleUrl = 'https://www.google.com/maps/place/Bogen+Hostel+as/@68.51358,17.01783,16z/data=!4m6!3m5!1s0x0:0x1!8m2!3d68.514123!4d17.012345';
        const coords = helper.extractExactCoordsFromMapsUrl(sampleUrl);

        assert.ok(coords, '應成功解析出座標物件');
        assert.equal(coords.lat, 68.514123, '必須優先採用 !3d 的真實圖釘緯度');
        assert.equal(coords.lng, 17.012345, '必須優先採用 !4d 的真實圖釘經度');
        assert.equal(coords.isExactPin, true);
        assert.equal(coords.isCameraCenter, false);
    } finally {
        env.cleanup();
    }
});

// ----------------------------------------------------------------------------
// 測試 8：Phase 18 編輯模式誤移偵測測試
// ----------------------------------------------------------------------------
registerTest('8. Phase 18 編輯模式誤移偵測：Undo 由 disabled 轉為 enabled 且非刻意編輯時觸發 onAccidentalEditDetected', async () => {
    const env = createMockEnvironment({
        href: 'https://www.google.com/maps/d/edit?mid=123'
    });
    try {
        const { document, bridgeCalls } = env;
        const undoBtn = document.createElement('div');
        undoBtn.setAttribute('role', 'button');
        undoBtn.setAttribute('aria-label', '復原');
        undoBtn.setAttribute('aria-disabled', 'true');
        undoBtn.className = 'goog-toolbar-button goog-toolbar-button-disabled';
        undoBtn.setRect({ left: 10, top: 10, width: 32, height: 32 });
        document.body.appendChild(undoBtn);

        const helper = env.loadScript();
        assert.equal(helper.isUndoButtonEnabled(), false, '初始 Undo 應為停用狀態');
        assert.equal(bridgeCalls.onAccidentalEditDetected.length, 0, '初次載入絕不可誤觸發警示');

        // 模擬使用者在編輯模式下誤拖動 POI，導致 Google 將 Undo 按鈕改為啟用
        undoBtn.setAttribute('aria-disabled', 'false');
        undoBtn.classList.remove('goog-toolbar-button-disabled');

        const detected = helper.checkAccidentalEditAfterInteraction();
        assert.equal(detected, true, '非刻意編輯視窗下 Undo 轉為可用應回傳 true');
        assert.equal(bridgeCalls.onAccidentalEditDetected.length, 1, '應呼叫一次 AndroidBridge.onAccidentalEditDetected');
        assert.equal(bridgeCalls.onAccidentalEditDetected[0], 'undo_became_available');
    } finally {
        env.cleanup();
    }
});

// ----------------------------------------------------------------------------
// 測試 9：Phase 18 刻意編輯抑制測試
// ----------------------------------------------------------------------------
registerTest('9. Phase 18 刻意編輯抑制：markIntentionalEditAction / triggerUndo 視窗內不誤觸發誤移偵測', async () => {
    const env = createMockEnvironment({
        href: 'https://www.google.com/maps/d/edit?mid=123'
    });
    try {
        const { document, bridgeCalls } = env;
        const undoBtn = document.createElement('div');
        undoBtn.setAttribute('role', 'button');
        undoBtn.setAttribute('aria-label', 'Undo');
        undoBtn.setAttribute('aria-disabled', 'true');
        undoBtn.className = 'goog-toolbar-button goog-toolbar-button-disabled';
        undoBtn.setRect({ left: 10, top: 10, width: 32, height: 32 });
        document.body.appendChild(undoBtn);

        const helper = env.loadScript();
        assert.equal(helper.isUndoButtonEnabled(), false);

        // 模擬主動呼叫刻意編輯視窗（例如 saveNativePinEdit / triggerUndo）
        helper.markIntentionalEditAction(3500);

        undoBtn.setAttribute('aria-disabled', 'false');
        undoBtn.classList.remove('goog-toolbar-button-disabled');

        const detected = helper.checkAccidentalEditAfterInteraction();
        assert.equal(detected, false, '刻意編輯時間窗內不可觸發誤移偵測');
        assert.equal(bridgeCalls.onAccidentalEditDetected.length, 0, '不可呼叫 AndroidBridge.onAccidentalEditDetected');
        assert.equal(helper._state.lastUndoEnabledState, true, '應同步更新基線避免視窗結束後延遲誤報');

        // 模擬刻意視窗過期後再次檢查（Undo 維持 true -> true），確認不會誤報
        helper._state.intentionalEditUntil = Date.now() - 10;
        const detectedLater = helper.checkAccidentalEditAfterInteraction();
        assert.equal(detectedLater, false);
        assert.equal(bridgeCalls.onAccidentalEditDetected.length, 0);
    } finally {
        env.cleanup();
    }
});

// ----------------------------------------------------------------------------
// 測試 10：Phase 18 閱讀保護模式 (/viewer) 隔離與 POI 卡片擷取相容性測試
// ----------------------------------------------------------------------------
registerTest('10. Phase 18 閱讀模式 (/viewer) 相容性：不觸發編輯誤移偵測且 .gm-style-iw 正常擷取 POI 供原生卡顯示', async () => {
    const env = createMockEnvironment({
        href: 'https://www.google.com/maps/d/u/0/viewer?mid=123&ll=25.033,121.565&z=15'
    });
    try {
        const { document, bridgeCalls } = env;
        const undoBtn = document.createElement('div');
        undoBtn.setAttribute('role', 'button');
        undoBtn.setAttribute('aria-label', '復原');
        undoBtn.setAttribute('aria-disabled', 'false');
        undoBtn.setRect({ left: 10, top: 10, width: 32, height: 32 });
        document.body.appendChild(undoBtn);

        const iw = document.createElement('div');
        iw.className = 'gm-style-iw';
        iw.setRect({ left: 20, top: 40, width: 260, height: 140 });
        const titleEl = document.createElement('h3');
        titleEl.textContent = '台北 101 觀景台';
        const placeLink = document.createElement('a');
        placeLink.setAttribute('href', 'https://www.google.com/maps/place/Taipei+101/@25.033,121.564,16z/data=!3d25.033964!4d121.564468');
        placeLink.textContent = '在 Google 地圖中檢視';
        iw.appendChild(titleEl);
        iw.appendChild(placeLink);
        document.body.appendChild(iw);

        const helper = env.loadScript();
        assert.equal(helper.isMyMapsViewerPage(), true);
        assert.equal(helper.isMyMapsEditPage(), false);
        assert.equal(helper.checkAccidentalEditAfterInteraction(), false, '閱讀模式絕不可觸發編輯誤移警示');
        assert.equal(bridgeCalls.onAccidentalEditDetected.length, 0);

        const pinState = helper.extractSelectedPinUiState();
        assert.equal(pinState.visible, true, '閱讀模式下 .gm-style-iw 必須能正常擷取 POI 資訊');
        assert.equal(pinState.title, '台北 101 觀景台');
        assert.equal(pinState.lat, 25.033964);
        assert.equal(pinState.lng, 121.564468);
    } finally {
        env.cleanup();
    }
});

// ----------------------------------------------------------------------------
// 測試 11：Phase 18 閱讀模式 (/viewer) 圖層面板 (#legendPanel / 滿版側欄) 預設收合且重掃不反彈、可正常開關
// ----------------------------------------------------------------------------
registerTest('11. Phase 18 閱讀模式 (/viewer) 圖層抽屜：滿版 #legendPanel 預設收合且二次掃描不被解除，#featurecardPanel 可獨立擷取', async () => {
    const env = createMockEnvironment({
        viewportWidth: 360,
        viewportHeight: 740,
        href: 'https://www.google.com/maps/d/viewer?mid=123'
    });
    try {
        const { document } = env;
        const viewerRoot = document.createElement('div');
        viewerRoot.id = 'viewer-root';
        viewerRoot.setRect({ left: 0, top: 0, width: 360, height: 740 });

        // 模擬 /maps/d/viewer 滿版 360px 左側圖層清單 (#legendPanel)
        const legendPanel = document.createElement('div');
        legendPanel.id = 'legendPanel';
        legendPanel.className = 'HzV7m-b0t70b-haAclf i4ewOd-mU4ghb-haAclf';
        legendPanel.style.position = 'absolute';
        legendPanel.setRect({ left: 0, top: 0, width: 360, height: 740 });
        const layerCheck = document.createElement('div');
        layerCheck.setAttribute('role', 'checkbox');
        layerCheck.textContent = '(未命名的圖層)';
        legendPanel.appendChild(layerCheck);

        // 模擬 /maps/d/viewer 的 POI 詳情卡 (#featurecardPanel)，初始 aria-hidden="true"
        const featureCard = document.createElement('div');
        featureCard.id = 'featurecardPanel';
        featureCard.setAttribute('aria-hidden', 'true');
        featureCard.setRect({ left: 0, top: 0, width: 360, height: 500 });
        const fcTitle = document.createElement('h2');
        fcTitle.textContent = 'Pier 91 郵輪港口';
        const fcLink = document.createElement('a');
        fcLink.setAttribute('href', 'https://www.google.com/maps/place/Pier+91/@47.63,-122.38,16z/data=!3d47.630512!4d-122.379811');
        fcLink.textContent = '在 Google 地圖中檢視';
        featureCard.appendChild(fcTitle);
        featureCard.appendChild(fcLink);

        const mapCanvas = document.createElement('div');
        mapCanvas.id = 'map-canvas';
        mapCanvas.setRect({ left: 0, top: 0, width: 360, height: 740 });

        viewerRoot.appendChild(legendPanel);
        viewerRoot.appendChild(featureCard);
        viewerRoot.appendChild(mapCanvas);
        document.body.appendChild(viewerRoot);

        const helper = env.loadScript();
        helper.syncFromAndroid({ mobileMode: true, drawerOpen: false, inspectMode: false });

        assert.equal(document.body.classList.contains('mygmap-drawer-closed'), true, '剛進入閱讀模式時圖層抽屜必須預設收合');
        assert.equal(legendPanel.getAttribute('data-mygmap-role'), 'layer-panel', '/viewer 的 #legendPanel 必須被標記為 layer-panel');
        assert.notEqual(viewerRoot.getAttribute('data-mygmap-role'), 'layer-panel', '絕不可將含地圖的 viewerRoot 標記為 layer-panel');
        assert.notEqual(featureCard.getAttribute('data-mygmap-role'), 'layer-panel', '絕不可將 #featurecardPanel 誤標為 layer-panel');

        // 模擬瀏覽器 CSS 將收合中的 layer-panel 設為 visibility: hidden，確認二次 scanAndTagDom() 不會誤刪 data-mygmap-role！
        legendPanel._computed.visibility = 'hidden';
        helper.scanAndTagDom();
        assert.equal(
            legendPanel.getAttribute('data-mygmap-role'),
            'layer-panel',
            '抽屜收合 (visibility: hidden) 狀態下二次掃描絕不可誤刪 layer-panel 標記造成圖層反彈打開'
        );

        // 驗證可透過底部「圖層」切換展開與關閉
        helper.toggleLayerDrawer();
        assert.equal(document.body.classList.contains('mygmap-drawer-open'), true);
        helper.toggleLayerDrawer();
        assert.equal(document.body.classList.contains('mygmap-drawer-closed'), true);

        // 驗證 #featurecardPanel 初始 aria-hidden="true" 不會誤彈原生卡；點選 POI 轉為 aria-hidden="false" 後正常擷取
        assert.equal(helper.extractSelectedPinUiState().visible, false);
        featureCard.setAttribute('aria-hidden', 'false');
        const cardState = helper.extractSelectedPinUiState();
        assert.equal(cardState.visible, true);
        assert.equal(cardState.title, 'Pier 91 郵輪港口');
        assert.equal(cardState.lat, 47.630512);
        assert.equal(cardState.lng, -122.379811);
    } finally {
        env.cleanup();
    }
});

// ----------------------------------------------------------------------------
// 測試 12：Phase 18 閱讀模式 (/viewer) 混淆無 ID 滿版側欄保底偵測測試
// ----------------------------------------------------------------------------
registerTest('12. Phase 18 閱讀模式 (/viewer) 無 #legendPanel ID 保底：從圖層 checkbox 往上精準標記滿版側欄且不誤傷地圖', async () => {
    const env = createMockEnvironment({
        viewportWidth: 390,
        viewportHeight: 844,
        href: 'https://www.google.com/maps/d/viewer?mid=456'
    });
    try {
        const { document } = env;
        const appRoot = document.createElement('div');
        appRoot.setRect({ left: 0, top: 0, width: 390, height: 844 });

        // 模擬無固定 ID、position: relative、寬度 390px (100vw) 的 /viewer 側欄（含紅頭與圖層勾選框）
        const obfuscatedSidebar = document.createElement('div');
        obfuscatedSidebar.className = 'obfuscated-viewer-sidebar';
        obfuscatedSidebar.style.position = 'relative';
        obfuscatedSidebar.setRect({ left: 0, top: 0, width: 390, height: 844 });

        const redHeader = document.createElement('div');
        redHeader.textContent = '2027阿拉斯加郵輪';
        redHeader.setRect({ left: 0, top: 0, width: 390, height: 64 });
        const layerRow = document.createElement('div');
        const checkbox = document.createElement('div');
        checkbox.setAttribute('role', 'checkbox');
        checkbox.setRect({ left: 16, top: 140, width: 24, height: 24 });
        layerRow.appendChild(checkbox);
        obfuscatedSidebar.appendChild(redHeader);
        obfuscatedSidebar.appendChild(layerRow);

        const gmMap = document.createElement('div');
        gmMap.className = 'gm-style';
        gmMap.setRect({ left: 0, top: 0, width: 390, height: 844 });

        appRoot.appendChild(obfuscatedSidebar);
        appRoot.appendChild(gmMap);
        document.body.appendChild(appRoot);

        const helper = env.loadScript();
        helper.syncFromAndroid({ mobileMode: true, drawerOpen: false, inspectMode: false });

        assert.equal(obfuscatedSidebar.getAttribute('data-mygmap-role'), 'layer-panel', '無 ID 滿版 /viewer 側欄應被精準標記為 layer-panel');
        assert.notEqual(appRoot.getAttribute('data-mygmap-role'), 'layer-panel', '含 .gm-style 的 appRoot 絕不可被標記為 layer-panel');
        assert.equal(document.body.classList.contains('mygmap-drawer-closed'), true);
    } finally {
        env.cleanup();
    }
});

// ----------------------------------------------------------------------------
// 測試 13：Phase 18 閱讀模式 (/viewer) 防止地圖尚未掛載前誤隱藏共用根容器（白屏回歸測試）
// ----------------------------------------------------------------------------
registerTest('13. Phase 18 閱讀模式 (/viewer) 非同步地圖掛載保護：.gm-style 尚未出現前絕不誤標共用根容器，掛載後強制滿版可見', async () => {
    const env = createMockEnvironment({
        viewportWidth: 360,
        viewportHeight: 740,
        href: 'https://www.google.com/maps/d/viewer?mid=789'
    });
    try {
        const { document } = env;
        const appRoot = document.createElement('div');
        appRoot.id = 'viewer-app-root';
        appRoot.setRect({ left: 0, top: 0, width: 360, height: 740 });

        const legendPanel = document.createElement('div');
        legendPanel.id = 'legendPanel';
        legendPanel.setRect({ left: 0, top: 0, width: 360, height: 740 });
        const cb = document.createElement('div');
        cb.setAttribute('role', 'checkbox');
        legendPanel.appendChild(cb);

        // 模擬地圖容器在初次注入時尚未掛載 .gm-style / canvas（空 div）
        const mapHolder = document.createElement('div');
        mapHolder.className = 'viewer-map-holder';
        mapHolder.setRect({ left: 0, top: 0, width: 360, height: 740 });

        appRoot.appendChild(legendPanel);
        appRoot.appendChild(mapHolder);
        document.body.appendChild(appRoot);

        // t = 0：地圖尚未掛載完成時執行注入
        const helper = env.loadScript();
        helper.syncFromAndroid({ mobileMode: true, drawerOpen: false, inspectMode: false });

        assert.equal(document.body.classList.contains('mygmap-viewer-mode'), true, '閱讀模式必須掛載 mygmap-viewer-mode');
        assert.equal(legendPanel.getAttribute('data-mygmap-role'), 'layer-panel', '#legendPanel 本身應被收合為 layer-panel');
        assert.notEqual(
            appRoot.getAttribute('data-mygmap-role'),
            'layer-panel',
            '地圖尚未掛載前，絕不可從 #legendPanel 往上爬升誤將共用 appRoot 標記為 layer-panel 導致整個頁面變白屏'
        );

        // t = 400ms：Google Maps JS 非同步掛載 .gm-style 進 mapHolder
        const gmStyle = document.createElement('div');
        gmStyle.className = 'gm-style';
        gmStyle.setRect({ left: 0, top: 0, width: 360, height: 740 });
        mapHolder.appendChild(gmStyle);

        helper.scanAndTagDom();

        assert.equal(mapHolder.getAttribute('data-mygmap-role'), 'map-canvas', '地圖掛載後應精準標記 mapHolder 為 map-canvas');
        assert.equal(appRoot.getAttribute('data-mygmap-role'), 'map-canvas-ancestor', '地圖共用祖先鏈應標記為 map-canvas-ancestor 確保可見');
        assert.equal(legendPanel.getAttribute('data-mygmap-role'), 'layer-panel', '#legendPanel 仍保持獨立 layer-panel');
    } finally {
        env.cleanup();
    }
});

// ----------------------------------------------------------------------------
// 測試 14：Phase 19 閱讀模式 (/viewer) 紅色標頭與勾選框統一轉換為編輯模式 Google 藍配色，並支援逃生門清除
// ----------------------------------------------------------------------------
registerTest('14. Phase 19 閱讀模式 (/viewer) 主題配色統一：紅頭標記 header、紅勾選框標記 accent，切回桌面排版自動清除', async () => {
    const env = createMockEnvironment({
        viewportWidth: 360,
        viewportHeight: 740,
        href: 'https://www.google.com/maps/d/viewer?mid=123'
    });
    try {
        const { document } = env;
        const mapCanvas = document.createElement('div');
        mapCanvas.id = 'map-canvas';
        mapCanvas.setRect({ left: 0, top: 0, width: 360, height: 740 });
        document.body.appendChild(mapCanvas);

        const legendPanel = document.createElement('div');
        legendPanel.id = 'legendPanel';
        legendPanel.setRect({ left: 0, top: 0, width: 300, height: 740 });

        const redHeader = document.createElement('div');
        redHeader.className = 'viewer-red-header';
        redHeader.style.backgroundColor = 'rgb(219, 68, 55)';
        redHeader.setRect({ left: 0, top: 0, width: 300, height: 56 });
        redHeader.textContent = '吉他演出地圖';

        const layerRow = document.createElement('div');
        layerRow.style.backgroundColor = 'rgb(255, 255, 255)';
        layerRow.setRect({ left: 0, top: 64, width: 300, height: 40 });

        const redCheckbox = document.createElement('div');
        redCheckbox.setAttribute('role', 'checkbox');
        redCheckbox.setAttribute('aria-checked', 'true');
        redCheckbox.style.backgroundColor = 'rgb(219, 68, 55)';
        redCheckbox.setRect({ left: 16, top: 75, width: 18, height: 18 });

        layerRow.appendChild(redCheckbox);
        legendPanel.appendChild(redHeader);
        legendPanel.appendChild(layerRow);
        document.body.appendChild(legendPanel);

        const helper = env.loadScript();
        helper.scanAndTagDom();

        assert.equal(
            redHeader.getAttribute('data-mygmap-viewer-theme'),
            'header',
            '閱讀模式紅色頂部標頭必須標記 data-mygmap-viewer-theme="header"'
        );
        assert.equal(
            redCheckbox.getAttribute('data-mygmap-viewer-theme'),
            'accent',
            '閱讀模式紅色 [role="checkbox"] 必須標記 data-mygmap-viewer-theme="accent"'
        );
        assert.equal(
            layerRow.getAttribute('data-mygmap-viewer-theme'),
            null,
            '一般白底圖層列不可被誤標 data-mygmap-viewer-theme'
        );

        // 切換回「原始桌面排版 (CSS Bypass 逃生門)」時必須自動清除所有 data-mygmap-viewer-theme 屬性
        helper.setMobileMode(false);
        assert.equal(
            redHeader.getAttribute('data-mygmap-viewer-theme'),
            null,
            'setMobileMode(false) 必須自動清除標頭的 data-mygmap-viewer-theme 屬性'
        );
        assert.equal(
            redCheckbox.getAttribute('data-mygmap-viewer-theme'),
            null,
            'setMobileMode(false) 必須自動清除勾選框的 data-mygmap-viewer-theme 屬性'
        );

        // 切回手機優化排版時必須自動恢復標記
        helper.setMobileMode(true);
        assert.equal(redHeader.getAttribute('data-mygmap-viewer-theme'), 'header');
        assert.equal(redCheckbox.getAttribute('data-mygmap-viewer-theme'), 'accent');
    } finally {
        env.cleanup();
    }
});

// ----------------------------------------------------------------------------
// 測試 15：Phase 19 補丁 —— 閱讀模式移除頭像列與瀏覽次數/上次發佈時間/分享/編輯，Sprite 紅勾選框轉藍且保護 POI 清單
// ----------------------------------------------------------------------------
registerTest('15. Phase 19 補丁：閱讀模式移除頭像標頭與瀏覽次數/上次發佈時間/分享/編輯，Sprite 勾選框轉藍且不誤刪 POI', async () => {
    const env = createMockEnvironment({
        viewportWidth: 360,
        viewportHeight: 740,
        href: 'https://www.google.com/maps/d/viewer?mid=123'
    });
    try {
        const { document } = env;
        const mapCanvas = document.createElement('div');
        mapCanvas.id = 'map-canvas';
        mapCanvas.setRect({ left: 0, top: 0, width: 360, height: 740 });
        document.body.appendChild(mapCanvas);

        const legendPanel = document.createElement('div');
        legendPanel.id = 'legendPanel';
        legendPanel.setRect({ left: 0, top: 0, width: 300, height: 740 });

        // 1. 頂部頭像標頭列（模擬實機截圖：紅底/藍底、漢堡選單、頭像、截斷標題、作者名、⋮）
        const headerBar = document.createElement('div');
        headerBar.className = 'viewer-header-bar';
        headerBar.style.backgroundColor = 'rgb(219, 68, 55)';
        headerBar.setRect({ left: 0, top: 0, width: 300, height: 56 });
        const avatarImg = document.createElement('img');
        avatarImg.setAttribute('src', 'https://lh3.googleusercontent.com/a/avatar-photo');
        avatarImg.setRect({ left: 48, top: 10, width: 36, height: 36 });
        const titleSpan = document.createElement('span');
        titleSpan.textContent = '2027阿...';
        const authorSpan = document.createElement('span');
        authorSpan.textContent = 'mingqwan Chan';
        headerBar.appendChild(avatarImg);
        headerBar.appendChild(titleSpan);
        headerBar.appendChild(authorSpan);

        // 2. 捲動內容容器（包含上方 meta/actions 卡片 + 下方圖層清單）
        const scrollBody = document.createElement('div');
        scrollBody.className = 'viewer-scroll-body';
        scrollBody.style.position = 'absolute';
        scrollBody.style.top = '56px';
        scrollBody.setRect({ left: 0, top: 56, width: 300, height: 684 });

        const metaCard = document.createElement('div');
        metaCard.className = 'viewer-meta-actions-card';
        metaCard.setRect({ left: 0, top: 56, width: 300, height: 112 });

        const viewsEl = document.createElement('div');
        viewsEl.setRect({ left: 16, top: 64, width: 160, height: 20 });
        viewsEl.textContent = '瀏覽次數：104 次';

        const starBtn = document.createElement('div');
        starBtn.setAttribute('role', 'button');
        starBtn.setAttribute('aria-label', '加星號');
        starBtn.setRect({ left: 250, top: 64, width: 24, height: 24 });

        const publishEl = document.createElement('div');
        publishEl.setRect({ left: 16, top: 90, width: 220, height: 20 });
        publishEl.textContent = '上次發佈時間：昨天上午 11:35';

        const actionsRow = document.createElement('div');
        actionsRow.setRect({ left: 16, top: 124, width: 260, height: 32 });
        const shareBtn = document.createElement('div');
        shareBtn.setAttribute('role', 'button');
        shareBtn.setRect({ left: 32, top: 124, width: 60, height: 32 });
        shareBtn.textContent = '分享';
        const editBtn = document.createElement('div');
        editBtn.setAttribute('role', 'button');
        editBtn.setRect({ left: 140, top: 124, width: 60, height: 32 });
        editBtn.textContent = '編輯';
        actionsRow.appendChild(shareBtn);
        actionsRow.appendChild(editBtn);

        metaCard.appendChild(viewsEl);
        metaCard.appendChild(starBtn);
        metaCard.appendChild(publishEl);
        metaCard.appendChild(actionsRow);

        // 3. 圖層與地點清單（採 CSS Sprite 繪製之 [role="checkbox"]，背景色透明）
        const layersSection = document.createElement('div');
        layersSection.className = 'viewer-layers-section';
        layersSection.setRect({ left: 0, top: 180, width: 300, height: 500 });

        const layerHeader = document.createElement('div');
        layerHeader.setRect({ left: 0, top: 184, width: 300, height: 36 });
        const spriteCheckbox = document.createElement('div');
        spriteCheckbox.setAttribute('role', 'checkbox');
        spriteCheckbox.setAttribute('aria-checked', 'true');
        spriteCheckbox.style.backgroundImage = 'url(https://maps.gstatic.com/mymaps/sprite.png)';
        spriteCheckbox.setRect({ left: 18, top: 192, width: 18, height: 18 });
        const layerTitle = document.createElement('span');
        layerTitle.textContent = '(未命名的圖層)';
        layerHeader.appendChild(spriteCheckbox);
        layerHeader.appendChild(layerTitle);

        const poiItem1 = document.createElement('div');
        poiItem1.setRect({ left: 24, top: 230, width: 240, height: 30 });
        poiItem1.textContent = '西湖站';

        // 刻意測試含「分享」字樣之真實 POI 名稱，驗證絕不會被誤藏
        const poiItem2 = document.createElement('div');
        poiItem2.setRect({ left: 24, top: 268, width: 240, height: 30 });
        poiItem2.textContent = '分享咖啡館';

        layersSection.appendChild(layerHeader);
        layersSection.appendChild(poiItem1);
        layersSection.appendChild(poiItem2);

        scrollBody.appendChild(metaCard);
        scrollBody.appendChild(layersSection);

        legendPanel.appendChild(headerBar);
        legendPanel.appendChild(scrollBody);
        document.body.appendChild(legendPanel);

        const helper = env.loadScript();
        helper.scanAndTagDom();

        assert.equal(headerBar.getAttribute('data-mygmap-viewer-hidden'), 'true', '閱讀模式頂部頭像標頭列必須標記隱藏');
        assert.equal(metaCard.getAttribute('data-mygmap-viewer-hidden'), 'true', '閱讀模式瀏覽次數/上次發佈時間/☆/分享/編輯卡片必須整塊標記隱藏');
        assert.equal(scrollBody.getAttribute('data-mygmap-viewer-content'), 'true', '同層絕對定位捲動主體必須標記 viewer-content 以消除頂部留白');
        assert.equal(layersSection.getAttribute('data-mygmap-viewer-hidden'), null, '圖層清單容器絕不可被隱藏');
        assert.equal(poiItem1.getAttribute('data-mygmap-viewer-hidden'), null, '一般 POI 絕不可被隱藏');
        assert.equal(poiItem2.getAttribute('data-mygmap-viewer-hidden'), null, '名稱含「分享」字樣的真實 POI 絕不可被誤藏');
        assert.equal(
            spriteCheckbox.getAttribute('data-mygmap-viewer-theme'),
            'accent-sprite',
            '採 CSS Sprite 繪製之 [role="checkbox"] 必須標記 data-mygmap-viewer-theme="accent-sprite" 轉為 Google 藍'
        );

        // 切回原始桌面排版 (CSS Bypass 逃生門) 必須 100% 清除所有標記，恢復顯示
        helper.setMobileMode(false);
        assert.equal(headerBar.getAttribute('data-mygmap-viewer-hidden'), null);
        assert.equal(metaCard.getAttribute('data-mygmap-viewer-hidden'), null);
        assert.equal(scrollBody.getAttribute('data-mygmap-viewer-content'), null);
        assert.equal(spriteCheckbox.getAttribute('data-mygmap-viewer-theme'), null);
    } finally {
        env.cleanup();
    }
});

// ----------------------------------------------------------------------------
// 測試 16：Phase 19 補丁 —— 兄弟 POI 容器保護（含 Starbucks / googleusercontent 圖片 / 抽屜未展開 0x0 座標）
// ----------------------------------------------------------------------------
registerTest('16. Phase 19 兄弟 POI 清單絕對保護：Starbucks 與圖片圖示位於 checkbox 之後的同層兄弟容器，即使 rect 為 0x0 也絕不誤藏', async () => {
    const env = createMockEnvironment({
        viewportWidth: 360,
        viewportHeight: 740,
        href: 'https://www.google.com/maps/d/viewer?mid=123'
    });
    try {
        const { document } = env;
        const mapCanvas = document.createElement('div');
        mapCanvas.id = 'map-canvas';
        mapCanvas.setRect({ left: 0, top: 0, width: 360, height: 740 });
        document.body.appendChild(mapCanvas);

        const legendPanel = document.createElement('div');
        legendPanel.id = 'legendPanel';
        // 模擬抽屜預設收合時所有元素 rect 為 0x0
        legendPanel.setRect({ left: 0, top: 0, width: 0, height: 0 });

        const topMeta = document.createElement('div');
        topMeta.setRect({ left: 0, top: 0, width: 0, height: 0 });
        const viewsLine = document.createElement('div');
        viewsLine.textContent = '瀏覽次數：104 次';
        viewsLine.setRect({ left: 0, top: 0, width: 0, height: 0 });
        const shareLink = document.createElement('div');
        shareLink.setAttribute('role', 'button');
        shareLink.textContent = '分享';
        shareLink.setRect({ left: 0, top: 0, width: 0, height: 0 });
        topMeta.appendChild(viewsLine);
        topMeta.appendChild(shareLink);

        // 圖層標題列（內含 checkbox）與 POI 清單容器（同層兄弟，內部完全不含 checkbox！）
        const layerBlock = document.createElement('div');
        layerBlock.setRect({ left: 0, top: 0, width: 0, height: 0 });

        const layerHeaderRow = document.createElement('div');
        layerHeaderRow.setRect({ left: 0, top: 0, width: 0, height: 0 });
        const cb = document.createElement('div');
        cb.setAttribute('role', 'checkbox');
        cb.setAttribute('aria-checked', 'true');
        cb.setRect({ left: 0, top: 0, width: 0, height: 0 });
        const layerName = document.createElement('span');
        layerName.textContent = '(未命名的圖層)';
        layerHeaderRow.appendChild(cb);
        layerHeaderRow.appendChild(layerName);

        const siblingPoiList = document.createElement('div');
        siblingPoiList.className = 'layer-poi-list';
        siblingPoiList.setRect({ left: 0, top: 0, width: 0, height: 0 });

        // 模擬實機 POI：Starbucks Coffee Company（含 star 字樣與 googleusercontent 圖片）
        const starbucksRow = document.createElement('div');
        starbucksRow.setAttribute('aria-label', 'Starbucks Coffee Company');
        starbucksRow.setAttribute('title', 'Starbucks Coffee Company');
        starbucksRow.setRect({ left: 0, top: 0, width: 0, height: 0 });
        const pinIcon = document.createElement('img');
        pinIcon.setAttribute('src', 'https://lh3.googleusercontent.com/mymaps/pin-blue.png');
        pinIcon.setRect({ left: 0, top: 0, width: 0, height: 0 });
        const sbName = document.createElement('span');
        sbName.textContent = 'Starbucks Coffee Company';
        starbucksRow.appendChild(pinIcon);
        starbucksRow.appendChild(sbName);

        const shareCafeRow = document.createElement('div');
        shareCafeRow.setAttribute('aria-label', '分享');
        shareCafeRow.textContent = '分享';
        shareCafeRow.setRect({ left: 0, top: 0, width: 0, height: 0 });

        siblingPoiList.appendChild(starbucksRow);
        siblingPoiList.appendChild(shareCafeRow);

        layerBlock.appendChild(layerHeaderRow);
        layerBlock.appendChild(siblingPoiList);

        legendPanel.appendChild(topMeta);
        legendPanel.appendChild(layerBlock);
        document.body.appendChild(legendPanel);

        const helper = env.loadScript();
        helper.scanAndTagDom();

        assert.equal(topMeta.getAttribute('data-mygmap-viewer-hidden'), 'true', 'checkbox 之前的瀏覽次數與分享區必須隱藏');
        assert.equal(layerHeaderRow.getAttribute('data-mygmap-viewer-hidden'), null, '圖層標題列不可被隱藏');
        assert.equal(siblingPoiList.getAttribute('data-mygmap-viewer-hidden'), null, 'checkbox 之後的同層兄弟 POI 清單絕不可被隱藏');
        assert.equal(starbucksRow.getAttribute('data-mygmap-viewer-hidden'), null, 'Starbucks Coffee Company 絕不可被 /star/ 誤藏');
        assert.equal(pinIcon.getAttribute('data-mygmap-viewer-hidden'), null, 'POI 內的 googleusercontent 圖示絕不可被當成頭像誤藏');
        assert.equal(shareCafeRow.getAttribute('data-mygmap-viewer-hidden'), null, '位於 checkbox 之後、即使名為「分享」的 POI 也絕不可被誤藏');
    } finally {
        env.cleanup();
    }
});

// ============================================================================
// 執行所有回歸測試
// ============================================================================
async function main() {
    console.log('============================================================');
    console.log('MyGMap inject_script.js DOM Regression Test Suite');
    console.log('============================================================');
    let passed = 0;
    let failed = 0;

    for (const t of tests) {
        try {
            await t.fn();
            passed++;
            console.log(`  [PASS] ${t.name}`);
        } catch (err) {
            failed++;
            console.error(`  [FAIL] ${t.name}`);
            console.error(`         ${err && err.stack ? err.stack : err}`);
        }
    }

    console.log('------------------------------------------------------------');
    console.log(`Result: ${passed}/${tests.length} passed, ${failed} failed.`);
    if (failed > 0) {
        process.exit(1);
    }
}

main();
