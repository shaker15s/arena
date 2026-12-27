/**
 * features/today — S10 «اليوم»: مركز القيادة.
 * تصميم Apple Liquid Glass — Bento Grid + الستريك والنقاط والدوري.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useNavigation } from '@react-navigation/native';
import { useAppActions, useAuth, useDb, useSyncStatus } from '../../data/store';
import {
  attendancePct, courseOf, batchOf, getMyGamification, liveSessionForStudent,
  nearestBadge, nextSessionForUser, pendingFeedbackFor, seatCounts, sessionsOfBatch,
} from '../../data/engine';
// الأجندة: مصدر واحد صادق لـ«إيه اللي جاي» — يفرّق بين الجارية والقادمة ولا
// يعرض جلسة بعد أيام على أنها «اليوم».
import { daySummary } from '../../data/agenda';
import { DaySummaryCard, NearestBadgeCard } from './DayCards';
import { useTheme } from '../../design/theme';
import { useI18n } from '../../i18n';
import {
  AutoGrid, Avatar, Btn, Card, CountUp, FadeIn, Flame, NotificationBell, ProgressBar, Row, Screen, Spacer, StatRing, Tag, Txt,
  BorderBeam, AnimatedShinyText,
} from '../../design/components';
import { StatBubble } from '../../design/glass';
import { useTabs } from '../../app/RootNavigator';
import { StreakHero } from '../gamification/StreakHero';
import { MasarMascot, FatenBehaviorState, pickFatenLine, nextTip } from '../../design/mascot';
import { ShimmerProgressBar } from '../../design/animations';
import { layout, spacing, radii, leagueTierColors } from '../../design/tokens';
import { formatDuration, formatTime, formatDate, getFirstName, relativeDayLabel, sameDay, startsIn } from '../../shared/format';
import { tPlural } from '../../shared/plural';
import { buildIcs, icsFilename } from '../../shared/calendar';
import { saveIcs } from '../../shared/export';
import { PUBLIC_APP_URL } from '../../shared/links';
import { useNow, useHaptics } from '../../shared/hooks';
import { getMyCourses, getToday } from '../../data/actions';
import { Icon } from '../../design/icons';

export function TodayScreen() {
  const { t, lang } = useI18n();
  const { theme, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const { db, unreadCount } = useDb();
  const { user } = useAuth();
  const { online, syncing } = useSyncStatus();
  const { refresh, toast } = useAppActions();
  const navigation = useNavigation<any>();
  const tabs = useTabs();
  const { impactLight } = useHaptics();

  const [showEasterEgg, setShowEasterEgg] = useState(false);
  const [activeMascotQuote, setActiveMascotQuote] = useState<string>('');
  const flameTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleFlameTap = () => {
    setShowEasterEgg(true);
    if (flameTimer.current) clearTimeout(flameTimer.current);
    flameTimer.current = setTimeout(() => setShowEasterEgg(false), 3000);
  };

  const gam = useMemo(() => (user ? getMyGamification(db, user.id) : null), [db, user]);
  const liveSess = useMemo(() => (user ? liveSessionForStudent(db, user.id) : undefined), [db, user]);
  const now = useNow(60_000);
  // `daySummary` = المحاضرة الجارية + كل محاضرات اليوم + القادم + التغذية المعلّقة،
  // كلها من مصدر واحد حتى لا تتناقض الأرقام بين الكروت.
  const day = useMemo(() => (user ? daySummary(db, user.id, now) : null), [db, user, now]);
  const nextSess = day?.next?.session ?? (user ? nextSessionForUser(db, user.id) : undefined);
  const nextItem = day?.next;
  const near = useMemo(() => (user ? nearestBadge(db, user.id) : null), [db, user]);
  // خطة الإصلاح D4 — التغذية الراجعة المعلّقة بعد المحاضرات
  const pendingFeedback = useMemo(() => (user ? pendingFeedbackFor(db, user.id) : []), [db, user]);
  const myEnrollmentCount = db.enrollments.filter((e) => e.userId === user?.id && e.status === 'active').length;

  useEffect(() => {
    void Promise.all([getToday().catch(() => null), getMyCourses().catch(() => null)]);
    return () => {
      if (flameTimer.current) clearTimeout(flameTimer.current);
    };
  }, []);

  const hour = new Date(now).getHours();
  const greeting = hour < 12 ? t('today.morning') : t('today.evening');
  const firstName = user ? getFirstName(user.fullName) : '';

  const liveBatch = liveSess ? batchOf(db, liveSess.batchId) : undefined;
  const liveCourse = liveBatch ? courseOf(db, liveBatch.courseId) : undefined;
  const liveChecked = liveSess && user
    ? db.attendance.some((a) => a.sessionId === liveSess.id && a.userId === user.id && a.status !== 'absent')
    : false;

  // استمرار كارت توثيق الحضور طوال اليوم حتى بعد انتهاء الجلسة أو إغلاقها
  const todayCheckedSession = useMemo(() => {
    if (!user) return undefined;
    if (liveSess && liveChecked) return liveSess;
    return db.sessions.find((s) => {
      const isToday = sameDay(s.startsAt, now) || (s.startedAt && sameDay(s.startedAt, now));
      if (!isToday) return false;
      return db.attendance.some((a) => a.sessionId === s.id && a.userId === user.id && a.status !== 'absent');
    });
  }, [liveSess, liveChecked, db.sessions, db.attendance, user, now]);

  const checkedBatch = todayCheckedSession ? batchOf(db, todayCheckedSession.batchId) : undefined;
  const checkedCourse = checkedBatch ? courseOf(db, checkedBatch.courseId) : undefined;
  const alreadyChecked = Boolean(todayCheckedSession);

  const checkinEndsAt = liveSess ? (liveSess.startedAt ?? liveSess.startsAt) + 30 * 60_000 : 0;

  const nextBatch = nextSess ? batchOf(db, nextSess.batchId) : undefined;
  const nextCourse = nextBatch ? courseOf(db, nextBatch.courseId) : undefined;

  /** FUNC-03: تصدير موعد الجلسة القادمة كملف ICS صالح (RFC 5545) بمنطقة القاهرة. */
  const addNextToCalendar = useCallback(async () => {
    if (!nextSess) return;
    const courseTitle = nextCourse?.title ?? '';
    const ics = buildIcs([{
      uid: nextSess.id,
      title: courseTitle ? `${courseTitle} — ${nextSess.title}` : nextSess.title,
      startMs: nextSess.startsAt,
      durationMinutes: nextSess.durationMin > 0 ? nextSess.durationMin : 90,
      location: nextBatch?.room,
      description: t('today.icsDesc', { course: courseTitle }),
      url: PUBLIC_APP_URL,
      alarmMinutes: 60,
    }]);
    const ok = await saveIcs(icsFilename(courseTitle || nextSess.title, nextSess.startsAt), ics);
    toast(ok ? t('today.icsOk') : t('today.icsFail'), ok ? 'success' : 'error');
  }, [nextSess, nextCourse, nextBatch, t, toast]);


  // تجميع التقدّم يمسح جلسات كل مجموعة نشطة؛ بدون تذكير كان يعاد حسابه في كل
  // رندر (وكل حدث realtime يسبب رندرًا). المفاتيح الدقيقة تُبقيه على تغيّر
  // البيانات المعنية فقط بدل مرجع `db` بالكامل.
  const { activeBatches, certPct, closedCount, totalCount, totalHonored, combinedPct } = useMemo(() => {
    if (!user) {
      return {
        activeBatches: [],
        certPct: 75,
        closedCount: 0,
        totalCount: 0,
        totalHonored: 0,
        combinedPct: 100,
      };
    }
    const myBatches = db.enrollments.filter((e) => e.userId === user.id && e.status === 'active');
    const batches = myBatches.map((e) => batchOf(db, e.batchId)).filter(Boolean);
    const rule = db.rules.find((r) => r.key === 'certificate.min_attendance_pct');
    const pct = typeof rule?.value === 'number' ? rule.value : 75;

    let closed = 0;
    let total = 0;
    let honored = 0;
    for (const b of batches) {
      if (!b) continue;
      const sessions = sessionsOfBatch(db, b.id);
      closed += sessions.filter((sn) => sn.status === 'closed').length;
      total += sessions.length;
      honored += attendancePct(db, user.id, b.id).honored;
    }
    return {
      activeBatches: batches,
      certPct: pct,
      closedCount: closed,
      totalCount: total,
      totalHonored: honored,
      combinedPct: closed > 0 ? Math.round((honored / closed) * 100) : 100,
    };
  }, [db.enrollments, db.batches, db.sessions, db.attendance, db.excuses, db.rules, user]);
  const needed = Math.max(0, Math.ceil(((certPct / 100) * Math.max(totalCount, closedCount)) - totalHonored));
  const hasBatches = activeBatches.length > 0;

  // هوكات لا يجوز أن تسبقها إرجاعات مبكرة (قاعدة React) — الفحص أدناه بعدها.
  const streakUrgent = gam != null && gam.weekStatus === 'tracking' && liveSess != null && !alreadyChecked;
  const isUpcomingToday = !liveSess && nextSess != null && sameDay(nextSess.startsAt, now);

  const mascotBehavior: FatenBehaviorState = !online
    ? 'offline'
    : liveSess && !alreadyChecked
    ? 'attention'
    : liveSess && alreadyChecked
    ? 'success'
    : streakUrgent
    ? 'streak_fire'
    : isUpcomingToday
    ? 'ready'
    : needed === 0 && totalHonored > 0
    ? 'achievement'
    : 'welcome';

  // نُبقي الاقتباس ثابتًا مع تغيّر الحالة (لا «قفزات» نصية أثناء التمرير) — ويُحدَّث
  // عند لمس المستخدم للشخصية فقط، أو مرّة واحدة عند أول ظهور.
  const spokenFor = useRef<string>('');
  useEffect(() => {
    if (spokenFor.current === mascotBehavior) return;
    spokenFor.current = mascotBehavior;
    setActiveMascotQuote(
      pickFatenLine(mascotBehavior, {
        name: firstName,
        streakWeeks: gam?.streak ?? 0,
        courseTitle: liveCourse?.title ?? nextCourse?.title,
        // الدقائق تُمرَّر فقط حين تكون مفهومة (< 90 دقيقة) — وإلا تختار فطن جملة
        // بلا أرقام بدل «محاضرتك بعد 4320 دقيقة» التي كانت تُربك المستخدم.
        minutes: nextItem && nextItem.msUntilStart > 0 && nextItem.msUntilStart < 90 * 60_000
          ? Math.max(1, Math.round(nextItem.msUntilStart / 60_000))
          : undefined,
        room: nextBatch?.room,
        neededForCert: needed,
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mascotBehavior]);

  if (!user) return null;


  const defaultMascotQuote = !online
    ? t('today.quoteOffline')
    : liveSess && !alreadyChecked
    ? t('today.quoteLiveNow', { course: liveCourse?.title ?? t('common.today') })
    : liveSess && alreadyChecked
    ? t('today.quoteChecked')
    : streakUrgent
    ? t('today.quoteStreakRisk')
    : isUpcomingToday
    ? t('today.quoteUpcoming', { time: formatTime(nextSess.startsAt, lang), room: nextBatch?.room ?? t('common.room') })
    : needed > 0
    ? tPlural(t as never, 'today.quoteCertGap', needed, { n: String(needed), pct: String(certPct) })
    : t('today.quoteGeneric');

  return (
    <Screen label={t('tabs.today')}>
      {/* Background gradient orb — زخرفة خالصة: بلا pointerEvents كانت تبتلع اللمس */}
      <View pointerEvents="none" style={{
        position: 'absolute', top: -80, right: -60,
        width: 300, height: 300, borderRadius: 150,
        backgroundColor: theme.orbPrimary,
      }} />

      {!online ? (
        <View style={{ backgroundColor: theme.warnSoft, padding: 8, marginTop: insets.top }}>
          <Txt variant="caption" color={theme.warn} align="center">{t('common.offlineBanner')}</Txt>
        </View>
      ) : null}
      <ScrollView
        contentContainerStyle={{ paddingTop: insets.top + spacing.s3, paddingBottom: spacing.s5 }}
        refreshControl={
          <RefreshControl
            refreshing={syncing}
            onRefresh={() => void refresh()}
            tintColor={theme.brand}
            colors={[theme.brand]}
          />
        }
      >
        {/* ── الهيدر ── */}
        <FadeIn index={0}>
          <Row between center style={{ paddingHorizontal: spacing.s5, marginBottom: spacing.s4 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('tabs.profile')}
              accessibilityHint={t('profile.edit')}
              onPress={() => tabs.setTab('profile')}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: spacing.s3,
                opacity: pressed ? 0.78 : 1,
                transform: [{ scale: pressed ? 0.97 : 1 }],
              })}
            >
              <Avatar name={user.fullName} color={user.avatarColor} size={50} ring={theme.brand} />
              <View>
                <Txt variant="caption" color={theme.textMuted} heading="h1">{greeting} 👋</Txt>
                <Row center gap={spacing.s1}>
                  <Txt variant="h3" numberOfLines={1} style={{ maxWidth: 180 }}>{firstName}</Txt>
                  <Icon name="chevron-forward" size={14} color={theme.textMuted} style={{ opacity: 0.6 }} />
                </Row>
              </View>
            </Pressable>
            <NotificationBell count={unreadCount} onPress={() => navigation.navigate('Notifications')} />
          </Row>
        </FadeIn>

        <View style={{ paddingHorizontal: spacing.s5, gap: spacing.s4 }}>
          {/* ── تميمة مسار التفاعلية («فطن») بلون مميز وتصميم ممتع بصرياً ── */}
          <FadeIn index={1}>
            <View
              style={{
                borderRadius: radii.xxl,
                overflow: 'hidden',
                borderWidth: 1.5,
                borderColor: isDark ? 'rgba(245, 158, 11, 0.42)' : 'rgba(217, 119, 6, 0.35)',
                backgroundColor: isDark ? 'rgba(32, 23, 50, 0.92)' : '#FFFBF0',
                shadowColor: isDark ? '#F59E0B' : '#D97706',
                shadowOffset: { width: 0, height: 8 },
                shadowOpacity: isDark ? 0.35 : 0.12,
                shadowRadius: 20,
                elevation: 6,
              }}
            >
              {/* تدرج بصري دافئ ومميز (Sunrise Amber / Twilight Aurora) */}
              <LinearGradient
                colors={
                  isDark
                    ? ['rgba(245, 158, 11, 0.18)', 'rgba(124, 58, 237, 0.16)', 'rgba(30, 27, 75, 0.7)']
                    : ['rgba(254, 243, 199, 0.85)', 'rgba(255, 237, 213, 0.6)', 'rgba(243, 232, 255, 0.45)']
                }
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={{ position: 'absolute', inset: 0 as any }}
                pointerEvents="none"
              />

              {/* الحافة العاكسة العلوية للزجاج بلون ذهبي دافئ */}
              <LinearGradient
                colors={['rgba(251, 191, 36, 0.65)', 'rgba(245, 158, 11, 0.2)', 'transparent']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2 }}
                pointerEvents="none"
              />

              {/* شعاع الحواف المشع المستوحى من Magic UI */}
              <BorderBeam
                size={140}
                duration={5500}
                borderWidth={2}
                colorFrom="#F59E0B"
                colorTo="#7C3AED"
                borderRadius={radii.xxl}
              />

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('a11y.mascotInteract')}
                onPress={() => {
                  impactLight();
                  setActiveMascotQuote(
                    nextTip() ||
                      pickFatenLine(mascotBehavior, {
                        name: firstName,
                        streakWeeks: gam?.streak ?? 0,
                        neededForCert: needed,
                      }),
                  );
                }}
                style={{
                  padding: spacing.s4,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: spacing.s4,
                }}
              >
                {/* منصة الصقر المضيئة */}
                <View
                  style={{
                    borderRadius: 44,
                    padding: 4,
                    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.14)' : 'rgba(245, 158, 11, 0.18)',
                    borderWidth: 1.5,
                    borderColor: isDark ? 'rgba(245, 158, 11, 0.38)' : 'rgba(245, 158, 11, 0.45)',
                    shadowColor: '#F59E0B',
                    shadowOpacity: 0.25,
                    shadowRadius: 10,
                    shadowOffset: { width: 0, height: 4 },
                  }}
                >
                  <MasarMascot
                    size={82}
                    behavior={mascotBehavior}
                    interactive={false}
                    hideFloatingBubble
                    liveliness="playful"
                  />
                </View>

                {/* المحتوى النصي وفقاعة الحوار */}
                <View style={{ flex: 1, gap: spacing.s2 }}>
                  <Row center gap={spacing.s2}>
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: spacing.s1,
                        backgroundColor: isDark ? 'rgba(245, 158, 11, 0.22)' : 'rgba(245, 158, 11, 0.25)',
                        paddingHorizontal: 8,
                        paddingVertical: 3,
                        borderRadius: radii.full,
                        borderWidth: 1,
                        borderColor: isDark ? 'rgba(245, 158, 11, 0.45)' : 'rgba(217, 119, 6, 0.35)',
                      }}
                    >
                      <Icon name="sparkles" size={12} color={isDark ? '#FBBF24' : '#B45309'} />
                      <Txt variant="micro" bold color={isDark ? '#FDE68A' : '#92400E'}>
                        {t('faten.newTip')}
                      </Txt>
                    </View>
                  </Row>

                  <Txt variant="bodyMed" bold color={isDark ? '#FFFFFF' : '#1F2937'}>
                    {liveSess && !alreadyChecked
                      ? t('today.fatenLive')
                      : liveSess && alreadyChecked
                      ? t('today.fatenChecked')
                      : streakUrgent
                      ? t('today.fatenStreak')
                      : isUpcomingToday
                      ? t('today.fatenUpcoming')
                      : t('today.fatenSays')}
                  </Txt>

                  {/* فقاعة الحديث الكاريكاتورية الأنيقة */}
                  <View
                    style={{
                      backgroundColor: isDark ? 'rgba(20, 16, 36, 0.88)' : 'rgba(255, 255, 255, 0.95)',
                      padding: 10,
                      borderRadius: radii.md,
                      borderWidth: 1,
                      borderColor: isDark ? 'rgba(245, 158, 11, 0.45)' : 'rgba(217, 119, 6, 0.4)',
                      shadowColor: '#000',
                      shadowOpacity: isDark ? 0.25 : 0.06,
                      shadowRadius: 8,
                      shadowOffset: { width: 0, height: 3 },
                    }}
                  >
                    <Txt
                      variant="caption"
                      color={isDark ? '#FDE68A' : '#92400E'}
                      style={{
                        lineHeight: 20,
                        fontWeight: '600',
                      }}
                    >
                      {activeMascotQuote || defaultMascotQuote}
                    </Txt>
                    <Row center gap={spacing.s1} style={{ marginTop: 5 }}>
                      <Icon name="sparkles" size={11} color={isDark ? '#FBBF24' : '#D97706'} />
                      <Txt variant="micro" color={isDark ? '#FCD34D' : '#B45309'} style={{ fontSize: 11 }}>
                        {t('today.tapQuote')}
                      </Txt>
                    </Row>
                  </View>
                </View>
              </Pressable>
            </View>
          </FadeIn>

          {/* Task-first: live check-in before KPIs (spec §06 / §44) */}
          {liveSess && !alreadyChecked ? (
            <FadeIn index={1}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${t('scanner.submit')}: ${liveSess.title}`}
                onPress={() => navigation.navigate('Scanner')}
              >
                <LinearGradient
                  colors={[theme.brandGradientFrom, theme.brandGradientTo]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={{
                    borderRadius: radii.xl,
                    padding: spacing.s4,
                    overflow: 'hidden',
                    shadowColor: theme.brand,
                    shadowOpacity: 0.3,
                    shadowRadius: 24,
                    shadowOffset: { width: 0, height: 12 },
                    elevation: 12,
                    position: 'relative',
                  }}
                >
                  {/* شعاع الحواف المشع المستوحى من Magic UI */}
                  <BorderBeam
                    size={150}
                    duration={5000}
                    borderWidth={2.5}
                    colorFrom="#FDE68A"
                    colorTo="#38BDF8"
                    borderRadius={radii.xl}
                  />

                  <Row center>
                    <View style={{ flex: 1, gap: spacing.s2, minWidth: 0 }}>
                      <Row center gap={spacing.s2}>
                        <Tag label={t('common.liveStatus')} color="#fff" bg="rgba(255,255,255,0.2)" icon="radio" />
                        <AnimatedShinyText shimmerColor="#FDE68A" style={{ color: '#FDE68A', fontSize: 12, fontWeight: '700' }}>
                          {`⚡ ${t('management.live')}`}
                        </AnimatedShinyText>
                      </Row>
                      <Txt variant="h2" color="#fff" numberOfLines={2}>{liveCourse?.title ?? ''}</Txt>
                      <Txt variant="caption" color="rgba(255,255,255,0.85)" numberOfLines={1}>{liveSess.title}</Txt>
                      <EndsInCountdown endsAt={checkinEndsAt} />
                      <Spacer size={spacing.s2} />
                      <View style={{
                        backgroundColor: 'rgba(255,255,255,0.2)',
                        borderRadius: radii.full,
                        paddingVertical: 10, paddingHorizontal: 16,
                        flexDirection: 'row', alignItems: 'center', gap: spacing.s2,
                        alignSelf: 'flex-start',
                      }}>
                        <Icon name="qr-code" size={18} color="#fff" />
                        <Txt variant="bodyMed" color="#fff">{t('today.checkInNow')}</Txt>
                      </View>
                    </View>
                    <Icon name="qr-code-outline" size={72} color="rgba(255,255,255,0.18)" style={{ marginStart: 6 }} />
                  </Row>
                </LinearGradient>
              </Pressable>
            </FadeIn>
          ) : null}

          {/* Confirmed attendance state (Calm reinforcement with liquid glass styling) */}
          {todayCheckedSession ? (
            <FadeIn index={1}>
              <View
                style={{
                  borderRadius: radii.xxl,
                  overflow: 'hidden',
                  borderWidth: 1.5,
                  borderColor: isDark ? 'rgba(16, 185, 129, 0.45)' : 'rgba(16, 185, 129, 0.35)',
                  backgroundColor: isDark ? 'rgba(6, 44, 31, 0.75)' : 'rgba(236, 253, 245, 0.95)',
                  shadowColor: '#10B981',
                  shadowOffset: { width: 0, height: 8 },
                  shadowOpacity: isDark ? 0.25 : 0.12,
                  shadowRadius: 18,
                  elevation: 6,
                  position: 'relative',
                  padding: spacing.s4,
                }}
              >
                <BorderBeam
                  size={140}
                  duration={6000}
                  borderWidth={2}
                  colorFrom="#10B981"
                  colorTo="#38BDF8"
                  borderRadius={radii.xxl}
                />
                <Row center between>
                  <View style={{ flex: 1, gap: spacing.s2, minWidth: 0 }}>
                    <Row center gap={spacing.s2}>
                      <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: theme.success, alignItems: 'center', justifyContent: 'center' }}>
                        <Icon name="checkmark" size={16} color="#FFFFFF" />
                      </View>
                      <Txt variant="caption" bold color={theme.success}>
                        {t('today.attendanceConfirmed')}
                      </Txt>
                    </Row>
                    <Txt variant="h3" color={theme.text} numberOfLines={1}>{checkedCourse?.title ?? liveCourse?.title ?? ''}</Txt>
                    <Txt variant="caption" color={theme.textSecondary} numberOfLines={1}>{todayCheckedSession.title}</Txt>
                    <Txt variant="micro" color={theme.textMuted}>
                      {t('today.attendanceConfirmedBody')}
                    </Txt>
                  </View>
                  <View style={{
                    width: 58, height: 58, borderRadius: 29,
                    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.22)' : 'rgba(16, 185, 129, 0.15)',
                    borderWidth: 1.5,
                    borderColor: isDark ? 'rgba(16, 185, 129, 0.4)' : 'rgba(16, 185, 129, 0.3)',
                    alignItems: 'center', justifyContent: 'center',
                  }}>
                    <Icon name="shield-checkmark" size={32} color={theme.success} />
                  </View>
                </Row>
              </View>
            </FadeIn>
          ) : null}
        </View>

        {gam ? (
          <FadeIn index={2}>
            <Row gap={spacing.s3} style={{ paddingHorizontal: spacing.s5, marginBottom: spacing.s4, marginTop: spacing.s3 }}>
              <StatBubble
                value={gam.streak}
                label={t('today.streakLabel')}
                icon={<Flame size={20} urgent={streakUrgent} />}
                color="#FF9F0A"
                onPress={() => navigation.navigate('Achievements')}
                onLongPress={handleFlameTap}
              />
              <StatBubble
                value={gam.points}
                label={t('today.pointsLabel')}
                icon={<Icon name="star" size={20} color={theme.certGold} />}
                color={theme.certGold}
                onPress={() => navigation.navigate('Wallet')}
              />
              <StatBubble
                value={gam.leagueXp > 0 && gam.leagueRank > 0 ? `#${gam.leagueRank}` : '—'}
                label={t(`tier.${gam.leagueTier}` as any)}
                icon={<Icon name="shield" size={20} color={leagueTierColors[gam.leagueTier]} />}
                color={leagueTierColors[gam.leagueTier]}
                onPress={() => navigation.navigate('League')}
              />
            </Row>
          </FadeIn>
        ) : null}

        <View style={{ paddingHorizontal: spacing.s5, gap: spacing.s4 }}>
          {/* ── ملخص النهاردة: أول ما تشوفه في الصفحة ── */}
          {day && hasBatches ? (
            <FadeIn index={2}>
              <DaySummaryCard db={db} userId={user.id} now={now} onPress={() => tabs.setTab('journey')} />
            </FadeIn>
          ) : null}

          {/* ── المحاضرة القادمة ── */}
          {nextSess && nextCourse ? (
            <FadeIn index={3}>
              <Card>
                <Row between center>
                  <Row center gap={spacing.s2}>
                    <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: nextItem?.session.status === 'live' ? theme.dangerSoft : theme.brandSoft, alignItems: 'center', justifyContent: 'center' }}>
                      <Icon name={nextItem?.session.status === 'live' ? 'radio' : 'calendar'} size={13} color={nextItem?.session.status === 'live' ? theme.danger : theme.brand} />
                    </View>
                    <Txt variant="caption" color={nextItem?.session.status === 'live' ? theme.danger : theme.brand}>
                      {nextItem?.session.status === 'live' ? t('day.liveBadge') : t('today.nextSession')}
                    </Txt>
                  </Row>
                  {/* عدّاد نسبي صادق: «بعد 10 دقايق» / «بكرة» / «بعد 3 أيام» */}
                  <Tag
                    label={startsIn(nextSess.startsAt, lang, now)}
                    color={nextItem?.msUntilStart != null && nextItem.msUntilStart < 60 * 60_000 ? theme.danger : theme.brand}
                    bg={(nextItem?.msUntilStart != null && nextItem.msUntilStart < 60 * 60_000 ? theme.danger : theme.brand) + '1A'}
                    icon="time"
                  />
                </Row>

                <View style={{ marginTop: spacing.s3, gap: spacing.s2 }}>
                  <Txt variant="h3">{nextCourse.title}</Txt>
                  <Txt variant="caption" color={theme.textSecondary}>{nextSess.title}</Txt>
                  <Row center gap={spacing.s3} wrap>
                    <Row center gap={spacing.s1}>
                      <Icon name="calendar-outline" size={14} color={theme.textMuted} />
                      <Txt variant="micro" color={theme.textMuted}>{relativeDayLabel(nextSess.startsAt, lang, now)}</Txt>
                    </Row>
                    <Row center gap={spacing.s1}>
                      <Icon name="time-outline" size={14} color={theme.textMuted} />
                      <Txt variant="micro" color={theme.textMuted}>{formatTime(nextSess.startsAt, lang)} · {formatDuration((nextSess.durationMin > 0 ? nextSess.durationMin : 90) * 60_000, lang)}</Txt>
                    </Row>
                    {nextBatch?.room ? (
                      <Row center gap={spacing.s1}>
                        <Icon name="location-outline" size={14} color={theme.textMuted} />
                        <Txt variant="micro" color={theme.textMuted}>{nextBatch.room}</Txt>
                      </Row>
                    ) : null}
                  </Row>
                </View>

                {/* FUNC-03: تصدير الموعد لملف تقويم (ICS) بضغطة واحدة */}
                <Btn
                  title={t('today.addToCalendar')}
                  variant="secondary"
                  size="sm"
                  icon="calendar-outline"
                  onPress={() => void addNextToCalendar()}
                  style={{ marginTop: spacing.s3, alignSelf: 'flex-start' }}
                />
              </Card>
            </FadeIn>
          ) : null}

          {/* ── التغذية الراجعة المعلّقة (خطة الإصلاح D4) ── */}
          {pendingFeedback.length > 0 ? (
            <FadeIn index={3}>
              <Card
                onPress={() => navigation.navigate('LectureFeedback', { sessionId: pendingFeedback[0].id })}
                accessibilityLabel={t('today.feedbackBanner')}
                accessibilityHint={t('feedback.submitHint')}
              >
                <Row between center>
                  <View style={{ flex: 1, gap: spacing.s2 }}>
                    <Row center gap={spacing.s2}>
                      <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: theme.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
                        <Icon name="chatbubble-ellipses" size={13} color={theme.accent} />
                      </View>
                      <Txt variant="caption" color={theme.accent}>{t('today.feedbackBanner')}</Txt>
                    </Row>
                    <Txt variant="h3">{pendingFeedback[0].title}</Txt>
                    <Txt variant="caption" color={theme.textSecondary}>
                      {pendingFeedback.length > 1
                        ? tPlural(t as never, 'today.feedbackCount', pendingFeedback.length)
                        : t('today.feedbackBody')}
                    </Txt>
                    <Btn
                      title={t('feedback.submit')}
                      variant="secondary"
                      size="sm"
                      icon="chatbubble-ellipses-outline"
                      onPress={() => navigation.navigate('LectureFeedback', { sessionId: pendingFeedback[0].id })}
                      style={{ marginTop: 6, alignSelf: 'flex-start' }}
                    />
                  </View>
                  <View style={{
                    width: 56, height: 56, borderRadius: 18,
                    backgroundColor: theme.accentSoft,
                    alignItems: 'center', justifyContent: 'center',
                  }}>
                    <Icon name="star" size={26} color={theme.accent} />
                  </View>
                </Row>
              </Card>
            </FadeIn>
          ) : null}

          {/* ── Bento: التقدم + الأهلية ── */}
          {hasBatches ? (
            <FadeIn index={4}>
              <Row gap={spacing.s3}>
                <Card style={{ flex: 1, alignItems: 'center', gap: spacing.s3, paddingVertical: 18 }}>
                  <StatRing size={90} stroke={8} progress={combinedPct / 100} color={combinedPct >= certPct ? theme.success : theme.brand}>
                    <Txt variant="h2" color={combinedPct >= certPct ? theme.success : theme.brand}>{combinedPct}%</Txt>
                  </StatRing>
                  <Txt variant="micro" color={theme.textMuted} align="center">{t('today.attendanceRate')}</Txt>
                </Card>
                <Card style={{ flex: 1, alignItems: 'center', gap: spacing.s2, justifyContent: 'center', paddingVertical: 18 }}>
                  <View style={{
                    width: 56, height: 56, borderRadius: 28,
                    backgroundColor: combinedPct >= certPct ? theme.successSoft : theme.warnSoft,
                    alignItems: 'center', justifyContent: 'center',
                  }}>
                    <Icon name={combinedPct >= certPct ? 'checkmark-circle' : 'ribbon-outline'} size={30} color={combinedPct >= certPct ? theme.success : theme.warn} />
                  </View>
                  <Txt variant="caption" color={combinedPct >= certPct ? theme.success : theme.warn} align="center">
                    {combinedPct >= certPct ? t('today.eligible') : tPlural(t as never, 'today.needMore', needed, { x: String(needed) })}
                  </Txt>
                  <Txt variant="micro" color={theme.textMuted} align="center">
                    {t('journey.sessionXofY', { x: closedCount, y: totalCount })}
                  </Txt>
                </Card>
              </Row>
            </FadeIn>
          ) : null}

          {/* ── السلسلة الأسبوعية: أهم مشعر تحفيزي — يظهر قبل أي شيء آخر ── */}
          <FadeIn index={2}>
            <StreakHero compact onProtect={() => tabs.setTab('journey')} />
          </FadeIn>

          {/* ── أقرب شارة: أرقام حقيقية (باقي كام بالظبط من إيه) ── */}
          {near ? (
            <FadeIn index={5}>
              <NearestBadgeCard db={db} userId={user.id} near={near} onPress={() => navigation.navigate('Achievements')} />
            </FadeIn>
          ) : null}

          {/* ── حالة فارغة: لا كورسات ── */}
          {myEnrollmentCount === 0 ? (
            <FadeIn index={2}>
              <Card style={{ alignItems: 'center', paddingVertical: spacing.s8, gap: spacing.s3 }}>
                <MasarMascot size={110} mode="encouraging" interactive />
                <Txt variant="h2" align="center">{t('today.emptyTitle')}</Txt>
                <Spacer size={spacing.s2} />
                <Btn title={t('today.exploreCta')} icon="compass" onPress={() => tabs.setTab('explore')} />
              </Card>
            </FadeIn>
          ) : null}

          {/* ── وصول سريع ── */}
          <FadeIn index={6}>
            <Txt variant="h3" style={{ marginTop: 6, marginBottom: 10 }}>{t('today.quickActions')}</Txt>
            <AutoGrid gap={spacing.s3} minColumnWidth={layout.minColumn.action}>
              <QuickAction icon="shield-half" label={t('excuses.title')} color={theme.info} onPress={() => navigation.navigate('Excuses')} />
              <QuickAction icon="ribbon" label={t('certs.title')} color={theme.certGold} onPress={() => navigation.navigate('Certificates')} />
              <QuickAction icon="wallet" label={t('wallet.title')} color={theme.success} onPress={() => navigation.navigate('Wallet')} />
              <QuickAction icon="trophy" label={t('league.title')} color={theme.warn} onPress={() => navigation.navigate('League')} />
            </AutoGrid>
          </FadeIn>
        </View>

        {showEasterEgg && (
          <FadeIn>
            <Card style={{ alignItems: 'center', padding: 20, marginHorizontal: spacing.s5, marginBottom: spacing.s4, borderColor: theme.certGold, borderWidth: 2 }}>
              <Txt variant="h2" align="center">{t('today.secretTitle')}</Txt>
              <Spacer size={spacing.s2} />
              <Txt variant="body" color={theme.textSecondary} align="center">{t('today.secretBody')}</Txt>
            </Card>
          </FadeIn>
        )}
      </ScrollView>
    </Screen>
  );
}

/**
 * عدّاد انتهاء التسجيل — نبضة 1 ثانية معزولة هنا بدل الشاشة كاملة:
 * كانت الشاشة كلها (كارت التميمة + الكوؤك أكشنز + القوائم) تُعاد رسمها كل
 * ثانية طوال الجلسة الحية لهذا السطر وحده.
 */
function EndsInCountdown({ endsAt }: { endsAt: number }) {
  const { t, lang } = useI18n();
  const now = useNow(1_000);
  return (
    <Txt variant="micro" color="rgba(255,255,255,0.65)">
      {t('today.endsIn')}: {formatDuration(endsAt - now, lang)}
    </Txt>
  );
}

function QuickAction({ icon, label, color, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; color: string; onPress: () => void }) {
  const { theme, isDark } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({ flex: 1, opacity: pressed ? 0.8 : 1, transform: [{ scale: pressed ? 0.96 : 1 }] })}
    >
      <Card style={{ alignItems: 'center', gap: spacing.s2, paddingVertical: 16 }}>
        <View style={{
          width: 46, height: 46, borderRadius: 14,
          backgroundColor: color + '1A',
          alignItems: 'center', justifyContent: 'center',
        }}>
          <Icon name={icon} size={22} color={color} />
        </View>
        <Txt variant="micro" align="center">{label}</Txt>
      </Card>
    </Pressable>
  );
}
