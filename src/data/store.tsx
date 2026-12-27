/**
 * data/store.tsx — حالة التطبيق الحقيقية.
 *
 *  • الدخول بحساب Google عبر Supabase Auth فقط (لا OTP، لا شخصيات تجريبية).
 *  • البيانات تُقرأ من Postgres وتُكتب فيه فعليًا (data/remote.ts).
 *  • كاش محلي (AsyncStorage/localStorage) لعرض آخر نسخة أثناء انقطاع الشبكة.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session, User } from '@supabase/supabase-js';
import { Db, Profile } from './types';
import { completeMyProfile, deleteMyAccount, registerPushToken, updateMyProfile } from './actions';
import { getDevicePushToken, subscribeToPush } from '../shared/push';
import { openNotificationRoute } from '../app/navRef';
import { addBreadcrumb } from '../shared/telemetry';
import {
  GoogleIdentity, SUPABASE_ENABLED, getSupabase, identityOf,
  consumeWebAuthCallback,
  signInWithGoogle as sbSignInWithGoogle, signOut as sbSignOut, uploadAvatar as sbUploadAvatar,
} from './supabase';
import { applyRealtimePatch, emptyDb, fetchRemoteDb, subscribeRealtime } from './remote';
import { runCommandOnServer } from './actions';
import { clearCommands, loadCommands, markApplied, markFailed, pruneCommands, pushOfflineCommand } from '../shared/offline';
const CACHE_KEY = 'masar.cache.v2';

export interface Toast {
  id: number;
  message: string;
  kind: 'info' | 'success' | 'error' | 'warn';
}

export interface ProfileDraft {
  fullName: string;
  phone: string;
  avatarUrl: string | null;
  branchId: string | null;
  gender: 'm' | 'f';
}

export interface AuthCtx {
  ready: boolean;
  /** إعدادات Supabase موجودة؟ بدونها التطبيق لا يعمل (ولا يعرض بيانات وهمية) */
  configured: boolean;
  user: Profile | null;
  /** هوية Google للمستخدم الحالي قبل/بعد إكمال البيانات */
  identity: GoogleIdentity | null;
  /** دخل بجوجل لكنه لم يُكمل بياناته (رقم الموبايل/الفرع) بعد */
  needsProfile: boolean;
  /** آخر خطأ من رجوع OAuth على الويب (راجع بلا جلسة) — يُعرض في شاشة الدخول */
  authError: string | null;
  loading: boolean;
}

export interface DbCtx {
  db: Db;
  unreadCount: number;
}

export interface SyncStatusCtx {
  syncing: boolean;
  lastSyncAt: number | null;
  syncError: string | null;
  online: boolean;
  pendingQueueCount: number;
}

export interface ToastsCtx {
  toasts: Toast[];
}

export interface AppActionsCtx {
  setOnline: (v: boolean) => void;
  toast: (message: string, kind?: Toast['kind']) => void;
  dismissToast: (id: number) => void;
  /** كتابة قابلة للتأجيل: فورية أونلاين، مؤجلة أوفلاين وتُعاد تلقائيًا */
  submitOrQueue: (command: string, payload: Record<string, unknown>) => Promise<{ status: 'applied' | 'queued'; error?: string }>;
  flushOfflineQueue: () => Promise<void>;
  refresh: () => Promise<void>;
  signInWithGoogle: () => Promise<{ ok: boolean; error: string | null }>;
  completeProfile: (draft: ProfileDraft) => Promise<{ ok: boolean; error?: string }>;
  updateProfile: (patch: Partial<ProfileDraft>) => Promise<{ ok: boolean; error?: string }>;
  uploadAvatar: (uri: string) => Promise<string | null>;
  logout: () => Promise<void>;
  deleteMyAccount: (confirm: string) => Promise<{ ok: boolean; error?: string }>;
  markNotificationsRead: () => void;
}

export type AppCtx = AuthCtx & DbCtx & SyncStatusCtx & ToastsCtx & AppActionsCtx;

const AuthContext = createContext<AuthCtx | null>(null);
const DbContext = createContext<DbCtx | null>(null);
const SyncStatusContext = createContext<SyncStatusCtx | null>(null);
const ToastsContext = createContext<ToastsCtx | null>(null);
const AppActionsContext = createContext<AppActionsCtx | null>(null);

// ───────────────────────── كاش محلي ─────────────────────────
// الكاش مربوط بهوية المستخدم (owner) — على جهاز مشترك لا تُعرض بيانات
// مستخدم سابق لمستخدم لاحق ولو لثوانٍ قبل اكتمال المصادقة.

interface CacheEnvelope { owner: string | null; db: Db }

let cacheOwner: string | null = null;

async function readCache(expectedOwner: string | null): Promise<Db | null> {
  try {
    const raw = Platform.OS === 'web' && typeof localStorage !== 'undefined'
      ? localStorage.getItem(CACHE_KEY)
      : await AsyncStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const env = JSON.parse(raw) as CacheEnvelope;
    if (!env || typeof env !== 'object' || !env.db) return null;
    if (env.owner !== expectedOwner) return null;
    return env.db;
  } catch {
    return null;
  }
}

function persistCache(db: Db) {
  try {
    const raw = JSON.stringify({ owner: cacheOwner, db } satisfies CacheEnvelope);
    if (Platform.OS === 'web' && typeof localStorage !== 'undefined') localStorage.setItem(CACHE_KEY, raw);
    else void AsyncStorage.setItem(CACHE_KEY, raw);
  } catch {
    /* تجاوز حدود التخزين */
  }
}

let cacheWriteTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * PERF-41: دفعة أحداث Realtime لم تعد تستدعي JSON.stringify كامل قاعدة البيانات
 * في كل حدث — نحفظ أحدث نسخة بحد أقصى مرة كل 400ms. الكاش best-effort (الإقلاع
 * يسحب من الخادم)، فلا نفقد أكثر من أحدث تغييرات عند إغلاق فوري.
 * `immediate` للتغييرات الحساسة هويةً (تسجيل الخروج/الحذف) حتى لا يتسرب كاش
 * مستخدم سابق لمستخدم اللاحق.
 */
function writeCache(db: Db, immediate = false) {
  if (cacheWriteTimer) {
    clearTimeout(cacheWriteTimer);
    cacheWriteTimer = null;
  }
  if (immediate) {
    persistCache(db);
    return;
  }
  cacheWriteTimer = setTimeout(() => {
    cacheWriteTimer = null;
    persistCache(db);
  }, 400);
}

// ───────────────────────── المزوّد ─────────────────────────

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [db, setDb] = useState<Db>(() => emptyDb());
  const [identity, setIdentity] = useState<GoogleIdentity | null>(null);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [online, setOnlineState] = useState(true);
  const [pendingQueueCount, setPendingQueueCount] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastSeq = useRef(0);
  const refreshInFlight = useRef<Promise<void> | null>(null);
  const refreshQueued = useRef(false);
  const dbRef = useRef(db);
  dbRef.current = db;
  const onlineRef = useRef(online);
  onlineRef.current = online;
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const profileIdRef = useRef(profileId);
  profileIdRef.current = profileId;
  const syncMetaRef = useRef<{ lastSyncAt: number | null; syncError: string | null }>({ lastSyncAt: null, syncError: null });
  syncMetaRef.current = { lastSyncAt, syncError };

  const setOnline = useCallback((v: boolean) => {
    onlineRef.current = v;
    setOnlineState(v);
  }, []);

  const syncPendingQueueCount = useCallback(async () => {
    try {
      const cmds = await loadCommands();
      setPendingQueueCount(cmds.filter((c) => c.status === 'pending').length);
    } catch {
      /* ignore */
    }
  }, []);

  const toast = useCallback((message: string, kind: Toast['kind'] = 'info') => {
    toastSeq.current += 1;
    const id = toastSeq.current;
    setToasts((current) => [...current.slice(-2), { id, message, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3600);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((t) => t.filter((x) => x.id !== id));
  }, []);

  /** يقرأ القاعدة من السيرفر ويحدّث الحالة والكاش */
  const refresh = useCallback(async () => {
    if (!SUPABASE_ENABLED) return;
    // Realtime قد يرسل عدة أحداث للعملية الواحدة؛ كل المستهلكين ينتظرون نفس القراءة
    // بدل فتح عشرات طلبات متوازية وإظهار بيانات أقدم فوق الأحدث.
    if (refreshInFlight.current) {
      refreshQueued.current = true;
      return refreshInFlight.current;
    }
    const task = (async () => {
      setSyncing(true);
      try {
        const fresh = await fetchRemoteDb();
        // لا تُغلق الجلسات أو تغيّر الدفاتر من جهاز المستخدم. المهام المجدولة
        // وعمليات RPC الخادمية هي مصدر الحقيقة الوحيد لهذه الانتقالات.
        dbRef.current = fresh;
        setDb(fresh);
        writeCache(fresh);
        setLastSyncAt(Date.now());
        setSyncError(null);
        setOnline(true);
      } catch (error) {
        // فتات سياق: أغلب أعطال الواجهة تسبقها مزامنة فاشلة — نريدها في التقرير.
        addBreadcrumb('net', 'refresh failed: ' + (error as Error).message);
        setSyncError((error as Error).message);
        setOnline(false);
      } finally {
        setSyncing(false);
      }
    })();
    refreshInFlight.current = task;
    try {
      await task;
    } finally {
      refreshInFlight.current = null;
      if (refreshQueued.current) {
        refreshQueued.current = false;
        setTimeout(() => { void refresh(); }, 0);
      }
    }
  }, []);

  /**
   * يعيد تشغيل الأوامر المعلّقة (Offline write queue) عند عودة الاتصال.
   * كل أمر يُنفَّذ فعليًا عبر run_command الخادمية (تسجيل + تنفيذ ذرّي idempotent)
   * — الأمر لا يُعلَّم applied إلا بعد أن يطبّقه الخادم حقًا.
   */
  const flushInFlight = useRef(false);
  const flushOfflineQueue = useCallback(async () => {
    if (!SUPABASE_ENABLED || !identityRef.current || flushInFlight.current) return;
    flushInFlight.current = true;
    try {
      await pruneCommands();
      const pending = (await loadCommands())
        .filter((c) => c.status === 'pending')
        .sort((a, b) => a.deviceCreatedAt - b.deviceCreatedAt);
      setPendingQueueCount(pending.length);
      if (!pending.length) return;
      let appliedAny = false;
      for (const c of pending) {
        try {
          const result = await runCommandOnServer(c.id, c.command, c.payload, c.deviceCreatedAt);
          if (result.status === 'applied') {
            await markApplied(c.id);
            if (c.command !== 'mark_notifications_read') appliedAny = true;
          } else {
            // فشل عمل نهائي على الخادم (مثل انتهاء أهلية العذر) — لا إعادة عمياء.
            await markFailed(c.id, result.error ?? 'failed', true);
          }
        } catch (error) {
          // خطأ شبكة/جلسة: يبقى pending ويُعاد في الدورة القادمة (حتى MAX_ATTEMPTS).
          addBreadcrumb('net', 'offline command failed: ' + c.command);
          await markFailed(c.id, (error as Error).message);
        }
      }
      await syncPendingQueueCount();
      if (appliedAny) await refresh();
    } catch {
      // لا نكسر حلقة التزامن إن فشل الطابور
    } finally {
      flushInFlight.current = false;
    }
  }, [refresh, syncPendingQueueCount]);

  /**
   * كتابة قابلة للتأجيل: أونلاين تُنفَّذ فورًا عبر run_command، وأوفلاين تُسجَّل
   * محليًا وتُعاد تلقائيًا عند عودة الاتصال. ترجع 'applied' | 'queued'.
   */
  const submitOrQueue = useCallback(async (
    command: string,
    payload: Record<string, unknown>,
  ): Promise<{ status: 'applied' | 'queued'; error?: string }> => {
    const cmd = await pushOfflineCommand(command, payload);
    if (!onlineRef.current || !SUPABASE_ENABLED) {
      await syncPendingQueueCount();
      return { status: 'queued' };
    }
    try {
      const result = await runCommandOnServer(cmd.id, cmd.command, cmd.payload, cmd.deviceCreatedAt);
      if (result.status === 'applied') {
        await markApplied(cmd.id);
        await syncPendingQueueCount();
        if (cmd.command !== 'mark_notifications_read') {
          void refresh();
        }
        return { status: 'applied' };
      }
      await markFailed(cmd.id, result.error ?? 'failed', true);
      await syncPendingQueueCount();
      return { status: 'applied', error: result.error ?? 'failed' };
    } catch {
      // خطأ شبكة أثناء المحاولة الفورية → يتحول لأمر مؤجل بشفافية.
      setOnline(false);
      await syncPendingQueueCount();
      return { status: 'queued' };
    }
  }, [refresh, setOnline, syncPendingQueueCount]);

  /** يربط جلسة Supabase بالبروفايل المحلي */
  const applySession = useCallback(async (session: Session | null) => {
    const authUser: User | null = session?.user ?? null;
    if (!authUser) {
      cacheOwner = null;
      setIdentity(null);
      setProfileId(null);
      return;
    }
    cacheOwner = authUser.id;
    setAuthError(null);
    setLoading(true);
    try {
      const sb = getSupabase();
      // PERF: المزامنة الكاملة تبدأ متوازية مع استعلام البروفايل الخفيف، لكنها
      // لا تعترض الإقلاع — الشاشات تظهر من الكاش المحلي فور حسم الهوية.
      const bgSync = refresh().catch((err) => {
        addBreadcrumb('net', 'background refresh: ' + (err as Error).message);
      });
      const { data } = await sb.from('profiles').select('id, phone, full_name').eq('user_id', authUser.id).maybeSingle();
      setProfileId(data?.id ?? null);
      setIdentity(identityOf(authUser));
      // الدفء: بروفايل موجود في الكاش ⇒ المزامنة تكمل خلفيًا (افتتاحية سريعة).
      // الكاش بارد ⇒ ننتظر أول مزامنة حتى لا يومض مسار الزائر ثم ينقلب لشاشة المستخدم.
      const warm = Boolean(data?.id) && dbRef.current.profiles.some((p) => p.id === data?.id);
      if (!warm) await bgSync;
      void syncPendingQueueCount().catch(() => { /* عدّاد غير حرج */ });
    } finally {
      setLoading(false);
    }
  }, [refresh, syncPendingQueueCount]);

  // ── الإقلاع ──
  useEffect(() => {
    let isMounted = true;
    let unsubAuth: (() => void) | undefined;

    const boot = async () => {
      void syncPendingQueueCount();
      if (SUPABASE_ENABLED) {
        const sb = getSupabase();
        // اقرأ الكاش فقط بعد معرفة صاحب الجلسة الحالية — كاش مستخدم آخر يُتجاهل.
        try {
          const { data: { session: cachedSession } } = await sb.auth.getSession();
          cacheOwner = cachedSession?.user?.id ?? null;
          if (cacheOwner) {
            const cached = await readCache(cacheOwner);
            if (cached && isMounted) {
              dbRef.current = cached;
              setDb(cached);
            }
          }
        } catch { /* خطأ شبكة/تخزين — نبدأ فارغين */ }
        let lastAuthUserId: string | null | undefined;
        const { data: sub } = sb.auth.onAuthStateChange((event, s) => {
          if (!isMounted) return;
          // TOKEN_REFRESHED يصدر كل ساعة ولا يغيّر الهوية — كان يسبّب
          // إعادة تحميل كاملة لقاعدة البيانات بلا داعٍ في كل مرة.
          const nextId = s?.user?.id ?? null;
          if ((event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION') && nextId === lastAuthUserId) return;
          lastAuthUserId = nextId;
          // تطبيق الجلسة قد يرمي خطأ شبكة — التقطه هنا بدل unhandled rejection.
          void applySession(s).catch((err) => {
            addBreadcrumb('net', 'applySession failed: ' + (err as Error).message);
          });
        });
        unsubAuth = () => sub.subscription.unsubscribe();

        try {
          const { data: { session } } = await sb.auth.getSession();
          if (isMounted) {
            const nextId = session?.user?.id ?? null;
            if (nextId !== lastAuthUserId) {
              lastAuthUserId = nextId;
              await applySession(session);
            }
            // ويب: رجعنا من جوجل بلا جلسة؟ نظّف بارامترات الرجوع من الـ URL
            // وأظهر سبب الفشل — بدل إعادة المستخدم للأونبوردينج بصمت.
            if (Platform.OS === 'web') {
              const callback = await consumeWebAuthCallback();
              if (isMounted && callback.handled && !session) {
                setAuthError(callback.error ?? 'oauth-callback-failed');
              }
            }
          }
        } catch {
          // خطأ شبكة أثناء استرجاع الجلسة
        }
      }
      if (isMounted) setReady(true);
    };
    void boot();

    return () => {
      isMounted = false;
      unsubAuth?.();
    };
  }, [applySession, syncPendingQueueCount]);

  // ── اشتراك Realtime المقيّد بالمستخدم + إيقافه في الخلفية (DATA-35..40) ──
  useEffect(() => {
    if (!SUPABASE_ENABLED) return;
    let isMounted = true;
    let unsubRealtime: (() => void) | undefined;
    let fallbackTimer: ReturnType<typeof setTimeout> | undefined;

    const connectRealtime = () => {
      unsubRealtime?.();
      unsubRealtime = subscribeRealtime(
        (patch) => {
          if (!isMounted) return;
          const next = applyRealtimePatch(dbRef.current, patch);
          if (next) {
            dbRef.current = next;
            setDb(next);
            writeCache(next);
          } else {
            if (fallbackTimer) clearTimeout(fallbackTimer);
            fallbackTimer = setTimeout(() => { void refresh(); }, 150);
          }
        },
        {
          profileId,
          onReconnect: () => {
            if (isMounted) void refresh().then(() => flushOfflineQueue());
          },
        },
      );
    };

    connectRealtime();

    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        connectRealtime();
        if (profileId) {
          void flushOfflineQueue(); // يمسح الطابور ويعمل refresh فقط لو طبّق أوامر فعلًا.
          // PERF-42: لا نسحب 24 جدولًا عند كل عودة للمقدمة — Realtime يُمسك
          // التحديث أثناء المقدمة، والسحب الكامل يكون فقط إن كانت المزامنة
          // قديمة (> 60s) أو فشلت. (كان سبب «تحميل كل الكويريز في كل ريفريش».)
          const meta = syncMetaRef.current;
          const stale = meta.syncError !== null || meta.lastSyncAt === null || Date.now() - meta.lastSyncAt > 60_000;
          if (stale) void refresh();
        }
      } else if (state === 'background' || state === 'inactive') {
        unsubRealtime?.();
        unsubRealtime = undefined;
      }
    });

    return () => {
      isMounted = false;
      if (fallbackTimer) clearTimeout(fallbackTimer);
      unsubRealtime?.();
      sub.remove();
    };
  }, [profileId, refresh, flushOfflineQueue]);

  // ── تسجيل توكن الجهاز (Push) + استقبال الإشعارات بعد الدخول ──
  // محايد تمامًا على الويب/المحاكي: getDevicePushToken يعيد null فلا يحدث تسجيل.
  useEffect(() => {
    if (!profileId || !SUPABASE_ENABLED) return;
    let cancelled = false;
    void (async () => {
      const push = await getDevicePushToken();
      if (!push || cancelled) return;
      try {
        await registerPushToken(push.token, push.platform);
      } catch {
        // غير حرج — نستمر بدون إشعارات.
      }
    })();
    // إشعار وارد أو نقر عليه ⇒ نحدّث البيانات كي تعكس الواجهة الحدث فورًا.
    const unsubscribe = subscribeToPush({
      onReceived: () => { void refresh(); },
      onOpened: (e) => {
        void refresh();
        const type = String(e.data?.type ?? e.data?.kind ?? '');
        if (type) openNotificationRoute(type, dbRef.current.profiles.find((p) => p.id === profileId)?.role);
      },
    });
    return () => { cancelled = true; unsubscribe(); };
  }, [profileId, refresh]);

  // ── مراقبة الاتصال على الويب ──
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const up = () => { setOnline(true); void refresh().then(() => flushOfflineQueue()); };
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    setOnline(window.navigator?.onLine ?? true);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, [refresh, flushOfflineQueue]);

  // ── الدخول بجوجل ──
  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    const r = await sbSignInWithGoogle();
    if (r.ok && Platform.OS !== 'web') {
      const sb = getSupabase();
      const { data: { session } } = await sb.auth.getSession();
      await applySession(session);
    }
    return r;
  }, [applySession]);


  const uploadAvatar = useCallback(async (uri: string) => {
    const currentIdentity = identityRef.current;
    if (!currentIdentity) return null;
    const { url, error } = await sbUploadAvatar(currentIdentity.authUserId, uri);
    if (error) {
      toast(error, 'error');
      return null;
    }
    return url;
  }, [toast]);

  /** إنشاء البروفايل بعد الدخول بجوجل — رقم الموبايل مطلوب */
  const completeProfile = useCallback(async (draft: ProfileDraft) => {
    if (!identityRef.current) return { ok: false, error: 'no-session' };
    try {
      const result = await completeMyProfile(draft);
      profileIdRef.current = result.profile_id;
      setProfileId(result.profile_id);
      await refresh();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  }, [refresh]);

  /** تعديل البيانات الشخصية لاحقًا عبر RPC منفصلة عن صلاحيات الدور والحالة. */
  const updateProfile = useCallback(async (patch: Partial<ProfileDraft>) => {
    const currentProfileId = profileIdRef.current;
    if (!currentProfileId) return { ok: false, error: 'no-profile' };
    const current = dbRef.current.profiles.find((profile) => profile.id === currentProfileId);
    if (!current) return { ok: false, error: 'profile-not-loaded' };
    try {
      await updateMyProfile({
        fullName: patch.fullName ?? current.fullName,
        phone: patch.phone ?? current.phone,
        avatarUrl: patch.avatarUrl !== undefined ? patch.avatarUrl : (current.avatarUrl ?? null),
      });
      await refresh();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  }, [refresh]);

  const logout = useCallback(async () => {
    await sbSignOut();
    profileIdRef.current = null;
    identityRef.current = null;
    setProfileId(null);
    setIdentity(null);
    cacheOwner = null;
    dbRef.current = emptyDb();
    setDb(emptyDb());
    writeCache(emptyDb(), true);
    // لا تتسرب أوامر مؤجلة من مستخدم لمستخدم آخر على نفس الجهاز.
    await clearCommands();
    setPendingQueueCount(0);
  }, []);

  /** حذف الحساب على الخادم ثم إنهاء الجلسة محليًا. */
  const deleteAccount = useCallback(async (confirm: string): Promise<{ ok: boolean; error?: string }> => {
    if (!identityRef.current) return { ok: false, error: 'no-session' };
    try {
      await deleteMyAccount(confirm);
      // Auth row removed server-side -> session is invalidated.
      profileIdRef.current = null;
      identityRef.current = null;
      setProfileId(null);
      setIdentity(null);
      cacheOwner = null;
      dbRef.current = emptyDb();
      setDb(emptyDb());
      writeCache(emptyDb(), true);
      await clearCommands();
      setPendingQueueCount(0);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  }, []);

  const unreadCount = useMemo(() => {
    if (!profileId) return 0;
    return db.notifications.filter((n) => n.userId === profileId && !n.read).length;
  }, [db.notifications, profileId]);

  const markNotificationsRead = useCallback(() => {
    const currentProfileId = profileIdRef.current;
    if (!currentProfileId) return;
    const hasUnread = dbRef.current.notifications.some((n) => n.userId === currentProfileId && !n.read);
    if (!hasUnread) return;
    // تحديث متفائل محلي، والكتابة الفعلية عبر RPC خادمية (0014) لأن upsert
    // المباشر على notifications ترفضه RLS. أوفلاين: يدخل الطابور ويُعاد تلقائيًا.
    // PERF-41: نسخة سطحية بدل deepClone كامل القاعدة — نوّد جدول الإشعارات فقط
    // (والصفوف المقروءة أصلًا تبقى بمراجعها القديمة بلا عمل سالب).
    const current = dbRef.current;
    const next = {
      ...current,
      notifications: current.notifications.map((n) =>
        n.userId === currentProfileId && !n.read ? { ...n, read: true } : n),
    };
    dbRef.current = next;
    setDb(next);
    writeCache(next);
    if (SUPABASE_ENABLED) void submitOrQueue('mark_notifications_read', {});
  }, [submitOrQueue]);

  const user = useMemo(
    () => db.profiles.find((p) => p.id === profileId) ?? null,
    [db.profiles, profileId],
  );

  const needsProfile = !loading && Boolean(identity) && (!user || (user.status !== 'disabled' && !user.phone));

  const authValue = useMemo<AuthCtx>(() => ({
    ready, configured: SUPABASE_ENABLED, user, identity, needsProfile, authError, loading,
  }), [ready, user, identity, needsProfile, authError, loading]);

  const dbValue = useMemo<DbCtx>(() => ({
    db, unreadCount,
  }), [db, unreadCount]);

  const syncValue = useMemo<SyncStatusCtx>(() => ({
    syncing, lastSyncAt, syncError, online, pendingQueueCount,
  }), [syncing, lastSyncAt, syncError, online, pendingQueueCount]);

  const toastsValue = useMemo<ToastsCtx>(() => ({
    toasts,
  }), [toasts]);

  const actionsValue = useMemo<AppActionsCtx>(() => ({
    setOnline, toast, dismissToast, submitOrQueue, flushOfflineQueue, refresh,
    signInWithGoogle, completeProfile, updateProfile, uploadAvatar, logout,
    deleteMyAccount: deleteAccount, markNotificationsRead,
  }), [
    setOnline, toast, dismissToast, submitOrQueue, flushOfflineQueue, refresh,
    signInWithGoogle, completeProfile, updateProfile, uploadAvatar, logout,
    deleteAccount, markNotificationsRead,
  ]);

  return (
    <AppActionsContext.Provider value={actionsValue}>
      <AuthContext.Provider value={authValue}>
        <DbContext.Provider value={dbValue}>
          <SyncStatusContext.Provider value={syncValue}>
            <ToastsContext.Provider value={toastsValue}>
              {children}
            </ToastsContext.Provider>
          </SyncStatusContext.Provider>
        </DbContext.Provider>
      </AuthContext.Provider>
    </AppActionsContext.Provider>
  );
}

export function useAuth(): AuthCtx {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside provider');
  return ctx;
}

export function useDb(): DbCtx {
  const ctx = useContext(DbContext);
  if (!ctx) throw new Error('useDb outside provider');
  return ctx;
}

export function useSyncStatus(): SyncStatusCtx {
  const ctx = useContext(SyncStatusContext);
  if (!ctx) throw new Error('useSyncStatus outside provider');
  return ctx;
}

export function useToasts(): ToastsCtx {
  const ctx = useContext(ToastsContext);
  if (!ctx) throw new Error('useToasts outside provider');
  return ctx;
}

export function useAppActions(): AppActionsCtx {
  const ctx = useContext(AppActionsContext);
  if (!ctx) throw new Error('useAppActions outside provider');
  return ctx;
}

export function useApp(): AppCtx {
  const auth = useAuth();
  const dbCtx = useDb();
  const sync = useSyncStatus();
  const toastsCtx = useToasts();
  const actions = useAppActions();
  return useMemo<AppCtx>(
    () => ({ ...auth, ...dbCtx, ...sync, ...toastsCtx, ...actions }),
    [auth, dbCtx, sync, toastsCtx, actions],
  );
}
