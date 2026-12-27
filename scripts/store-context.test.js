/**
 * scripts/store-context.test.js — اختبار انحدار لتقسيم AppContext إلى سياقات نطاقية
 * مع إجراءات مستقرة (stable actions) وتذكير الحسابات الثقيلة (dashboardStats / badgeBoard).
 *
 * التشغيل:
 *   npm run test:store
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const root = path.resolve(__dirname, '..');
const build = path.join(root, '.smoke-build');
const resolveFilename = Module._resolveFilename;

const NOOP_SHIMS = new Set([
  'expo-haptics',
  'expo-linear-gradient',
  'expo-clipboard',
  'expo-sharing',
  'expo-print',
  'expo-keep-awake',
  'expo-image-picker',
  'expo-web-browser',
  'expo-font',
  'expo-file-system',
  'expo-camera',
  'expo-blur',
  'expo-linking',
  'expo-status-bar',
  'expo-secure-store',
  '@react-native-async-storage/async-storage',
  'react-native-safe-area-context',
  'react-native-qrcode-svg',
  '@expo/vector-icons',
  '@expo/vector-icons/Ionicons',
  '@react-navigation/native',
  '@react-navigation/native-stack',
  '@react-navigation/bottom-tabs',
]);

Module._resolveFilename = function (request, parent, isMain, options) {
  if (request === 'react-native') {
    return path.join(root, 'node_modules', 'react-native-web', 'dist', 'cjs', 'index.js');
  }
  if (request === 'react-native-svg') {
    return path.join(root, 'node_modules', 'react-native-svg', 'lib', 'commonjs', 'ReactNativeSVG.web.js');
  }
  if (request.startsWith('react-native/')) {
    return path.join(__dirname, 'faten-ssr-shims.js');
  }
  if (request === '@expo/vector-icons' || request.startsWith('@expo/vector-icons/')) {
    return path.join(__dirname, 'screen-smoke-shims.js');
  }
  if (NOOP_SHIMS.has(request)) {
    return path.join(__dirname, 'screen-smoke-shims.js');
  }
  const resolved = resolveFilename.call(this, request, parent, isMain, options);
  if (resolved.includes(`${path.sep}react-native-svg${path.sep}`) && resolved.endsWith('.js')) {
    const webVariant = resolved.replace(/\.js$/, '.web.js');
    if (fs.existsSync(webVariant)) return webVariant;
  }
  return resolved;
};

// ── 1) Minimal DOM shim for React 19 react-dom/client in Node ──
function installMiniDom() {
  class MiniNode {
    constructor(nodeType, nodeName, ownerDocument) {
      this.nodeType = nodeType;
      this.nodeName = nodeName;
      this.tagName = nodeName;
      this.ownerDocument = ownerDocument;
      this.parentNode = null;
      this.childNodes = [];
      this.attributes = new Map();
      this.style = {
        setProperty() {},
        removeProperty() {},
      };
      this.dataset = {};
      this.className = '';
      this.nodeValue = '';
      this.textContent = '';
      this._listeners = new Map();
      if (nodeName === 'STYLE') {
        this.sheet = {
          cssRules: [],
          insertRule(rule, idx = 0) {
            this.cssRules.splice(idx, 0, { cssText: rule });
            return idx;
          },
          deleteRule(idx) { this.cssRules.splice(idx, 1); },
        };
      }
    }
    get firstChild() { return this.childNodes[0] ?? null; }
    get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null; }
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
    }
    get previousSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx > 0 ? this.parentNode.childNodes[idx - 1] : null;
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    insertBefore(child, ref) {
      if (!ref) return this.appendChild(child);
      if (child.parentNode) child.parentNode.removeChild(child);
      const idx = this.childNodes.indexOf(ref);
      child.parentNode = this;
      if (idx < 0) this.childNodes.push(child);
      else this.childNodes.splice(idx, 0, child);
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) this.childNodes.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    removeAttribute(k) { this.attributes.delete(k); }
    hasAttribute(k) { return this.attributes.has(k); }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this._listeners.get(type)?.delete(fn);
    }
    focus() {}
    blur() {}
    getBoundingClientRect() { return { top: 0, left: 0, width: 390, height: 844, right: 390, bottom: 844 }; }
  }

  const doc = {
    nodeType: 9,
    nodeName: '#document',
    visibilityState: 'visible',
    documentElement: null,
    head: null,
    body: null,
    defaultView: null,
    activeElement: null,
    createElement(tag) { return new MiniNode(1, String(tag).toUpperCase(), doc); },
    createElementNS(_ns, tag) { return new MiniNode(1, String(tag), doc); },
    createTextNode(text) {
      const n = new MiniNode(3, '#text', doc);
      n.nodeValue = String(text);
      n.textContent = String(text);
      return n;
    },
    createComment(text) {
      const n = new MiniNode(8, '#comment', doc);
      n.nodeValue = String(text);
      return n;
    },
    addEventListener() {},
    removeEventListener() {},
    getElementById() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  doc.documentElement = new MiniNode(1, 'HTML', doc);
  doc.head = new MiniNode(1, 'HEAD', doc);
  doc.body = new MiniNode(1, 'BODY', doc);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);

  class ShadowRoot extends MiniNode {}
  const win = {
    document: doc,
    navigator: { onLine: true, userAgent: 'node' },
    location: { href: 'http://localhost/', pathname: '/', search: '', hash: '' },
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    requestAnimationFrame: (cb) => setTimeout(() => cb(Date.now()), 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
    scrollTo() {},
    scrollY: 0,
    HTMLIFrameElement: function HTMLIFrameElement() {},
    Element: MiniNode,
    HTMLElement: MiniNode,
    Node: MiniNode,
    ShadowRoot,
    Event: class Event { constructor(type) { this.type = type; } },
  };
  doc.defaultView = win;

  global.window = win;
  global.document = doc;
  global.HTMLElement = MiniNode;
  global.Element = MiniNode;
  global.Node = MiniNode;
  global.ShadowRoot = ShadowRoot;
  global.requestAnimationFrame = win.requestAnimationFrame;
  global.cancelAnimationFrame = win.cancelAnimationFrame;
  global.IS_REACT_ACT_ENVIRONMENT = true;
  return { doc, win };
}

const { doc } = installMiniDom();

// ── 2) Deterministic seed DB & module stubs ──
const FIXED_NOW = Date.UTC(2026, 8, 30, 16, 0, 0);
const origDateNow = Date.now;
Date.now = () => FIXED_NOW;

const seed = require(path.join(build, 'scripts', 'fixtures', 'seed.js'));
const seedDb = seed.buildSeedDb();
Date.now = origDateNow;
const activeProfileId = seed.IDS.mahmoud;
const activeProfile = seedDb.profiles.find((p) => p.id === activeProfileId);
assert(activeProfile, 'Seed must contain mahmoud profile');

let fetchRemoteDbImpl = async () => seedDb;

const supabasePath = path.join(build, 'src', 'data', 'supabase.js');
require.cache[supabasePath] = {
  id: supabasePath,
  filename: supabasePath,
  loaded: true,
  children: [],
  paths: [],
  exports: {
    __esModule: true,
    SUPABASE_ENABLED: true,
    getSupabase: () => ({
      auth: {
        getSession: async () => ({
          data: {
            session: {
              user: {
                id: 'auth-mahmoud',
                email: 'mahmoud@example.com',
                user_metadata: { full_name: activeProfile.fullName },
              },
            },
          },
        }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      },
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { id: activeProfile.id, phone: activeProfile.phone, full_name: activeProfile.fullName },
            }),
          }),
        }),
      }),
    }),
    identityOf: (u) => ({
      authUserId: u.id,
      email: u.email ?? '',
      fullName: u.user_metadata?.full_name ?? '',
      avatarUrl: null,
    }),
    consumeWebAuthCallback: async () => ({ handled: false, error: null }),
    signInWithGoogle: async () => ({ ok: true, error: null }),
    signOut: async () => {},
    uploadAvatar: async () => ({ url: null, error: null }),
  },
};

const remoteMod = require(path.join(build, 'src', 'data', 'remote.js'));
const remotePath = path.join(build, 'src', 'data', 'remote.js');
require.cache[remotePath].exports = {
  ...remoteMod,
  fetchRemoteDb: () => fetchRemoteDbImpl(),
  subscribeRealtime: () => () => {},
};

const actionsPath = path.join(build, 'src', 'data', 'actions.js');
require.cache[actionsPath] = {
  id: actionsPath,
  filename: actionsPath,
  loaded: true,
  children: [],
  paths: [],
  exports: new Proxy({ __esModule: true }, {
    get(_target, prop) {
      if (prop === '__esModule') return true;
      if (prop === 'needsAttention') return async () => ({ items: [] });
      if (prop === 'orgWeeklyReport') return async () => null;
      if (prop === 'anticheatReport') return async () => ({ rows: [] });
      if (prop === 'runCommandOnServer') return async () => ({ status: 'applied' });
      return async () => ({ ok: true });
    },
  }),
};

const offlinePath = path.join(build, 'src', 'shared', 'offline.js');
require.cache[offlinePath] = {
  id: offlinePath,
  filename: offlinePath,
  loaded: true,
  children: [],
  paths: [],
  exports: {
    __esModule: true,
    loadCommands: async () => [],
    clearCommands: async () => {},
    markApplied: async () => {},
    markFailed: async () => {},
    pruneCommands: async () => {},
    pushOfflineCommand: async (command, payload) => ({
      id: 'cmd-1',
      command,
      payload,
      deviceCreatedAt: Date.now(),
      status: 'pending',
    }),
  },
};

const pushPath = path.join(build, 'src', 'shared', 'push.js');
require.cache[pushPath] = {
  id: pushPath,
  filename: pushPath,
  loaded: true,
  children: [],
  paths: [],
  exports: {
    __esModule: true,
    getDevicePushToken: async () => null,
    subscribeToPush: () => () => {},
  },
};

// Spy on engine.dashboardStats and engine.badgeBoard BEFORE requiring screens
const engineMod = require(path.join(build, 'src', 'data', 'engine.js'));
let dashboardStatsCalls = 0;
let badgeBoardCalls = 0;
const origDashboardStats = engineMod.dashboardStats;
const origBadgeBoard = engineMod.badgeBoard;
engineMod.dashboardStats = function (...args) {
  dashboardStatsCalls += 1;
  return origDashboardStats.apply(this, args);
};
engineMod.badgeBoard = function (...args) {
  badgeBoardCalls += 1;
  return origBadgeBoard.apply(this, args);
};

// ── 3) Load React, store, providers, and real heavy screens ──
const React = require('react');
const { act } = React;
const { createRoot } = require('react-dom/client');
const store = require(path.join(build, 'src', 'data', 'store.js'));
const { ThemeProvider } = require(path.join(build, 'src', 'design', 'theme.js'));
const { I18nProvider } = require(path.join(build, 'src', 'i18n', 'index.js'));
const { DashboardScreen } = require(path.join(build, 'src', 'features', 'org', 'DashboardScreen.js'));
const { AchievementsScreen } = require(path.join(build, 'src', 'features', 'gamification', 'GamificationScreens.js'));

// Capture 3600ms toast auto-dismiss timers so tests run instantly and deterministically
const origSetTimeout = global.setTimeout;
const toastTimers = [];
global.setTimeout = function (fn, delay, ...args) {
  if (delay === 3600) {
    const entry = { fn: () => fn(...args), cleared: false };
    toastTimers.push(entry);
    return entry;
  }
  return origSetTimeout.call(this, fn, delay, ...args);
};

async function run() {
  console.log('\n══ اختبار انحدار تقسيم AppContext (Render Counts & Memoization) ══\n');

  const counts = {
    ToastHost: 0,
    Shell: 0,
    RootNavigator: 0,
    DbOnly: 0,
    SyncOnly: 0,
    ActionsOnly: 0,
    CombinedUseApp: 0,
    DashboardScreen: 0,
    AchievementsScreen: 0,
  };

  let latestActions = null;
  let latestAuth = null;
  let latestSync = null;
  let latestToasts = null;
  const actionSnapshots = [];

  const ToastHostProbe = React.memo(function ToastHostProbe() {
    counts.ToastHost += 1;
    const { toasts } = store.useToasts();
    const { dismissToast } = store.useAppActions();
    latestToasts = toasts;
    void dismissToast;
    return React.createElement('div', { 'data-toasts': toasts.length });
  });

  const ShellProbe = React.memo(function ShellProbe() {
    counts.Shell += 1;
    const auth = store.useAuth();
    latestAuth = auth;
    return React.createElement('div', { 'data-ready': String(auth.ready) });
  });

  const RootNavigatorProbe = React.memo(function RootNavigatorProbe() {
    counts.RootNavigator += 1;
    const { user, needsProfile } = store.useAuth();
    return React.createElement('div', { 'data-user': user?.id ?? '', 'data-needs': String(needsProfile) });
  });

  const DbOnlyProbe = React.memo(function DbOnlyProbe() {
    counts.DbOnly += 1;
    const { db, unreadCount } = store.useDb();
    return React.createElement('div', { 'data-profiles': db.profiles.length, 'data-unread': unreadCount });
  });

  const SyncOnlyProbe = React.memo(function SyncOnlyProbe() {
    counts.SyncOnly += 1;
    const sync = store.useSyncStatus();
    latestSync = sync;
    return React.createElement('div', { 'data-syncing': String(sync.syncing), 'data-online': String(sync.online) });
  });

  const ActionsOnlyProbe = React.memo(function ActionsOnlyProbe() {
    counts.ActionsOnly += 1;
    const actions = store.useAppActions();
    latestActions = actions;
    actionSnapshots.push(actions);
    return React.createElement('div');
  });

  const CombinedUseAppProbe = React.memo(function CombinedUseAppProbe() {
    counts.CombinedUseApp += 1;
    const app = store.useApp();
    return React.createElement('div', { 'data-combined-toasts': app.toasts.length });
  });

  const stubNav = { navigate() {}, goBack() {} };
  const DashboardMount = React.memo(function DashboardMount() {
    counts.DashboardScreen += 1;
    return DashboardScreen({ navigation: stubNav });
  });

  const AchievementsMount = React.memo(function AchievementsMount() {
    counts.AchievementsScreen += 1;
    return AchievementsScreen({ navigation: stubNav });
  });

  const container = doc.createElement('div');
  doc.body.appendChild(container);
  const rootNode = createRoot(container);

  await act(async () => {
    rootNode.render(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(
          ThemeProvider,
          null,
          React.createElement(
            store.AppProvider,
            null,
            React.createElement(ShellProbe),
            React.createElement(RootNavigatorProbe),
            React.createElement(ToastHostProbe),
            React.createElement(DbOnlyProbe),
            React.createElement(SyncOnlyProbe),
            React.createElement(ActionsOnlyProbe),
            React.createElement(CombinedUseAppProbe),
            React.createElement(DashboardMount),
            React.createElement(AchievementsMount),
          ),
        ),
      ),
    );
    // Let boot async microtasks settle
    await new Promise((r) => origSetTimeout(r, 30));
  });

  assert.strictEqual(latestAuth.ready, true, 'AppProvider must boot to ready=true');
  assert.strictEqual(latestAuth.user?.id, activeProfileId, 'Active user should be loaded');
  assert(dashboardStatsCalls >= 1, 'dashboardStats should run on initial mount');
  assert(badgeBoardCalls >= 1, 'badgeBoard should run on initial mount');
  const initialActionsRef = latestActions;

  // ── Scenario A: toast() show & auto-dismiss ──
  const beforeToast = { ...counts, dashboardStatsCalls, badgeBoardCalls };
  await act(async () => {
    latestActions.toast('تم حفظ الإعدادات', 'success');
  });
  assert.strictEqual(latestToasts.length, 1, 'Toast should be visible after toast()');
  assert.strictEqual(counts.ToastHost - beforeToast.ToastHost, 1, 'ToastHost should render once on show');

  assert(toastTimers.length >= 1, 'toast() must schedule 3600ms auto-dismiss timer');
  await act(async () => {
    toastTimers.pop().fn();
  });
  assert.strictEqual(latestToasts.length, 0, 'Toast should auto-dismiss after 3600ms');

  const toastDelta = {
    ToastHost: counts.ToastHost - beforeToast.ToastHost,
    Shell: counts.Shell - beforeToast.Shell,
    RootNavigator: counts.RootNavigator - beforeToast.RootNavigator,
    DbOnly: counts.DbOnly - beforeToast.DbOnly,
    SyncOnly: counts.SyncOnly - beforeToast.SyncOnly,
    ActionsOnly: counts.ActionsOnly - beforeToast.ActionsOnly,
    CombinedUseApp: counts.CombinedUseApp - beforeToast.CombinedUseApp,
    DashboardScreen: counts.DashboardScreen - beforeToast.DashboardScreen,
    AchievementsScreen: counts.AchievementsScreen - beforeToast.AchievementsScreen,
    dashboardStatsCalls: dashboardStatsCalls - beforeToast.dashboardStatsCalls,
    badgeBoardCalls: badgeBoardCalls - beforeToast.badgeBoardCalls,
  };
  console.log('• Toast show+dismiss deltas:', toastDelta);

  assert.strictEqual(toastDelta.ToastHost, 2, 'ToastHost must re-render exactly twice (show + dismiss)');
  assert.strictEqual(toastDelta.Shell, 0, 'Shell must have 0 re-renders on toast');
  assert.strictEqual(toastDelta.RootNavigator, 0, 'RootNavigator must have 0 re-renders on toast');
  assert.strictEqual(toastDelta.DbOnly, 0, 'useDb consumer must have 0 re-renders on toast');
  assert.strictEqual(toastDelta.SyncOnly, 0, 'useSyncStatus consumer must have 0 re-renders on toast');
  assert.strictEqual(toastDelta.ActionsOnly, 0, 'useAppActions consumer must have 0 re-renders on toast');
  assert.strictEqual(toastDelta.DashboardScreen, 0, 'DashboardScreen must have 0 re-renders on toast');
  assert.strictEqual(toastDelta.AchievementsScreen, 0, 'AchievementsScreen must have 0 re-renders on toast');
  assert.strictEqual(toastDelta.dashboardStatsCalls, 0, 'dashboardStats must not recompute on toast');
  assert.strictEqual(toastDelta.badgeBoardCalls, 0, 'badgeBoard must not recompute on toast');
  assert.strictEqual(toastDelta.CombinedUseApp, 2, 'Combined useApp() control probe must re-render twice');
  console.log('✅ Toast cycle: ToastHost +2, Shell/RootNavigator/Dashboard/Achievements/Actions +0');

  // ── Scenario B: syncing toggle during refresh() ──
  let finishRefresh;
  fetchRemoteDbImpl = () => new Promise((_resolve, reject) => {
    finishRefresh = () => reject(new Error('offline-probe'));
  });

  const beforeSync = { ...counts, dashboardStatsCalls, badgeBoardCalls };
  let refreshPromise;
  await act(async () => {
    refreshPromise = latestActions.refresh();
    await Promise.resolve();
  });
  assert.strictEqual(latestSync.syncing, true, 'syncing should become true while refresh is in flight');

  await act(async () => {
    finishRefresh();
    await refreshPromise;
  });
  assert.strictEqual(latestSync.syncing, false, 'syncing should return to false after refresh finishes');

  const syncDelta = {
    ToastHost: counts.ToastHost - beforeSync.ToastHost,
    Shell: counts.Shell - beforeSync.Shell,
    RootNavigator: counts.RootNavigator - beforeSync.RootNavigator,
    DbOnly: counts.DbOnly - beforeSync.DbOnly,
    SyncOnly: counts.SyncOnly - beforeSync.SyncOnly,
    ActionsOnly: counts.ActionsOnly - beforeSync.ActionsOnly,
    dashboardStatsCalls: dashboardStatsCalls - beforeSync.dashboardStatsCalls,
    badgeBoardCalls: badgeBoardCalls - beforeSync.badgeBoardCalls,
  };
  console.log('• Syncing toggle deltas:', syncDelta);

  assert(syncDelta.SyncOnly >= 2, 'useSyncStatus consumer must re-render on syncing true -> false');
  assert.strictEqual(syncDelta.Shell, 0, 'Shell must have 0 re-renders on syncing toggle');
  assert.strictEqual(syncDelta.RootNavigator, 0, 'RootNavigator must have 0 re-renders on syncing toggle');
  assert.strictEqual(syncDelta.ToastHost, 0, 'ToastHost must have 0 re-renders on syncing toggle');
  assert.strictEqual(syncDelta.DbOnly, 0, 'useDb consumer must have 0 re-renders on syncing toggle');
  assert.strictEqual(syncDelta.ActionsOnly, 0, 'useAppActions consumer must have 0 re-renders on syncing toggle');
  assert.strictEqual(syncDelta.dashboardStatsCalls, 0, 'dashboardStats must not recompute on syncing toggle');
  assert.strictEqual(syncDelta.badgeBoardCalls, 0, 'badgeBoard must not recompute on syncing toggle');
  console.log('✅ Syncing toggle: SyncOnly updated, Shell/RootNavigator/ToastHost/DbOnly/Actions +0, memoized stats +0');

  // ── Scenario C: Action reference stability across online & db updates ──
  const beforeStability = counts.ActionsOnly;
  fetchRemoteDbImpl = async () => ({ ...seedDb });
  await act(async () => {
    latestActions.setOnline(false);
    latestActions.setOnline(true);
    await latestActions.refresh();
  });
  assert.strictEqual(counts.ActionsOnly, beforeStability, 'useAppActions consumer must never re-render on online/db changes');
  assert.strictEqual(latestActions, initialActionsRef, 'useAppActions object reference must remain identical');
  assert.strictEqual(actionSnapshots.length, 1, 'ActionsOnlyProbe should have rendered only once on mount');
  console.log('✅ Stable actions: useAppActions() reference identical across toast, online, and refresh');

  // ── Scenario D: Static regression guard against re-subscribing to useApp() ──
  const noUseAppFiles = [
    'src/app/App.tsx',
    'src/app/RootNavigator.tsx',
    'src/features/org/DashboardScreen.tsx',
    'src/features/today/TodayScreen.tsx',
  ];
  for (const rel of noUseAppFiles) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert(!/\buseApp\s*\(/.test(src), `${rel} must not call combined useApp()`);
  }
  const gamSrc = fs.readFileSync(path.join(root, 'src/features/gamification/GamificationScreens.tsx'), 'utf8');
  const leagueMatch = gamSrc.slice(gamSrc.indexOf('export function LeagueScreen'), gamSrc.indexOf('export function AchievementsScreen'));
  const achMatch = gamSrc.slice(gamSrc.indexOf('export function AchievementsScreen'), gamSrc.indexOf('export function RulesGuideScreen'));
  assert(!/\buseApp\s*\(/.test(leagueMatch), 'LeagueScreen must not call combined useApp()');
  assert(!/\buseApp\s*\(/.test(achMatch), 'AchievementsScreen must not call combined useApp()');
  console.log('✅ Static guard: migrated root, navigation, and heavy screens do not call useApp()');

  await act(async () => {
    rootNode.unmount();
  });
  console.log('\n✅ كل اختبارات تقسيم AppContext نجحت بنجاح\n');
  process.exit(0);
}

run().catch((err) => {
  console.error('❌ فشل اختبار تقسيم AppContext:', err);
  process.exit(1);
});
