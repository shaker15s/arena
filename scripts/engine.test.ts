// scripts/engine.test.ts — اختبارات سلوكية لقلب مسار (المحاكي = مرآة عقود RPC)
// npx tsc -p tsconfig.test.json && node .test-build/scripts/engine.test.js
import {
  attendanceOf, backupCodeOf, balanceOf, currentQrToken, evaluateBadges, evaluateStreakWeek,
  fullDayCompleted, feedbackOf, gamifOf, isBatchComplete, issuanceTable, lectureReportFor,
  lookupCertificate, pendingFeedbackFor, qrSlotOf, rpcAwardKudos, rpcCheckIn, rpcCloseSession,
  rpcIssueCertificates, rpcManualMark, rpcReissueCertificate, rpcReviewExcuse, rpcRevokeCertificate,
  rpcStartSession, rpcSubmitExcuse, rpcSubmitSessionFeedback, rpcUpdateRule, settlePreviousMonthBonus, simulateWeekClose,
  streakSnapshot, courseOutline, sessionsOfBatch, courseFeedback, courseReportSummary,
  badgeProgressDetail, nearestBadge, badgeBoard, dashboardStats,
} from '../src/data/engine';
import {
  agendaFor, nextAgendaItem, todayAgenda, daySummary,
} from '../src/data/agenda';
import { buildSeedDb, IDS } from './fixtures/seed';
import { RULE_DEFS } from '../src/data/rules';
import {
  weekStartOf, relativeDayLabel, startsIn, dayTimeLabel, formatDuration,
} from '../src/shared/format';
import { qrSignature } from '../src/shared/sha256';

let passed = 0, failed = 0;
function ok(cond: boolean, name: string, extra?: unknown) {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; console.log(`  ❌ ${name}`, extra !== undefined ? JSON.stringify(extra) : ''); }
}

const MIN = 60_000;

(() => {
  // ساعة مثبّتة: 30 سبتمبر 2026 — 18:00 بتوقيت القاهرة (16:00 UTC). تُثبّت كل مواعيد
  // البذور داخل شهر واحد وتجعل تسوية «الشهر الماضي» (أكتوبر) حتمية — بلاها كانت
  // نتيجة البونص تتغيّر حسب يوم تشغيل الاختبار (نجاح 30 سبتمبر → فشل 1 أكتوبر).
  const realNow = Date.now;
  Date.now = () => Date.UTC(2026, 8, 30, 16, 0, 0);

  // ═ 0) بذور واقعية ═
  console.log('\n═ إعداد ═');
  const db = buildSeedDb();
  ok(db.profiles.length >= 20, 'seed: ملفات شخصية ≥ 20', db.profiles.length);
  ok(db.rules.length >= 10, 'seed: قواعد اللعبة', db.rules.length);
  const live0 = db.sessions.find((s) => s.status === 'live')!;
  ok(!!live0, 'seed: جلسة حية جاهزة', live0.id);

  // ═ 1) الحضور: QR دوّار ضد التحايل ═
  console.log('\n═ 1) الحضور ═');
  const balOmar0 = balanceOf(db, IDS.omar);
  let token = currentQrToken(live0, Date.now());
  const invalid = rpcCheckIn(db, IDS.omar, 'masar-bogus');
  ok(invalid.kind === 'invalid', 'توكن مزيّف ← invalid', invalid.kind);
  const p1 = rpcCheckIn(db, IDS.omar, token);
  ok(p1.kind === 'ok' && p1.status === 'present' && p1.points === 10, 'حضور مبكر (4د) = 10 نقاط', p1.kind);
  ok(balanceOf(db, IDS.omar) === balOmar0 + 10, 'الرصيد انضاف للدفتر مرة واحدة');
  const dup = rpcCheckIn(db, IDS.omar, currentQrToken(live0, Date.now()));
  ok(dup.kind === 'already', 'ضغطة مكررة ← already، صفر نقاط إضافية', dup.kind);
  ok(balanceOf(db, IDS.omar) === balOmar0 + 10, 'الدفتر لا يتكرر');

  // توكن منتهي الصلاحية (سلوت قديم) ← expired
  const slot = Math.max(1, qrSlotOf(live0, Date.now()) - 3);
  const oldHash = qrSignature(live0.qrSeed ?? '', live0.id, slot);
  const expired = rpcCheckIn(db, 'u_zyad', `MSRQ:${live0.id}:${slot}:${oldHash}`);
  ok(expired.kind === 'expired', 'توكن قديم ← expired (ضد screenshot)', expired.kind);

  // متأخر: غلق النافذة بإرجاع بداية الجلسة 20 دقيقة
  live0.startedAt = live0.startsAt = Date.now() - 20 * MIN;
  const late = rpcCheckIn(db, 'u_zyad', currentQrToken(live0, Date.now()));
  ok(late.kind === 'ok' && late.status === 'late' && late.points === 7, 'تأخير 20د = متأخر 7 نقاط', late.kind);

  // قطع صلب 30 دقيقة
  live0.startedAt = live0.startsAt = Date.now() - 45 * MIN;
  const hard = rpcCheckIn(db, 'u_adam', currentQrToken(live0, Date.now()));
  ok(hard.kind === 'too_late', 'بعد 30د ← too_late', hard.kind);

  // الكود الاحتياطي 6 أرقام
  live0.startedAt = live0.startsAt = Date.now() - 2 * MIN;
  const bcode = backupCodeOf(live0);
  ok(/^\d{6}$/.test(bcode), 'كود احتياطي 6 أرقام', bcode);
  const viaCode = rpcCheckIn(db, 'u_adam', bcode);
  ok(viaCode.kind === 'ok' && viaCode.status === 'present', 'الكود الاحتياطي يسجل حضورًا', viaCode.kind);
  ok(attendanceOf(db, live0.id, 'u_adam')?.method === 'code', 'وسيلة التسجيل = code');

  // غير منضم للمجموعة
  const outsider = rpcCheckIn(db, IDS.admin, currentQrToken(live0, Date.now()));
  ok(outsider.kind === 'not_enrolled', 'غير المنضم ← not_enrolled', outsider.kind);

  // غيوفنس اختياري (0021): يطبَّق فقط على المجموعات المفعّلة
  const gfBatch = db.batches.find((b) => b.id === live0.batchId)!;
  gfBatch.geofenceEnabled = true; gfBatch.latitude = 30.0444; gfBatch.longitude = 31.2357; gfBatch.radiusM = 100;
  ok(rpcCheckIn(db, IDS.omar, currentQrToken(live0, Date.now())).kind === 'location_required', 'غيوفنس: بلا إحداثيات ← location_required');
  ok(rpcCheckIn(db, IDS.omar, currentQrToken(live0, Date.now()), Date.now(), 30.5, 31.5).kind === 'offsite', 'غيوفنس: خارج النطاق ← offsite');
  live0.startedAt = live0.startsAt = Date.now() - 2 * MIN; // أرجعها ضمن النافذة
  const gfFresh = db.enrollments.find((e) =>
    e.batchId === live0.batchId && e.status === 'active' && e.userId !== IDS.omar && !attendanceOf(db, live0.id, e.userId),
  )?.userId;
  ok(!!gfFresh, 'غيوفنس: طالب جديد جاهز', gfFresh);
  ok(rpcCheckIn(db, gfFresh!, currentQrToken(live0, Date.now()), Date.now(), 30.0444, 31.2357).kind === 'ok', 'غيوفنس: ضمن النطاق ← ok');
  // تراجع عن أثر التسجيل التجريبي حتى لا يُفسد قسم الإقفال التالي
  const gfAtt = db.attendance.findIndex((a) => a.sessionId === live0.id && a.userId === gfFresh);
  if (gfAtt >= 0) db.attendance.splice(gfAtt, 1);
  const gfPts = db.pointEvents.findIndex((e) => e.idempotencyKey === `attendance:${live0.id}:${gfFresh}`);
  if (gfPts >= 0) db.pointEvents.splice(gfPts, 1);
  gfBatch.geofenceEnabled = false; gfBatch.latitude = undefined; gfBatch.longitude = undefined; gfBatch.radiusM = undefined;

  // ═ 2) التسجيل اليدوي والإقفال ═
  console.log('\n═ 2) الإقفال ═');
  const m1 = rpcManualMark(db, { sessionId: live0.id, userId: 'u_farida', status: 'present', reason: 'الإنترنت قطعت أثناء المسح', actorId: IDS.sara });
  ok(m1.ok === true, 'تسجيل يدوي بمبرر');
  const m2 = rpcManualMark(db, { sessionId: live0.id, userId: 'u_farida', status: 'present', reason: 'تكرار', actorId: IDS.sara });
  ok(m2.ok === false && m2.already === true, 'يدوي مكرر ← already');
  const m3 = rpcManualMark(db, { sessionId: live0.id, userId: 'u_hesham', status: 'present', reason: '', actorId: IDS.sara });
  ok(m3.ok === false, 'يدوي بدون مبرر مرفوض');
  rpcManualMark(db, { sessionId: live0.id, userId: 'u_hesham', status: 'late', reason: 'وصل متأخرًا واعتذر', actorId: IDS.sara });

  const gOmar0 = { ...gamifOf(db, IDS.omar) };
  const bonusKeysBeforeClose = db.pointEvents.filter((e) => e.idempotencyKey?.startsWith('month.bonus:')).length;
  const summary = rpcCloseSession(db, live0.id, IDS.sara, {
    done: 'مشروع تطبيقي — الجزء الأول', planned: 'متابعة المشروع', challenges: 'مكيف القاعة', submittedAt: Date.now(),
  });
  ok(summary.total === 19, 'إجمالي المجموعة = 19', summary.total);
  ok(summary.present + summary.late + summary.absent + summary.excused === summary.total, 'حاصل التقرير متطابق', summary);
  ok(summary.absent === 4, 'غير المسجلين الأربعة ← غائب', summary.absent);
  ok(live0.status === 'closed', 'الجلسة أُقفلت');

  // بونص الشهر: الإقفال لا يمنحه أبدًا — التسوية الشهرية للشهر الماضي فقط (عقد
  // settle_previous_month_bonus · cron masar-month-bonus) ثم: عمر/حبيبة (التزام كامل
  // في سبتمبر) ينعمان، مريم (غياب في محاضرة 6) لا — والإعادة لا تكرّر المنح.
  ok(db.pointEvents.filter((e) => e.idempotencyKey?.startsWith('month.bonus:')).length === bonusKeysBeforeClose,
    'الإقفال بلا بونص شهر فوري — التسوية شهرية');
  const settled1 = settlePreviousMonthBonus(db, Date.UTC(2026, 9, 1, 10, 0)); // 1 أكتوبر 2026 12:00 القاهرة
  const mKey = '2026-09';
  const bonusOmar = db.pointEvents.some((e) => e.idempotencyKey === `month.bonus:${IDS.omar}:${mKey}`);
  const bonusHabiba = db.pointEvents.some((e) => e.idempotencyKey === `month.bonus:u_habiba:${mKey}`);
  const bonusMariam = db.pointEvents.some((e) => e.idempotencyKey === `month.bonus:u_mariam:${mKey}`);
  ok(bonusOmar && bonusHabiba && !bonusMariam, 'بونص الشهر: عمر وحبيبة نعم، مريم (غياب) لا', { bonusOmar, bonusHabiba, bonusMariam });
  const settled2 = settlePreviousMonthBonus(db, Date.UTC(2026, 9, 1, 12, 0));
  ok(settled1 >= 2 && settled2 === 0, 'إعادة التسوية لا تكرّر البونص', { settled1, settled2 });

  // ═ 3) الستريك: عدّ واحد فقط + لا تدهور ═
  console.log('\n═ 3) الستريك ═');
  const week = weekStartOf(live0.startsAt);
  ok(gamifOf(db, IDS.omar).currentStreakWeeks === gOmar0.currentStreakWeeks + 1, 'أسبوع محفوظ ← ستريك +1', { before: gOmar0.currentStreakWeeks, after: gamifOf(db, IDS.omar).currentStreakWeeks });
  const reEval = evaluateStreakWeek(db, IDS.omar, week);
  ok(reEval === 'kept' && gamifOf(db, IDS.omar).currentStreakWeeks === gOmar0.currentStreakWeeks + 1, 'إعادة التقييم لا تعدّ مرتين (لاصق)', reEval);

  // ═ 4) العذر: قبول ← معذور + ستريك محفوظ ═
  console.log('\n═ 4) الأعذار ═');
  const sub = rpcSubmitExcuse(db, 'u_dina', live0.id, 'حالة طارئة في البيت');
  ok(sub.ok, 'تقديم عذر لغياب');
  const dupEx = rpcSubmitExcuse(db, 'u_dina', live0.id, 'محاولة مكررة');
  ok(!dupEx.ok && dupEx.error === 'alreadyExcused', 'عذر مكرر مرفوض');
  const exId = db.excuses.find((e) => e.userId === 'u_dina' && e.sessionId === live0.id)!.id;
  const rev = rpcReviewExcuse(db, exId, IDS.sara, 'accepted', 'بالسلامة');
  ok(rev.ok, 'قبول العذر');
  ok(attendanceOf(db, live0.id, 'u_dina')?.status === 'excused', 'الحالة ← معذور');
  const dinaWeek = db.streakWeeks.find((r) => r.userId === 'u_dina' && r.weekStart === week);
  ok(dinaWeek?.status === 'kept', 'الستريك محفوظ بعد قبول العذر', dinaWeek?.status);
  ok(!db.pointEvents.some((e) => e.userId === 'u_dina' && e.idempotencyKey === `attendance:${live0.id}:u_dina`), 'المعذور بلا نقاط حضور');

  // ═ 5) شارات ═
  console.log('\n═ 5) الشارات ═');
  // شارة farida اتمنحت لحظة التسجيل اليدوي (evaluateBadges يُستدعى جوّه RPC)
  const fBadge = db.userBadges.some((b) => b.userId === 'u_farida' && b.badgeCode === 'first_step');
  ok(fBadge, 'أول حضور ← شارة البداية الصح');
  const fNew = evaluateBadges(db, 'u_farida');
  ok(fNew.every((b) => !db.userBadges.some((u) => u.userId === 'u_farida' && u.badgeCode === b.badge.code)) || fNew.length === 0, 'لا شارة مكررة أبدًا', fNew.length);

  // ═ 6) كودوس بكوتا ═
  console.log('\n═ 6) الد كودوس ═');
  const quota = RULE_DEFS.find((d) => d.key === 'kudos.monthly_quota_per_instructor')!.def as number; // 200
  const k0 = rpcAwardKudos(db, IDS.sara, IDS.mahmoud === '' ? '' : 'u_gana', IDS.g1, 25, 'إجابة ممتازة');
  ok(k0.ok && k0.left === quota - 25 - 25, 'أول كودوس: كوتا صحيحة (25 مستهلكة بذورًا)', k0.left);
  const kBad = rpcAwardKudos(db, IDS.sara, 'u_gana', IDS.g1, 26, 'تجاوز');
  ok(!kBad.ok && kBad.error === 'range', 'أكثر من 25 للمنحة الواحدة ← range');
  let last = k0;
  while (last.ok) last = rpcAwardKudos(db, IDS.sara, 'u_mazen', IDS.g1, 25, 'تفاعل');
  ok(!last.ok && last.error === 'quota' && last.left === 0, 'استنفاد الكوتا ← quota', last.error);

  // ═ 7) شهادات G4 ═
  console.log('\n═ 7) الشهادات ═');
  ok(isBatchComplete(db, IDS.g4), 'الإكمال الحقيقي يتطلب جلسات مغلقة وطلابًا');
  const completedTemplate = db.batches.find((batch) => batch.id === IDS.g4)!;
  const emptyCompletedId = '00000000-0000-4000-8000-000000000099';
  db.batches.push({ ...completedTemplate, id: emptyCompletedId, status: 'completed' });
  ok(!isBatchComplete(db, emptyCompletedId), 'مجموعة مكتملة بلا طلاب/جلسات لا تُعرض كمكتملة');
  const table = issuanceTable(db, IDS.g4);
  ok(table.length === 8, 'جدول الإصدار = 8 طلاب', table.length);
  const i1 = rpcIssueCertificates(db, IDS.mahmoud, IDS.g4);
  ok(i1.issued.length === 5, 'إصدار 5 شهادات (المستحقون ≥75%)', i1.issued.length);
  const serials = i1.issued.map((c) => c.serial);
  ok(new Set(serials).size === serials.length, 'سيريالات فريدة', serials[0]);
  const i2 = rpcIssueCertificates(db, IDS.mahmoud, IDS.g4);
  ok(i2.issued.length === 0, 'إعادة الإصدار = صفر (Idempotent)');
  const looked = lookupCertificate(db, serials[0]);
  ok(!!looked && looked.cert.serial === serials[0], 'التحقق العام بالسيريال يعمل', serials[0].toLowerCase());
  const lookedLower = lookupCertificate(db, serials[0].toLowerCase());
  ok(!!lookedLower, 'التحقق لا يرعى حالة الأحرف');

  // الإلغاء/إعادة الإصدار (0020)
  const certId = i1.issued[0].id;
  const badReason = rpcRevokeCertificate(db, IDS.mahmoud, certId, 'x');
  ok(badReason.ok === false && badReason.error === 'reason_required', 'إلغاء بلا سبب مرفوض');
  const revoke = rpcRevokeCertificate(db, IDS.mahmoud, certId, 'شهادة خاطئة — إصدار مكرر');
  ok(revoke.ok === true && db.certificates.find((c) => c.id === certId)!.status === 'revoked', 'الإلغاء يضع الحالة revoked');
  ok(lookupCertificate(db, serials[0]) === null, 'التحقق يرفض شهادة ملغاة');
  const reRev = rpcRevokeCertificate(db, IDS.mahmoud, certId, 'محاولة');
  ok(reRev.ok === false && reRev.error === 'not_active', 'لا يمكن إلغاء شهادة ملغاة مرتين');
  const reis = rpcReissueCertificate(db, IDS.mahmoud, certId);
  ok(reis.ok === true && reis.serial !== serials[0], 'إعادة الإصدار بسيريال جديد');
  ok(db.certificates.find((c) => c.id === certId)!.status === 'active', 'إعادة الإصدار تعيدها active');
  ok(db.certificates.find((c) => c.id === certId)!.reissueCount === 1, 'عدد مرات إعادة الإصدار يزيد');
  ok(lookupCertificate(db, serials[0]) === null, 'السيريال القديم لا يتحقق بعد إعادة الإصدار');
  ok(!!lookupCertificate(db, reis.serial!), 'السيريال الجديد يتحقق');

  // ═ 8) قواعد اللعبة: حدود ═
  console.log('\n═ 8) قواعد اللعبة ═');
  const def = RULE_DEFS.find((d) => d.key === 'points.present')!;
  const u1 = rpcUpdateRule(db, IDS.mahmoud, 'points.present', def.min + 1);
  ok(u1.ok, 'ضمن الحدود مسموح', { min: def.min, max: def.max });
  const u2 = rpcUpdateRule(db, IDS.mahmoud, 'points.present', def.max + 1);
  ok(!u2.ok && u2.error === 'bounds', 'خارج الحدود ← bounds');
  const u3 = rpcUpdateRule(db, IDS.mahmoud, 'no.such.rule', 5);
  ok(!u3.ok && u3.error === 'unknown', 'مفتاح مجهول ← unknown');

  // ═ 9) إقفال أسبوع الدوري ═
  console.log('\n═ 9) الدوري الأسبوعي ═');
  const before = db.gamification.map((g) => ({ ...g }));
  const res = simulateWeekClose(db, IDS.mahmoud);
  ok(db.leagueWeeks.length > 0, 'سجل الأسابيع اتملى', db.leagueWeeks.length);
  const movedAny = db.gamification.some((g, idx) => g.leagueTier !== before[idx].leagueTier);
  ok(movedAny, 'في ترقيات فعلية', res.moved);
  ok(res.moved > 0, 'شارات «الصاعد» اتمنحت', res.moved);

  // ═ 10) بدء جلسة جديدة بعد الإقفال ═
  console.log('\n═ 10) دورة جديدة ═');
  const st1 = rpcStartSession(db, IDS.g1, IDS.sara);
  ok('session' in st1 && st1.session.id !== live0.id, 'الجلسة القادمة تُفتح بعد الإقفال', 'session' in st1 ? st1.session.id : st1.error);

  console.log('\n═ 11) المسار الذهبي ═');
  ok(p1.kind === 'ok', 'ذهبي: الطالب يسجّل حضورًا');
  ok(live0.status === 'closed', 'ذهبي: المدرب يقفل الجلسة');
  ok(i1.issued.length > 0, 'ذهبي: إصدار شهادة للمستحق');
  ok(!!lookupCertificate(db, reis.serial!), 'ذهبي: التحقق العام من الشهادة');

  // ═ 12) التغذية الراجعة بعد كل محاضرة (خطة الإصلاح D4 — مرآة 0035) ═
  console.log('\n═ 12) التغذية الراجعة بعد كل محاضرة ═');
  // كريم حضر s_g2_2 (حاضر) وداخل نافذة الـ48 ساعة — بلا تغذيث بعد
  const pendingK = pendingFeedbackFor(db, 'u_karim');
  ok(pendingK.some((s) => s.id === 's_g2_2'), 'pendingFeedbackFor: المحاضرة المضافة تنتظر التغذية', pendingK.map((s) => s.id));
  ok(!feedbackOf(db, 's_g2_2', 'u_karim'), 'لا توجد تغذية قبل الإرسال');

  const balK = balanceOf(db, 'u_karim');
  const fb1 = rpcSubmitSessionFeedback(db, 'u_karim', {
    sessionId: 's_g2_2', understanding: 4, pace: 5, clarity: 4,
    sentiment: 'clear', comment: 'محاضرة واضحة', praiseInstructor: true,
    topicsOk: ['المتغيرات'], topicsHard: ['الشروط'],
  });
  ok(fb1.ok && !fb1.already && fb1.points === 5, 'إرسال التغذية ← نقاط points.feedback', fb1);
  ok(balanceOf(db, 'u_karim') === balK + 5, 'دفتر النقاط انضاف 5 مرة واحدة');
  ok(fullDayCompleted(db, 's_g2_2', 'u_karim'), '«اليوم الكامل» = حضور + تغذية راجعة');
  ok(!pendingFeedbackFor(db, 'u_karim').some((s) => s.id === 's_g2_2'), 'خرجت من قائمة الانتظار');

  const fb2 = rpcSubmitSessionFeedback(db, 'u_karim', {
    sessionId: 's_g2_2', understanding: 5, pace: 5, clarity: 5, sentiment: 'excited',
  });
  ok(fb2.ok && fb2.already && fb2.points === 0, 'تعديل خلال 24 ساعة ← already بلا نقاط', fb2);
  ok(balanceOf(db, 'u_karim') === balK + 5, 'التعديل لا يمنح نقاطً إضافية');

  const fb3 = rpcSubmitSessionFeedback(db, 'u_nour', {
    sessionId: 's_g2_2', understanding: 3, pace: 3, clarity: 3, sentiment: 'confused',
  });
  ok(!fb3.ok && fb3.error === 'editWindowClosed', 'بعد 24 ساعة ← editWindowClosed', fb3);

  const fb4 = rpcSubmitSessionFeedback(db, 'u_omar', {
    sessionId: 's_g2_2', understanding: 4, pace: 4, clarity: 4, sentiment: 'clear',
  });
  ok(!fb4.ok && fb4.error === 'notEnrolled', 'غير مسجّل في الدفعة ← notEnrolled', fb4);

  const fb5 = rpcSubmitSessionFeedback(db, 'u_karim', {
    sessionId: 's_g2_3', understanding: 4, pace: 4, clarity: 4, sentiment: 'clear',
  });
  ok(!fb5.ok && fb5.error === 'tooEarly', 'قبل بداية المحاضرة ← tooEarly', fb5);

  const fb6 = rpcSubmitSessionFeedback(db, 'u_omar', {
    sessionId: 's_g1_1', understanding: 4, pace: 4, clarity: 4, sentiment: 'clear',
  });
  ok(!fb6.ok && fb6.error === 'windowClosed', 'بعد 48 ساعة من النهاية ← windowClosed', fb6);

  const fb7 = rpcSubmitSessionFeedback(db, 'u_karim', {
    sessionId: 's_g2_2', understanding: 0, pace: 4, clarity: 4, sentiment: 'clear',
  });
  ok(!fb7.ok && fb7.error === 'invalidScores', 'درجات خارج 1–5 ← invalidScores', fb7);

  // تقرير المحاضرة محليًا (مرآة get_lecture_report)
  const rep = lectureReportFor(db, 's_g2_2', 'u_karim');
  ok(rep !== null && rep.hasFeedback && rep.attendance === 'present', 'تقرير المحاضرة: حضور + تغذية', rep);
  ok(rep !== null && rep.fullDay, 'تقرير المحاضرة: اليوم الكامل', rep?.fullDay);
  ok(rep !== null && rep.topicsHard.includes('الشروط'), 'تقرير المحاضرة: المحاور المحتاجة توضيح', rep?.topicsHard);


  // ═ 13) الستريك الأسبوعي: لقطة كاملة (UX-G1) ═
  console.log('\n═ 13) لقطة الستريك الأسبوعي ═');
  const snapK = streakSnapshot(db, 'u_karim');
  ok(snapK.weekGoal >= 1, 'لقطة الستريك: الهدف الأسبوعي من قواعد اللعبة', snapK.weekGoal);
  ok(snapK.days.length === 7, 'لقطة الستريك: 7 أيام مهما كان تاريخ التشغيل', snapK.days.length);
  ok(snapK.days.some((d) => d.isToday), 'لقطة الستريك: يوجد يوم «اليوم» واحد بين الأيام');
  ok(snapK.msLeft > 0 && snapK.msLeft <= 7 * 86_400_000, 'لقطة الستريك: العدّ التنازلي داخل الأسبوع', snapK.msLeft);
  ok(snapK.longest >= snapK.weeks, 'لقطة الستريك: الطويلة ≥ الحالية دائمًا');
  ok(['kept', 'tracking', 'at_risk', 'frozen', 'broken', 'pending'].includes(snapK.status), 'لقطة الستريك: حالة معروفة', snapK.status);
  ok(snapK.milestone.next >= 4 && snapK.milestone.progress >= 0 && snapK.milestone.progress <= 1, 'لقطة الستريك: المعلم القادم وتقدّمه صحيحان', snapK.milestone);

  // الحضور هذا الأسبوع يجب أن يطابق العدّ اليدوي على الجلسات المغلقة
  const manualHonored = db.sessions
    .filter((x) => weekStartOf(x.startsAt) === weekStartOf(Date.now()) && x.status === 'closed')
    .filter((x) => {
      const a = attendanceOf(db, x.id, 'u_karim');
      return a && a.status !== 'absent';
    }).length;
  ok(snapK.honoredThisWeek === manualHonored, 'لقطة الستريك: عدّ الحضور مطابق للحساب اليدوي', { snap: snapK.honoredThisWeek, manual: manualHonored });

  // ═ 14) تنظيم الكورس في وحدات (UX-C1) ═
  console.log('\n═ 14) مخطط الكورس (وحدات + حالات) ═');
  const outline = courseOutline(db, IDS.g2, 'u_karim');
  ok(outline.totalSessions > 0, 'المخطط: يحتوي محاضرات المجموعة', outline.totalSessions);
  ok(outline.units.length >= 1, 'المخطط: وحدة واحدة على الأقل (افتراضية عند غياب الوحدات)', outline.units.length);
  const flatStatuses = outline.units.flatMap((u) => u.sessions.map((s) => s.status));
  ok(flatStatuses.filter((s2) => s2 === 'current').length <= 1, 'المخطط: محاضرة «جارية» واحدة كحد أقصى', flatStatuses);
  ok(outline.units.every((u) => u.completed <= u.total), 'المخطط: المكتمل لا يتجاوز الإجمالي في أي وحدة');
  ok(outline.units.every((u) => Math.abs(u.progress - (u.total ? u.completed / u.total : 0)) < 1e-9), 'المخطط: نسبة كل وحدة متسقة مع أرقامها');
  ok(outline.progress >= 0 && outline.progress <= 1, 'المخطط: نسبة الكورس الكلية داخل 0–1', outline.progress);

  // المقفول لا يأتي قبل مفتوح: أي محاضرة مقفولة يسبقها محاضرة غير محسومة
  let lockedOrderOk = true;
  for (const unit of outline.units) {
    const list = unit.sessions;
    for (let i = 0; i < list.length; i++) {
      if (list[i].status !== 'locked') continue;
      const earlierUnsettled = list.slice(0, i).some((p) => p.status === 'locked' || p.status === 'current' || p.status === 'absent');
      if (!earlierUnsettled && i > 0 && list.slice(0, i).every((p) => p.status === 'done' || p.status === 'late' || p.status === 'excused')) {
        lockedOrderOk = false;
      }
    }
  }
  ok(lockedOrderOk, 'المخطط: التسلسل منطقي (لا محاضرة مقفولة بعد سلسلة مكتملة)');

  // إنشاء وحدات فعلية على نفس البذرة: يجب أن تُوزّع المحاضرات على الوحدات
  db.modules.push(
    { id: 'mod_1', courseId: db.batches.find((b) => b.id === IDS.g2)!.courseId, title: 'الوحدة الأولى', seq: 1, createdAt: Date.now() },
    { id: 'mod_2', courseId: db.batches.find((b) => b.id === IDS.g2)!.courseId, title: 'الوحدة الثانية', seq: 2, createdAt: Date.now() },
  );
  const g2Sessions = sessionsOfBatch(db, IDS.g2).sort((a, b) => a.seq - b.seq);
  ok(g2Sessions.length >= 3, 'البذرة: مجموعة الاختبار بها 3 محاضرات على الأقل لوحدات المخطط', g2Sessions.length);
  if (g2Sessions[0]) g2Sessions[0].moduleId = 'mod_1';
  if (g2Sessions[1]) g2Sessions[1].moduleId = 'mod_1';
  // نترك بقية المحاضرات بلا وحدة عمدًا لاختبار وحدة «محاضرات إضافية»
  const outline2 = courseOutline(db, IDS.g2, 'u_karim');
  ok(outline2.units.length >= 2, 'المخطط: الوحدات المنشأة تظهر كوحدات منفصلة', outline2.units.map((u) => u.title));
  ok(
    outline2.units.find((u) => u.id === 'mod_1')?.sessions.length === 2,
    'المخطط: محاضرات الوحدة الأولى = 2',
    outline2.units.find((u) => u.id === 'mod_1')?.sessions.length,
  );
  ok(
    outline2.units.some((u) => u.id === 'extra'),
    'المخطط: المحاضرات بلا وحدة تُجمَّع في «محاضرات إضافية»',
    outline2.units.map((u) => u.id),
  );
  ok(
    outline2.totalSessions === outline.totalSessions,
    'المخطط: إضافة الوحدات لا تُفقد أو تُكرّر أي محاضرة',
    { before: outline.totalSessions, after: outline2.totalSessions },
  );


  // ═ 15) التغذية الراجعة على مستوى الكورس + ملخص تقرير الكورس (UX-C2/C3) ═
  console.log('\n═ 15) تغذية الكورس وملخص التقرير ═');
  const courseId = db.batches.find((b) => b.id === IDS.g2)!.courseId;
  const cf = courseFeedback(db, courseId);
  ok(cf.sessions.length >= 3, 'تغذية الكورس: صف لكل محاضرة في الكورس', cf.sessions.length);
  ok(cf.totals.responses === cf.sessions.reduce((sum, x) => sum + x.responses, 0), 'تغذية الكورس: الإجمالي = مجموع المحاضرات');
  ok(
    cf.sessions.every((x) => x.avgUnderstanding >= 0 && x.avgUnderstanding <= 5),
    'تغذية الكورس: متوسطات الفهم داخل 1–5',
  );
  ok(
    cf.totals.avgUnderstanding === 0 || (cf.totals.avgUnderstanding >= 1 && cf.totals.avgUnderstanding <= 5),
    'تغذية الكورس: متوسط الفهم الكلي منطقي',
    cf.totals.avgUnderstanding,
  );
  // المجهولية: لا يوجد أي معرّف مستخدم في أي تعليق
  const commentKeys = cf.sessions.flatMap((x) => x.comments.map((c) => Object.keys(c).join(',')));
  ok(
    commentKeys.every((keys) => !keys.includes('userId') && !keys.includes('user_id')),
    'تغذية الكورس: التعليقات مجهولة الهوية 100% (بلا user id)',
    commentKeys.slice(0, 2),
  );
  ok(
    cf.topicsHard.length === 0 || cf.topicsHard.every((x, i2, arr) => i2 === 0 || arr[i2 - 1].count >= x.count),
    'تغذية الكورس: المحاور الصعبة مرتّبة تنازليًا',
    cf.topicsHard.map((x) => x.count),
  );
  ok(cf.ratings.count === db.ratings.filter((r) => r.courseId === courseId).length, 'تغذية الكورس: عدد التقييمات مطابق للجدول');

  const crs = courseReportSummary(db, courseId);
  ok(crs.sessionsTotal === cf.totals.sessionsTotal, 'ملخص التقرير: عدد المحاضرات مطابق لتغذية الكورس');
  ok(crs.sessionsClosed <= crs.sessionsTotal, 'ملخص التقرير: المغلقة ≤ الإجمالي');
  ok(crs.learning.responses === cf.totals.responses, 'ملخص التقرير: عدد الاستجابات مطابق');
  ok(
    crs.attendance.total ===
      crs.attendance.present + crs.attendance.late + crs.attendance.absent + crs.attendance.excused,
    'ملخص التقرير: مجموع الحضور = تفصيل الحالات',
    crs.attendance,
  );
  ok(crs.missingReports >= 0 && crs.students >= 0, 'ملخص التقرير: قيم غير سالبة');

  // ═ 16) دقّة الأجندة (UX-G1): «إيه اللي جاي» لا يكذب في أي اتجاه ═
  console.log('\n═ 16) دقّة الأجندة والمحاضرة القادمة ═');
  const student = IDS.omar;
  const nowMs = Date.now();

  // (أ) الجلسة الملغاة/المغلقة لا تظهر أبدًا في الأجندة
  const agenda = agendaFor(db, student, nowMs);
  const hiddenStatuses = new Set(['cancelled', 'closed']);
  ok(agenda.every((i) => !hiddenStatuses.has(i.session.status)), 'الأجندة: لا تعرض جلسة ملغاة أو مغلقة');

  // (ب) الأجندة مرتّبة زمنيًا تصاعديًا
  ok(agenda.every((i, i2) => i2 === 0 || agenda[i2 - 1].startsAt <= i.startsAt), 'الأجندة: مرتّبة زمنيًا');

  // (ج) «القادمة» = الجارية أولًا ثم الأقرب زمنيًا — لا تُقفز فوق محاضرة بعد 10 دقائق
  const next = nextAgendaItem(db, student, nowMs);
  if (next) {
    const sooner = agenda.find((i) => i.endsAt + 45 * MIN >= nowMs && i.startsAt < next.startsAt);
    ok(!sooner, 'القادمة: لا توجد جلسة أقرب مُتجاهَلة', { picked: next.startsAt, sooner: sooner?.startsAt });
    ok(next.session.status !== 'cancelled', 'القادمة: ليست ملغاة');
    const liveItems = agenda.filter((i) => i.session.status === 'live' && !i.stale);
    if (liveItems.length > 0) ok(next.session.id === liveItems[0].session.id, 'القادمة: الجلسة الجارية لها الأولوية المطلقة');
  } else {
    ok(agenda.length === 0, 'القادمة: لا توجد أجندة أصلًا هذا صحيح');
  }

  // (د) اختبار الحدّ الحرج: جلسة بعد 10 دقائق يجب أن تفوز على جلسة بعد 3 أيام
  const probeDb = buildSeedDb();
  const probeBatch = probeDb.batches.find((b) => probeDb.enrollments.some((e) => e.batchId === b.id && e.userId === student && e.status === 'active'));
  ok(!!probeBatch, 'حدّ الدقّة: للمستخدم مجموعة نشطة');
  const farStart = nowMs + 3 * 24 * 60 * MIN;
  const nearStart = nowMs + 10 * MIN;
  probeDb.sessions.push(
    { id: 'probe-far', batchId: probeBatch!.id, seq: 900, title: 'بعيدة', startsAt: farStart, durationMin: 90, status: 'scheduled', createdBy: null } as never,
    { id: 'probe-near', batchId: probeBatch!.id, seq: 901, title: 'قريبة', startsAt: nearStart, durationMin: 90, status: 'scheduled', createdBy: null } as never,
  );
  // نُبقي جلستَي الاختبار فقط لقياس ترتيب المحرّك بدقة (البذرة بها جلسة حية الآن).
  const orderingDb = buildSeedDb();
  orderingDb.sessions = orderingDb.sessions.filter((x) => x.id === 'probe-near' || x.id === 'probe-far');
  orderingDb.sessions.push(probeDb.sessions.find((x) => x.id === 'probe-far')!, probeDb.sessions.find((x) => x.id === 'probe-near')!);
  const probeNext = nextAgendaItem(orderingDb, student, nowMs);
  ok(probeNext?.session.id === 'probe-near', 'حدّ الدقّة: محاضرة بعد 10 دقائق تتقدّم على محاضرة بعد 3 أيام', probeNext?.session.id);

  // (هـ) ملخص اليوم: كل بنود اليوم بداخله فعلًا، والمحاضرة البعيدة خارج العدّ
  const day = daySummary(probeDb, student, nowMs);
  ok(day.today.items.every((i) => i.startsAt >= day.today.dayStart && i.startsAt < day.today.dayEnd), 'ملخص اليوم: كل البنود داخل اليوم');
  ok(!day.today.items.some((i) => i.session.id === 'probe-far'), 'ملخص اليوم: المحاضرة بعد 3 أيام ليست «النهاردة»');
  ok(day.laterCount >= 1, 'ملخص اليوم: عدد المحاضرات بعد اليوم محسوب');
  ok(day.today.done <= day.today.total, 'ملخص اليوم: المحضور ≤ الإجمالي');
  ok(day.today.minutesRemaining >= 0, 'ملخص اليوم: الدقائق المتبقية غير سالبة');
  const todayOnly = todayAgenda(probeDb, student, nowMs);
  ok(todayOnly.total === day.today.total, 'ملخص اليوم: قراءتان تعطيان نفس الرقم');

  // ═ 16b) سلطة المنظّم: من يدير الكورس يرى جلسته القادمة ═
  console.log('\n═ 16b) سلطة المنظّم على الأجندة ═');
  const managerAgenda = agendaFor(db, IDS.mahmoud, nowMs);
  ok(managerAgenda.length > 0, 'المنظّم: أجندته لا تُبنى على التسجيلات فقط بل على الكورسات التي يديرها', managerAgenda.length);
  const managedCourses = new Set(db.courseRoles.filter((r) => r.userId === IDS.mahmoud).map((r) => r.courseId));
  ok(managedCourses.size > 0, 'المنظّم: يملك دورًا على كورس واحد على الأقل');
  ok(
    managerAgenda.every((i) => managedCourses.has(i.batch.courseId) || i.batch.instructorId === IDS.mahmoud),
    'المنظّم: كل عنصر في أجندته يخصّ كورسًا يديره أو دفعة يدرّسها',
  );
  const managerNext = nextAgendaItem(db, IDS.mahmoud, nowMs);
  ok(Boolean(managerNext), 'المنظّم: له «جلسة قادمة» تُعرض في لوحته');
  const otherAgenda = agendaFor(db, IDS.mahmoud, nowMs);
  ok(otherAgenda.every((i) => !hiddenStatuses.has(i.session.status)), 'المنظّم: لا جلسات ملغاة في أجندته');

  // ═ 17) دقّة الشارات (UX-G2): تقدّم حقيقي + لا شارة ميتة ═
  console.log('\n═ 17) دقّة الشارات و«أقرب شارة» ═');
  const activeBadges = db.badges.filter((b) => b.active);
  ok(activeBadges.length >= 15, 'الشارات: 15 شارة نشطة على الأقل بعد الزيادة', activeBadges.length);

  // كل شارة نشطة يجب أن يكون لها عدّاد حقيقي (قابل للحساب) لا نسبة مخترعة
  const everyDetail = activeBadges.map((b) => ({ code: b.code, d: badgeProgressDetail(db, student, b.code) }));
  ok(everyDetail.every((x) => x.d.progress >= 0 && x.d.progress <= 1), 'الشارات: كل التقدّمات داخل 0–1');
  ok(everyDetail.every((x) => Number.isFinite(x.d.current) && Number.isFinite(x.d.target)), 'الشارات: كل عدّاد رقم صحيح');
  ok(everyDetail.filter((x) => x.d.achievable).length >= 12, 'الشارات: 12 شارة قابلة للكسب على الأقل', everyDetail.filter((x) => x.d.achievable).length);

  // الشارات الثلاث التي كانت «ميتة» يجب أن تُحسب الآن
  for (const code of ['month_star', 'top_scorer', 'climber']) {
    const d = badgeProgressDetail(db, student, code);
    ok(d.achievable, `الشارات: «${code}» لم تعد ميتة`);
  }

  // `cert_hunter` = 0 تقدّم ما لم توجد شهادة واحدة (كان يرجع 1 قبل الكسب!)
  const certCount = db.certificates.filter((c) => c.userId === student && c.status === 'active').length;
  const certDetail = badgeProgressDetail(db, student, 'cert_hunter');
  ok(certDetail.current === certCount, 'الشارات: عدّاد صائد الشهادات = عدد الشهادات الفعلي', { current: certDetail.current, certCount });
  ok(certCount > 0 || certDetail.progress === 0, 'الشارات: بلا شهادة ⇒ تقدّم صفر (لا رقم مُخمَّن)');

  // العدّاد لا يتجاوز الهدف أبدًا في العرض
  const capped = badgeProgressDetail(db, student, 'first_step');
  ok(capped.progress <= 1 && capped.current >= 0, 'الشارات: العدّاد مقصوص عند الهدف');

  // «أقرب شارة» = أعلى تقدّم فعلًا بين غير المكتسبة، ولا تعرض شارة مكتسبة
  const near = nearestBadge(db, student);
  const earnedCodes = new Set(db.userBadges.filter((u) => u.userId === student).map((u) => u.badgeCode));
  if (near) {
    ok(!earnedCodes.has(near.badge.code), 'أقرب شارة: ليست مكتسبة بالفعل');
    ok(near.progress < 1, 'أقرب شارة: ليست مكتملة');
    const better = everyDetail
      .filter((x) => x.d.achievable && x.d.progress < 1 && !earnedCodes.has(x.code))
      .some((x) => x.d.progress > near.progress);
    ok(!better, 'أقرب شارة: فعلًا الأعلى تقدّمًا', { picked: near.badge.code, progress: near.progress });
    ok(near.remaining === near.target - near.current, 'أقرب شارة: «باقي» = الهدف − الحالي');
  } else {
    ok(earnedCodes.size >= activeBadges.length, 'أقرب شارة: لا توجد شارة قريبة لأن كل الشارات مكتسبة');
  }

  // لوحة الشارات: المكتسب أولًا ثم الأعلى تقدّمًا
  const board = badgeBoard(db, student);
  ok(board.length === activeBadges.length, 'لوحة الشارات: تعرض كل الشارات النشطة');
  ok(board.filter((r) => r.earned).length === earnedCodes.size, 'لوحة الشارات: عدد المكتسب مطابق');

  // ═ 18) صياغة الزمن (UX-G1): لا «بعد 4320 دقيقة» أبدًا ═
  console.log('\n═ 18) صياغة الوقت النسبي ═');
  const t0 = Date.UTC(2026, 8, 30, 16, 0, 0);
  const tenMin = t0 + 10 * MIN;
  const inHour = t0 + 60 * MIN;
  const inThreeDays = t0 + 3 * 24 * 60 * MIN;
  ok(startsIn(tenMin, 'ar', t0).includes('10'), 'الوقت: محاضرة بعد 10 دقائق تُقال بالدقائق', startsIn(tenMin, 'ar', t0));
  ok(startsIn(tenMin, 'ar', t0).includes('دقيقة'), 'الوقت: وحدة الدقائق صحيحة');
  ok(!startsIn(inHour, 'ar', t0).includes('60 دقيقة'), 'الوقت: بعد ساعة لا تُقال «60 دقيقة»', startsIn(inHour, 'ar', t0));
  ok(startsIn(inThreeDays, 'ar', t0) === relativeDayLabel(inThreeDays, 'ar', t0), 'الوقت: البعيد يُقال بأيام', startsIn(inThreeDays, 'ar', t0));
  ok(!/\d{3,}/.test(startsIn(inThreeDays, 'ar', t0).replace(/[٠-٩]/g, '')), 'الوقت: لا أرقام دقائق خام للبعيد', startsIn(inThreeDays, 'ar', t0));
  ok(relativeDayLabel(t0, 'ar', t0).includes('النهاردة'), 'الوقت: اليوم = النهاردة');
  ok(relativeDayLabel(t0 + 24 * 60 * MIN, 'ar', t0).includes('بكرة'), 'الوقت: غدًا = بكرة');
  ok(relativeDayLabel(t0 + 7 * 24 * 60 * MIN, 'ar', t0).includes('7'), 'الوقت: بعد أسبوع = بعد 7 أيام');
  ok(relativeDayLabel(t0 + 20 * 24 * 60 * MIN, 'ar', t0).includes('أسبوعين'), 'الوقت: البعيد جدًا لا يعدّ أيامًا');
  ok(dayTimeLabel(tenMin, 'ar', t0).includes('·'), 'الوقت: سطر اليوم والوقت مكوّن من جزئين');
  ok(formatDuration(90 * MIN, 'ar').includes('ساعة'), 'المدة: 90 دقيقة = ساعة و30 دقيقة', formatDuration(90 * MIN, 'ar'));

  // ═ 19) إحصائيات اللوحة (dashboardStats): فهرسة الجلسات واتجاه 6 أسابيع ═
  console.log('\n═ 19) إحصائيات اللوحة (dashboardStats) ═');
  {
    const DAY = 86_400_000;
    const WEEK = 7 * DAY;
    const baseDb = buildSeedDb();
    const now = Date.now();
    const sampleBranch = baseDb.branches[0];
    const sampleBatch = baseDb.batches[0];
    const sampleSession = baseDb.sessions[0];
    const sampleAtt = baseDb.attendance[0];
    const sampleStudent = baseDb.profiles.find((p) => p.role === 'student')!;
    const sampleCert = baseDb.certificates[0];

    const statsDb = {
      ...baseDb,
      branches: [
        { ...sampleBranch, id: 'br_a', name: 'فرع أ' },
        { ...sampleBranch, id: 'br_b', name: 'فرع ب' },
      ],
      batches: [
        { ...sampleBatch, id: 'bat_a1', branchId: 'br_a', status: 'active' as const },
        { ...sampleBatch, id: 'bat_a2', branchId: 'br_a', status: 'completed' as const },
        { ...sampleBatch, id: 'bat_b1', branchId: 'br_b', status: 'scheduled' as const },
      ],
      profiles: [
        { ...sampleStudent, id: 'st_a1', role: 'student' as const, branchId: 'br_a' },
        { ...sampleStudent, id: 'st_a2', role: 'student' as const, branchId: 'br_a' },
        { ...sampleStudent, id: 'st_b1', role: 'student' as const, branchId: 'br_b' },
      ],
      sessions: [
        // أسبوع قبل 5 أسابيع (trend[0]): فرع أ — 1 حاضر، 1 غائب => 50%
        { ...sampleSession, id: 's_w5_a', batchId: 'bat_a1', startsAt: now - 5 * WEEK },
        // أسبوع قبل 2 أسبوعين (trend[3]): فرع أ — 2 حاضر، 1 غائب => 67%
        { ...sampleSession, id: 's_w2_a', batchId: 'bat_a1', startsAt: now - 2 * WEEK },
        // الأسبوع الحالي (trend[5]): فرع ب — 1 حاضر، 0 غائب => 100%
        { ...sampleSession, id: 's_w0_b', batchId: 'bat_b1', startsAt: now },
        // مكرر لنفس المعرف: يجب الاحتفاظ بأول جلسة مطابقة فقط (مثل Array.find)
        { ...sampleSession, id: 's_w0_b', batchId: 'bat_a1', startsAt: now - 4 * WEEK },
        // جلسة تشير لمجموعة غير موجودة
        { ...sampleSession, id: 's_orphan_batch', batchId: 'bat_missing', startsAt: now - 1 * WEEK },
        // جلسة خارج نافذة 6 أسابيع
        { ...sampleSession, id: 's_old', batchId: 'bat_a1', startsAt: now - 8 * WEEK },
      ],
      attendance: [
        { ...sampleAtt, id: 'a1', sessionId: 's_w5_a', userId: 'st_a1', status: 'present' as const },
        { ...sampleAtt, id: 'a2', sessionId: 's_w5_a', userId: 'st_a2', status: 'absent' as const },
        { ...sampleAtt, id: 'a3', sessionId: 's_w2_a', userId: 'st_a1', status: 'present' as const },
        { ...sampleAtt, id: 'a4', sessionId: 's_w2_a', userId: 'st_a2', status: 'late' as const },
        { ...sampleAtt, id: 'a5', sessionId: 's_w2_a', userId: 'st_b1', status: 'absent' as const },
        { ...sampleAtt, id: 'a6', sessionId: 's_w0_b', userId: 'st_b1', status: 'excused' as const },
        // حضور لجلسة غير موجودة — يُتجاهل دائمًا
        { ...sampleAtt, id: 'a_missing_s', sessionId: 's_does_not_exist', userId: 'st_a1', status: 'present' as const },
        // حضور لجلسة ذات مجموعة غير موجودة — يُحسب في الكل، ويُستبعد عند تصفية فرع
        { ...sampleAtt, id: 'a_orphan_b', sessionId: 's_orphan_batch', userId: 'st_a1', status: 'absent' as const },
        // حضور أقدم من 6 أسابيع — يدخل في المتوسط العام ولا يدخل في trend
        { ...sampleAtt, id: 'a_old', sessionId: 's_old', userId: 'st_a1', status: 'present' as const },
      ],
      certificates: [
        ...(sampleCert ? [
          { ...sampleCert, id: 'c_now', issuedAt: now },
          { ...sampleCert, id: 'c_old', issuedAt: now - 60 * DAY },
        ] : []),
      ],
    };

    // كل الفروع:
    // 8 صفوف حضور صالحة (a1..a6 + a_orphan_b + a_old): 5 honored (a1,a3,a4,a6,a_old) => Math.round(5/8*100) = 63
    // trend: [w5=50, w4=0, w3=0, w2=67, w1=0 (orphan absent), w0=100]
    const allStats = dashboardStats(statsDb);
    ok(allStats.branchesCount === 2, 'dashboardStats(all): branchesCount = 2', allStats.branchesCount);
    ok(allStats.activeBatches === 2, 'dashboardStats(all): activeBatches = 2 (active + scheduled)', allStats.activeBatches);
    ok(allStats.students === 3, 'dashboardStats(all): students = 3', allStats.students);
    ok(allStats.avgAttendance === 63, 'dashboardStats(all): avgAttendance = 63%', allStats.avgAttendance);
    ok(allStats.certsMonth === (sampleCert ? 1 : 0), 'dashboardStats(all): certsMonth counts current month only', allStats.certsMonth);
    ok(
      JSON.stringify(allStats.trend) === JSON.stringify([50, 0, 0, 67, 0, 100]),
      'dashboardStats(all): 6-week trend ordering oldest→newest',
      allStats.trend,
    );

    // فرع أ فقط:
    // 6 صفوف (a1..a5 + a_old): 4 honored (a1,a3,a4,a_old) => Math.round(4/6*100) = 67
    // trend: [50, 0, 0, 67, 0, 0] (duplicate s_w0_b kept first entry which is br_b)
    const brAStats = dashboardStats(statsDb, 'br_a');
    ok(brAStats.branchesCount === 1, 'dashboardStats(br_a): branchesCount = 1', brAStats.branchesCount);
    ok(brAStats.activeBatches === 1, 'dashboardStats(br_a): activeBatches = 1', brAStats.activeBatches);
    ok(brAStats.students === 2, 'dashboardStats(br_a): students = 2', brAStats.students);
    ok(brAStats.avgAttendance === 67, 'dashboardStats(br_a): avgAttendance = 67%', brAStats.avgAttendance);
    ok(
      JSON.stringify(brAStats.trend) === JSON.stringify([50, 0, 0, 67, 0, 0]),
      'dashboardStats(br_a): 6-week trend scoped to branch and keeps first duplicate session',
      brAStats.trend,
    );

    // فرع ب فقط:
    // 1 صف (a6): 1 honored => 100%, trend: [0, 0, 0, 0, 0, 100]
    const brBStats = dashboardStats(statsDb, 'br_b');
    ok(brBStats.branchesCount === 1 && brBStats.activeBatches === 1 && brBStats.students === 1, 'dashboardStats(br_b): counts accurate', brBStats);
    ok(brBStats.avgAttendance === 100, 'dashboardStats(br_b): avgAttendance = 100%', brBStats.avgAttendance);
    ok(JSON.stringify(brBStats.trend) === JSON.stringify([0, 0, 0, 0, 0, 100]), 'dashboardStats(br_b): trend accurate', brBStats.trend);

    // حضور فارغ مع وجود طلاب => avgAttendance = 100
    const emptyAttWithStudents = dashboardStats({ ...statsDb, attendance: [] });
    ok(emptyAttWithStudents.avgAttendance === 100, 'dashboardStats(empty att + students): avgAttendance = 100', emptyAttWithStudents.avgAttendance);
    ok(JSON.stringify(emptyAttWithStudents.trend) === JSON.stringify([0, 0, 0, 0, 0, 0]), 'dashboardStats(empty att): trend all zeros', emptyAttWithStudents.trend);

    // حضور فارغ وبلا طلاب => avgAttendance = 0
    const emptyAll = dashboardStats({ ...statsDb, attendance: [], profiles: [] });
    ok(emptyAll.avgAttendance === 0, 'dashboardStats(empty att + no students): avgAttendance = 0', emptyAll.avgAttendance);
  }

  console.log(`\n════ النتيجة: ${passed} ناجح، ${failed} فاشل ════`);
  if (failed > 0) process.exit(1);
  Date.now = realNow;
})();
