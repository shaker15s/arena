/**
 * scripts/scoped-refresh.test.ts — اختبارات التحديث الجزئي لمجموعات الجداول + قياس قبل/بعد.
 *
 * يتحقق من:
 *   1. fetchTableGroups يجلب فقط الجداول المطلوبة ويحافظ على مراجع الجداول غير المتأثرة في Db.
 *   2. منع select('*') بالكامل وحجب qr_seed عن كل استعلامات sessions.
 *   3. تصفية جداول الإدارة عند الإقلاع البارد للطالب والمدرّب.
 *   4. خرائط الأوامر وRealtime وإشعارات الدفع (لا مزامنة كاملة للعمليات الروتينية).
 *   5. حارس انحدار ساكن يمنع عودة refresh() غير المقيّد في شاشات الكتابة أو getToday/getMyCourses المهملة.
 *   6. قياس قبل/بعد (عدد الطلبات، حجم الحمولة بالبايت، الزمن بالمللي ثانية).
 */
import * as fs from 'fs';
import * as path from 'path';
import Module from 'module';
import type { Db } from '../src/data/types';

// منع تحميل react-native/expo عبر supabase.ts داخل بيئة Node الاختبارية
const origLoad = (Module as any)._load;
(Module as any)._load = function (request: string, parent: any, isMain: boolean) {
  if (request === './supabase' && parent?.filename?.endsWith(`data${path.sep}remote.js`)) {
    return {
      getSupabase: () => {
        throw new Error('Test must pass instrumented client — live Supabase should not be called');
      },
    };
  }
  return origLoad.call(this, request, parent, isMain);
};

// eslint-disable-next-line @typescript-eslint/no-var-requires
const remote: typeof import('../src/data/remote') = require('../src/data/remote');
const {
  ALL_TABLE_GROUPS,
  emptyDb,
  fetchRemoteDb,
  fetchTableGroups,
  groupsForCommand,
  groupsForNotificationType,
  groupsForRealtimeTable,
  mergeDbPatch,
  TABLE_COLUMNS,
  tableGroupsForRole,
} = remote;

let passed = 0;
let failed = 0;

function assert(cond: boolean, label: string, detail?: string) {
  if (cond) {
    console.log(`  ✅ ${label}`);
    passed++;
  } else {
    console.error(`  ❌ ${label}${detail ? ` — ${detail}` : ''}`);
    failed++;
  }
}

interface RecordedCall {
  kind: 'table' | 'rpc';
  name: string;
  columns?: string;
  bytes: number;
}

/**
 * عميل Supabase مُقاس يسجّل كل طلب PostgREST/RPC وحجم الحمولة المرجَعة.
 * يعيد صفوفًا واقعية صغيرة لكل جدول لمحاكاة الاستجابة بدقة.
 */
function createInstrumentedClient(rowScale = 1) {
  const calls: RecordedCall[] = [];
  const nowIso = new Date().toISOString();

  const makeRows = (name: string): any[] => {
    const repeat = <T>(n: number, fn: (i: number) => T): T[] =>
      Array.from({ length: Math.max(1, n * rowScale) }, (_, i) => fn(i));

    switch (name) {
      case 'list_visible_profiles':
        return repeat(15, (i) => ({
          id: `p_${i}`, user_id: `au_${i}`, full_name: `طالب ${i}`, email: `u${i}@example.com`,
          phone: `010000000${i}`, role: i === 0 ? 'admin' : 'student', branch_id: 'br_1',
          avatar_url: null, avatar_color: '#007AFF', gender: 'm', status: 'active', joined_at: nowIso,
        }));
      case 'get_batch_stats':
        return repeat(4, (i) => ({ batch_id: `ba_${i}`, enrolled_count: 18, waitlist_count: 2 }));
      case 'branches':
        return [{ id: 'br_1', name: 'القاهرة', governorate: 'القاهرة', address: 'وسط البلد', supervisor_id: 'p_0' }];
      case 'committees':
        return [{ id: 'cm_1', branch_id: 'br_1', name: 'التقنية' }];
      case 'gamification_rules':
        return [{ key: 'attendance.present_points', value: { value: 20 }, updated_by: null, updated_at: nowIso }];
      case 'courses':
        return repeat(4, (i) => ({
          id: `c_${i}`, owner_id: 'p_0', committee_id: 'cm_1', title: `كورس ${i}`, field: 'برمجة',
          description: 'وصف الكورس التدريبي', topics: ['مقدمة', 'تطبيق'], sessions_count: 8,
          status: 'published', color: '#007AFF',
        }));
      case 'batches':
        return repeat(4, (i) => ({
          id: `ba_${i}`, course_id: `c_${i}`, branch_id: 'br_1', instructor_id: 'p_0', capacity: 30,
          schedule: { days: [0, 2], time: '18:00', durationMin: 120 }, start_date: nowIso,
          room: 'قاعة 1', status: 'active', join_code: `JOIN0${i}`, geofence_enabled: false,
          latitude: null, longitude: null, radius_m: 100,
        }));
      case 'enrollments':
        return repeat(20, (i) => ({ user_id: `p_${i}`, batch_id: 'ba_0', status: 'active', joined_at: nowIso }));
      case 'sessions':
        return repeat(8, (i) => ({
          id: `s_${i}`, batch_id: 'ba_0', module_id: null, seq: i + 1, title: `محاضرة ${i + 1}`,
          starts_at: nowIso, duration_min: 120, status: i === 0 ? 'live' : 'scheduled',
          started_at: i === 0 ? nowIso : null, closed_at: null, report: null, created_at: nowIso,
        }));
      case 'attendance':
        return repeat(40, (i) => ({
          session_id: `s_${i % 8}`, user_id: `p_${i % 15}`, status: 'present',
          checked_in_at: nowIso, method: 'qr', note: null,
        }));
      case 'point_events':
        return repeat(40, (i) => ({
          id: `pe_${i}`, user_id: `p_${i % 15}`, points: 20, reason_code: 'attendance.present',
          ref_type: 'session', ref_id: 's_0', awarded_by: null, idempotency_key: `ik_${i}`, created_at: nowIso,
        }));
      case 'streak_weeks':
        return repeat(15, (i) => ({
          user_id: `p_${i}`, week_start: nowIso, status: 'kept', sessions_total: 2, sessions_honored: 2, freeze_used: false,
        }));
      case 'gamification':
        return repeat(15, (i) => ({
          user_id: `p_${i}`, current_streak_weeks: 3, longest_streak_weeks: 5, freezes_held: 1, league_tier: 'silver',
        }));
      case 'badges':
        return repeat(12, (i) => ({
          code: `b_${i}`, name_ar: `شارة ${i}`, name_en: `Badge ${i}`, desc_ar: 'وصف', desc_en: 'Desc',
          rarity: 'common', icon: 'ribbon', active: true, target: 3, metric: 'attendance',
        }));
      case 'user_badges':
        return repeat(10, (i) => ({ user_id: `p_${i}`, badge_code: 'b_0', awarded_at: nowIso }));
      case 'league_weeks':
        return repeat(15, (i) => ({
          user_id: `p_${i}`, week_start: nowIso, tier: 'silver', xp_week: 120, final_rank: i + 1, outcome: 'stayed',
        }));
      case 'certificates':
        return repeat(6, (i) => ({
          id: `cert_${i}`, user_id: `p_${i}`, batch_id: 'ba_0', serial: `MSR-2026-000${i}`,
          issued_at: nowIso, status: 'active', revoked_at: null, revoked_by: null, revoke_reason: null,
          reissued_at: null, reissued_by: null, reissue_count: 0,
        }));
      case 'excuses':
        return repeat(6, (i) => ({
          id: `ex_${i}`, user_id: `p_${i}`, session_id: 's_0', reason: 'ظرف صحي',
          attachment_url: null, status: 'pending', note: null, reviewed_by: null, created_at: nowIso,
        }));
      case 'course_ratings':
        return repeat(8, (i) => ({ user_id: `p_${i}`, course_id: 'c_0', stars: 5, comment: 'ممتاز', created_at: nowIso }));
      case 'course_modules':
        return repeat(4, (i) => ({ id: `m_${i}`, course_id: 'c_0', title: `وحدة ${i}`, seq: i + 1, created_at: nowIso }));
      case 'session_content':
        return repeat(4, (i) => ({
          session_id: `s_${i}`, objectives: ['هدف 1'], topics: ['محور 1'], summary: 'ملخص', resources: [], updated_at: nowIso,
        }));
      case 'session_feedback':
        return repeat(6, (i) => ({
          id: `fb_${i}`, session_id: 's_0', user_id: `p_${i}`, understanding: 5, pace: 4, clarity: 5,
          sentiment: 'clear', comment: '', praise_instructor: true, topics_ok: [], topics_hard: [],
          created_at: nowIso, updated_at: nowIso,
        }));
      case 'course_reports':
        return repeat(3, (i) => ({
          id: `cr_${i}`, course_id: 'c_0', batch_id: 'ba_0', author_id: 'p_0', title: `تقرير ${i}`,
          summary: 'ملخص', achievements: 'إنجازات', challenges: '', recommendations: '',
          published: true, published_at: nowIso, created_at: nowIso, updated_at: nowIso,
        }));
      case 'audit_log':
        return repeat(25, (i) => ({
          id: `au_${i}`, actor_id: 'p_0', action: 'session.start', target: 's_0', payload: { seq: i }, created_at: nowIso,
        }));
      case 'kudos_quotas':
        return repeat(5, (i) => ({ instructor_id: `p_${i}`, month: '2026-12', spent: 40 }));
      case 'notifications':
        return repeat(10, (i) => ({
          id: `n_${i}`, user_id: 'p_1', title: `تنبيه ${i}`, body: 'محتوى التنبيه',
          type: 'session', read: false, created_at: nowIso,
        }));
      case 'private_notes':
        return repeat(8, (i) => ({
          id: `pn_${i}`, instructor_id: 'p_0', user_id: `p_${i + 1}`, note: 'ملاحظة متابعة', updated_at: nowIso,
        }));
      case 'course_roles':
        return repeat(4, (i) => ({
          id: `role_${i}`, course_id: 'c_0', user_id: `p_${i}`, role: 'organizer', created_at: nowIso,
        }));
      default:
        return [];
    }
  };

  const client = {
    from(table: string) {
      let selectedCols = '';
      const builder: any = {
        select(cols: string) { selectedCols = cols; return builder; },
        order() { return builder; },
        gte() { return builder; },
        lte() { return builder; },
        eq() { return builder; },
        range() { return execute(); },
        limit() { return execute(); },
      };
      const execute = async () => {
        const rows = makeRows(table);
        const bytes = Buffer.byteLength(JSON.stringify(rows), 'utf8');
        calls.push({ kind: 'table', name: table, columns: selectedCols, bytes });
        return { data: rows, error: null };
      };
      return builder;
    },
    async rpc(fn: string) {
      const rows = makeRows(fn);
      const bytes = Buffer.byteLength(JSON.stringify(rows), 'utf8');
      calls.push({ kind: 'rpc', name: fn, bytes });
      return { data: rows, error: null };
    },
  };

  return { client, calls };
}

async function main() {
  console.log('═══════════════════════════════════════════════════════════════');
  console.log('  مسار 3.2 — اختبارات التحديث المحدّد لمجموعات الجداول');
  console.log('═══════════════════════════════════════════════════════════════\n');

  // 1) Scoped fetch + immutability
  console.log('1) التحقق من التحديث الجزئي والحفاظ على مراجع الجداول غير المتأثرة:');
  const baseDb: Db = emptyDb();

  {
    const { client, calls } = createInstrumentedClient();
    const patch = await fetchTableGroups(['profiles'], { client });
    const nextDb = mergeDbPatch(baseDb, patch);
    assert(calls.length === 1 && calls[0].name === 'list_visible_profiles', 'fetchTableGroups(["profiles"]) issues exactly 1 RPC (list_visible_profiles)', `got ${calls.length}: ${calls.map((c) => c.name).join(',')}`);
    assert(nextDb.profiles !== baseDb.profiles && nextDb.profiles.length > 0, 'profiles array updated with fetched rows');
    assert(nextDb.sessions === baseDb.sessions && nextDb.attendance === baseDb.attendance && nextDb.courses === baseDb.courses && nextDb.excuses === baseDb.excuses, 'untouched Db table references are preserved (===)');
  }

  {
    const { client, calls } = createInstrumentedClient();
    const patch = await fetchTableGroups(['sessions', 'attendance'], { client });
    const nextDb = mergeDbPatch(baseDb, patch);
    assert(calls.length === 3, 'fetchTableGroups(["sessions", "attendance"]) issues exactly 3 queries (windowed + live sessions + attendance)', `got ${calls.length}`);
    assert(calls.every((c) => c.name === 'sessions' || c.name === 'attendance'), 'no unrelated tables queried for ["sessions", "attendance"]');
    assert(nextDb.sessions !== baseDb.sessions && nextDb.attendance !== baseDb.attendance, 'sessions and attendance updated');
    assert(nextDb.profiles === baseDb.profiles && nextDb.batches === baseDb.batches && nextDb.notifications === baseDb.notifications, 'untouched tables keep identical references');
    assert(nextDb.sessions.every((s) => s.qrSeed === undefined), 'qrSeed remains undefined on all fetched sessions');
  }

  {
    const { client, calls } = createInstrumentedClient();
    const patch = await fetchTableGroups([], { client });
    assert(calls.length === 0 && Object.keys(patch).length === 0, 'fetchTableGroups([]) issues 0 queries');
  }

  // 2) Zero select('*') and qr_seed exclusion
  console.log('\n2) التحقق من منع select("*") وحجب qr_seed:');
  {
    const { client, calls } = createInstrumentedClient();
    await fetchRemoteDb({ role: 'admin', client });
    const tableCalls = calls.filter((c) => c.kind === 'table');
    const starCalls = tableCalls.filter((c) => !c.columns || c.columns.includes('*'));
    const qrCalls = tableCalls.filter((c) => c.columns?.includes('qr_seed'));
    assert(starCalls.length === 0, `0 select("*") calls across all ${tableCalls.length} table queries`, starCalls.map((c) => c.name).join(','));
    assert(qrCalls.length === 0, 'qr_seed is excluded from every query column list');
    assert(!TABLE_COLUMNS.sessions.includes('qr_seed'), 'TABLE_COLUMNS.sessions excludes qr_seed');
  }

  // 3) Role-aware cold startup
  console.log('\n3) التحقق من المزامنة المقيّدة بالدور عند الإقلاع البارد:');
  {
    const studentMock = createInstrumentedClient();
    await fetchRemoteDb({ role: 'student', client: studentMock.client });
    const studentTables = new Set(studentMock.calls.map((c) => c.name));
    assert(!studentTables.has('audit_log') && !studentTables.has('private_notes') && !studentTables.has('kudos_quotas'),
      'student cold start omits audit_log, private_notes, and kudos_quotas');
    assert(tableGroupsForRole('student').indexOf('admin') === -1, 'tableGroupsForRole("student") omits admin group');

    const volMock = createInstrumentedClient();
    await fetchRemoteDb({ role: 'volunteer', client: volMock.client });
    const volTables = new Set(volMock.calls.map((c) => c.name));
    assert(!volTables.has('audit_log') && volTables.has('private_notes') && volTables.has('kudos_quotas'),
      'volunteer cold start omits audit_log while keeping private_notes and kudos_quotas');

    const adminMock = createInstrumentedClient();
    await fetchRemoteDb({ role: 'admin', client: adminMock.client });
    const adminTables = new Set(adminMock.calls.map((c) => c.name));
    assert(adminTables.has('audit_log') && adminTables.has('private_notes') && adminTables.has('kudos_quotas') && adminMock.calls.length === 29,
      'admin cold start fetches all 29 endpoints including admin tables', `got ${adminMock.calls.length}`);
  }

  // 4) Regression tests: routine commands & push notifications must NOT trigger full 28-table sync
  console.log('\n4) اختبارات الانحدار للعمليات الروتينية والإشعارات وRealtime:');
  {
    const excuseGroups = groupsForCommand('submit_excuse');
    assert(excuseGroups.length === 1 && excuseGroups[0] === 'excuses', 'submit_excuse maps to ["excuses"] only');

    const fbGroups = groupsForCommand('submit_session_feedback');
    assert(fbGroups.length === 2 && fbGroups.includes('feedback') && fbGroups.includes('points'), 'submit_session_feedback maps to ["feedback", "points"]');

    const ratingGroups = groupsForCommand('submit_course_rating');
    assert(ratingGroups.length === 2 && ratingGroups.includes('feedback') && ratingGroups.includes('points'), 'submit_course_rating maps to ["feedback", "points"]');

    const readGroups = groupsForCommand('mark_notifications_read');
    assert(readGroups.length === 0, 'mark_notifications_read triggers 0 refreshes');

    const sessionPush = groupsForNotificationType('session');
    assert(sessionPush.length === 2 && sessionPush.includes('notifications') && sessionPush.includes('sessions'), 'session push maps to ["notifications", "sessions"]');

    const excusePush = groupsForNotificationType('excuse');
    assert(excusePush.length === 2 && excusePush.includes('notifications') && excusePush.includes('excuses'), 'excuse push maps to ["notifications", "excuses"]');

    const broadcastPush = groupsForNotificationType('broadcast');
    assert(broadcastPush.length === 1 && broadcastPush[0] === 'notifications', 'broadcast push maps to ["notifications"]');

    const rtAtt = groupsForRealtimeTable('attendance');
    assert(rtAtt.length === 1 && rtAtt[0] === 'attendance', 'realtime fallback for attendance maps to ["attendance"]');

    // Ensure none of the routine mappings equal ALL_TABLE_GROUPS
    assert(excuseGroups.length < ALL_TABLE_GROUPS.length && fbGroups.length < ALL_TABLE_GROUPS.length && sessionPush.length < ALL_TABLE_GROUPS.length,
      'routine mutations never trigger full 13-group / 28-table sync');
  }

  // 5) Static regression guard across src/features/
  console.log('\n5) حارس الانحدار الساكن لملفات الشاشات:');
  {
    const root = path.resolve(__dirname, '..', '..');
    // Support running both from repo root (ts-node) and from .test-build/scripts/
    const repoRoot = fs.existsSync(path.join(root, 'src', 'features')) ? root : path.resolve(__dirname, '..');

    const todaySrc = fs.readFileSync(path.join(repoRoot, 'src/features/today/TodayScreen.tsx'), 'utf8');
    assert(!todaySrc.includes('getToday(') && !todaySrc.includes('getMyCourses('),
      'TodayScreen.tsx has zero discarded getToday()/getMyCourses() calls');

    const scopedFeatureFiles = [
      'src/features/today/TodayScreen.tsx',
      'src/features/attendance/ScannerScreen.tsx',
      'src/features/volunteer/LiveSessionScreen.tsx',
      'src/features/volunteer/VolunteerScreens.tsx',
      'src/features/explore/ExploreScreens.tsx',
      'src/features/excuses/ExcusesScreens.tsx',
      'src/features/disputes/DisputesScreen.tsx',
      'src/features/journey/JourneyScreens.tsx',
      'src/features/certificates/CertificatesScreens.tsx',
      'src/features/courses/JoinBatchScreen.tsx',
      'src/features/courses/CourseManagementScreen.tsx',
      'src/features/courses/management/CourseManagementSheets.tsx',
      'src/features/courses/management/CourseBuildTab.tsx',
      'src/features/courses/management/CourseReportTab.tsx',
      'src/features/gamification/GamificationScreens.tsx',
      'src/features/notifications/NotificationsScreen.tsx',
      'src/features/notifications/RequestsScreen.tsx',
      'src/features/org/UsersScreen.tsx',
      'src/features/org/OrgManagerScreen.tsx',
      'src/features/org/CoursesScreen.tsx',
      'src/features/org/BatchFormSheet.tsx',
      'src/features/org/WizardScreen.tsx',
      'src/features/org/DashboardScreen.tsx',
      'src/features/org/HubScreens.tsx',
    ];
    const offending: string[] = [];
    for (const rel of scopedFeatureFiles) {
      const content = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
      // Strip single-line and block comments before checking executable refresh() calls
      const codeOnly = content.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      if (/\brefresh\(\s*\)/.test(codeOnly)) {
        offending.push(rel);
      }
    }
    assert(offending.length === 0, `0 unscoped refresh() calls across ${scopedFeatureFiles.length} feature screen files`, offending.join(', '));
  }

  // 6) Before-and-after instrumentation benchmark
  console.log('\n6) قياس قبل وبعد (Before vs After Instrumentation Benchmark):');
  {
    const measure = async (fn: (client: any) => Promise<unknown>) => {
      const { client, calls } = createInstrumentedClient(5);
      const t0 = performance.now();
      await fn(client);
      const ms = performance.now() - t0;
      const bytes = calls.reduce((acc, c) => acc + c.bytes, 0);
      return { requests: calls.length, bytes, ms };
    };

    const baselineFull = await measure((c) => fetchRemoteDb({ role: 'admin', client: c }));
    const studentColdStart = await measure((c) => fetchRemoteDb({ role: 'student', client: c }));
    const liveCheckIn = await measure((c) => fetchTableGroups(['attendance', 'points'], { client: c }));
    const profileUpdate = await measure((c) => fetchTableGroups(['profiles'], { client: c }));
    const excuseSubmit = await measure((c) => fetchTableGroups(groupsForCommand('submit_excuse'), { client: c }));
    const pushOpenSession = await measure((c) => fetchTableGroups(groupsForNotificationType('session'), { client: c }));

    const rows = [
      { workflow: 'Cold start (student)', before: baselineFull, after: studentColdStart },
      { workflow: 'Live check-in', before: baselineFull, after: liveCheckIn },
      { workflow: 'Profile update', before: baselineFull, after: profileUpdate },
      { workflow: 'Excuse submission', before: baselineFull, after: excuseSubmit },
      { workflow: 'Push open (session)', before: baselineFull, after: pushOpenSession },
    ];

    for (const r of rows) {
      const reqDrop = (((r.before.requests - r.after.requests) / r.before.requests) * 100).toFixed(1);
      const byteDrop = (((r.before.bytes - r.after.bytes) / r.before.bytes) * 100).toFixed(1);
      console.log(
        `   • ${r.workflow.padEnd(22)} | reqs: ${String(r.before.requests).padStart(2)} → ${String(r.after.requests).padStart(2)} (-${reqDrop}%) | ` +
        `bytes: ${r.before.bytes} → ${r.after.bytes} (-${byteDrop}%) | time: ${r.before.ms.toFixed(2)}ms → ${r.after.ms.toFixed(2)}ms`,
      );
    }

    assert(liveCheckIn.requests <= 3 && liveCheckIn.requests / baselineFull.requests < 0.2,
      'Live check-in cuts HTTP requests by >80% and issues <= 3 queries');
    assert(profileUpdate.requests === 1 && profileUpdate.requests / baselineFull.requests < 0.2,
      'Profile update cuts HTTP requests by >80% and issues 1 query');
    assert(excuseSubmit.requests === 1 && excuseSubmit.requests / baselineFull.requests < 0.2,
      'Excuse submission cuts HTTP requests by >80% and issues 1 query');
    assert(pushOpenSession.requests <= 3 && pushOpenSession.requests / baselineFull.requests < 0.2,
      'Push notification open cuts HTTP requests by >80% and issues <= 3 queries');
  }

  console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
