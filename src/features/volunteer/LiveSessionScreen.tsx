/**
 * features/volunteer — S32 الجلسة الحية (شاشة البروجكتور).
 * QR دوّار كل 25 ثانية + كود احتياطي + عداد حضور حي + آخر الواصلين
 * + رصد يدوي بسبب إلزامي + إنهاء ← تقرير 3 حقول + محاسبة تلقائية + كشف تقرير مفصل.
 */
import React, { useEffect, useState } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { StatusBar } from 'expo-status-bar';
import QRCode from 'react-native-qrcode-svg';
import Svg, { Circle } from 'react-native-svg';
import { useApp } from '../../data/store';
import { batchOf, batchStudents, courseOf, instructorBatches, profileOf, sessionsOfBatch } from '../../data/engine';
import {
  closeTrainingSession, getSessionQrPayload, manualMarkAttendance,
  startTrainingSession, getBatchRoster, notifySessionAbsentees, type SessionQrPayload,
} from '../../data/actions';
import { QR_ROTATION_MS } from '../../data/rules';
import { useTheme } from '../../design/theme';
import { useI18n } from '../../i18n';
import {
  AutoGrid, Avatar, Btn, Card, CountUp, Empty, FadeIn, Header, Input, LiveRegion, Row, Screen, Sheet,
  Spacer, Tag, Txt,
} from '../../design/components';
import { BorderBeam } from '../../design/components/BorderBeam';
import { CelebrationModal } from '../../design/celebrations';
import { layout, radii, spacing } from '../../design/tokens';
import { bidiIsolate, formatTime } from '../../shared/format';
import { matchesSearch } from '../../shared/search';
import { enterFullscreen, exitFullscreen, useWakeLock } from '../../shared/kiosk';
import { TrainingSession } from '../../data/types';
import { Icon } from '../../design/icons';
import { useNavigation } from '@react-navigation/native';

export function LiveSessionScreen() {
  const { t, lang } = useI18n();
  const { theme, isDark } = useTheme();
  const nav = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { db, user, refresh, toast } = useApp();
  const [starting, setStarting] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [endConfirm, setEndConfirm] = useState(false);
  const [reportStep, setReportStep] = useState(false);
  const [done, setDone] = useState('');
  const [planned, setPlanned] = useState('');
  const [challenges, setChallenges] = useState('');
  const [closing, setClosing] = useState(false);
  const [closedSummary, setClosedSummary] = useState<null | { present: number; absent: number; total: number }>(null);
  const [closedSessionReport, setClosedSessionReport] = useState<null | {
    session: TrainingSession;
    summary: { present: number; late: number; absent: number; excused: number; total: number };
    report: { done: string; planned: string; challenges: string };
    closedAt: number;
  }>(null);
  const [qrPayload, setQrPayload] = useState<SessionQrPayload | null>(null);
  // FUNC-06: وضع الكشك — يخفي الواجهة كلها ويعرض الرمز بحجم كبير مع منع النوم.
  const [kiosk, setKiosk] = useState(false);
  const wakeStatus = useWakeLock(kiosk);

  // شاشة البروجكتور يجب ألا تنطفئ في منتصف الحضور — KeepAwake طوال وجود جلسة حية.
  const hasLive = Boolean(
    user && db.sessions.some((s) => s.status === 'live'
      && db.batches.some((b) => b.id === s.batchId && b.instructorId === user.id)),
  );
  useEffect(() => {
    if (Platform.OS === 'web' || !hasLive) return;
    void activateKeepAwakeAsync('masar-live-session').catch(() => {});
    return () => { void deactivateKeepAwake('masar-live-session').catch(() => {}); };
  }, [hasLive]);

  const isManager = user?.role === 'admin' || user?.role === 'supervisor';
  const myBatches = user ? instructorBatches(db, user.id) : [];
  const effectiveBatches = isManager ? (myBatches.length > 0 ? myBatches : db.batches.filter((b) => b.status !== 'archived')) : myBatches;
  const myLive = db.sessions.find((s) => s.status === 'live' && effectiveBatches.some((b) => b.id === s.batchId)) ?? (isManager ? db.sessions.find((s) => s.status === 'live') : undefined);
  const batchesWithScheduled = effectiveBatches.filter((b) => db.sessions.some((s) => s.batchId === b.id && s.status === 'scheduled'));

  // الخادم وحده يولّد التوقيع والكود الاحتياطي؛ لا تصل بذرة QR للعميل.
  useEffect(() => {
    if (!myLive) {
      setQrPayload(null);
      return;
    }
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const payload = await getSessionQrPayload(myLive.id);
        if (!active) return;
        setQrPayload(payload);
        const delay = Math.max(800, Math.min(QR_ROTATION_MS, payload.expires_at - Date.now() + 150));
        timer = setTimeout(() => { void load(); }, delay);
      } catch (error) {
        if (active) {
          toast((error as Error).message, 'error');
          timer = setTimeout(() => { void load(); }, 5000);
        }
      }
    };
    void load();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [myLive?.id, toast]);

  if (!user) return null;

  const startBatch = async (batchId: string) => {
    setStarting(true);
    try {
      await startTrainingSession(batchId);
      await refresh(['sessions']);
      toast(t('common.liveStatus'), 'success');
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setStarting(false);
    }
  };

  const endAndReport = async () => {
    if (!myLive) return;
    setClosing(true);
    const reportData = { done: done.trim(), planned: planned.trim(), challenges: challenges.trim(), submittedAt: Date.now() };
    const closingLiveSession = myLive;
    try {
      const summary = await closeTrainingSession(myLive.id, reportData);
      await refresh(['sessions', 'attendance']);
      setReportStep(false);
      setEndConfirm(false);
      setClosedSummary({ present: summary.present + summary.late, absent: summary.absent, total: summary.total });
      setClosedSessionReport({
        session: closingLiveSession,
        summary,
        report: reportData,
        closedAt: Date.now(),
      });
      toast(t('live.closedSnack'), 'success');
      toast(t('report.sent'), 'success');
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setClosing(false);
    }
  };

  // ── الحالة 1: لا توجد جلسة حية ──
  if (!myLive) {
    return (
      <Screen label={t('live.title')}>
        <Header title={t('live.title')} />
        <ScrollView contentContainerStyle={{ padding: spacing.s5, gap: spacing.s3, alignItems: 'center', paddingBottom: spacing.s5 }}>
          <Empty emoji="🎬" title={closedSummary ? `${t('live.closedSnack')}` : t('vtoday.noSessionToday')} />
          {closedSummary ? (
            <Card style={{ alignSelf: 'stretch' }}>
              <Row center gap={spacing.s3} wrap style={{ justifyContent: 'center' }}>
                <View style={{ alignItems: 'center' }}>
                  <Txt variant="display" color={theme.success}>{closedSummary.present}</Txt>
                  <Txt variant="caption" color={theme.textMuted}>{t('history.present')}</Txt>
                </View>
                <Txt variant="display" color={theme.textMuted}>/</Txt>
                <View style={{ alignItems: 'center' }}>
                  <Txt variant="display">{closedSummary.total}</Txt>
                  <Txt variant="caption" color={theme.textMuted}>{t('common.students')}</Txt>
                </View>
                <View style={{ alignItems: 'center', marginStart: 12 }}>
                  <Txt variant="display" color={theme.danger}>{closedSummary.absent}</Txt>
                  <Txt variant="caption" color={theme.textMuted}>{t('history.absent')}</Txt>
                </View>
              </Row>
              {closedSessionReport ? (
                <View style={{ marginTop: 12, gap: spacing.s2 }}>
                  <Btn
                    title={t('live.viewReport')}
                    variant="primary"
                    icon="document-text"
                    full
                    onPress={() => setReportStep(true)}
                  />
                  {/* خطة الإصلاح D5 — تقرير التغذية الراجعة (تجميعات مجهولة) */}
                  <Btn
                    title={t('report.satisfaction')}
                    variant="secondary"
                    icon="chatbubble-ellipses"
                    full
                    onPress={() => nav.navigate('LectureReport', { sessionId: closedSessionReport.session.id })}
                  />
                </View>
              ) : null}
            </Card>
          ) : null}
          {batchesWithScheduled.length > 0 ? (
            <View style={{ alignSelf: 'stretch', gap: spacing.s3 }}>
              <Txt variant="h3">{t('live.readyBatches')}</Txt>
              {batchesWithScheduled.map((b) => {
                const course = courseOf(db, b.courseId);
                const nextSess = sessionsOfBatch(db, b.id).find((s) => s.status === 'scheduled');
                if (!nextSess) return null;
                return (
                  <Card key={b.id} style={{ alignSelf: 'stretch' }}>
                    <Row center gap={spacing.s3}>
                      <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: course ? course.color + '22' : theme.brandSoft, alignItems: 'center', justifyContent: 'center' }}>
                        <Icon name="play" size={22} color={course ? course.color : theme.brand} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Txt variant="h3">{nextSess.title}</Txt>
                        <Txt variant="caption" color={theme.textSecondary}>
                          {course?.title} · {b.room} · {formatTime(nextSess.startsAt, lang)}
                        </Txt>
                      </View>
                    </Row>
                    <Spacer size={spacing.s3} />
                    <Btn
                      title={t('live.startSessionN', { x: nextSess.seq })}
                      size="md"
                      full
                      loading={starting}
                      onPress={() => startBatch(b.id)}
                      icon="play"
                    />
                  </Card>
                );
              })}
            </View>
          ) : null}
        </ScrollView>

        {/* نافذة التقرير التفصيلي بعد الإغلاق */}
        {closedSessionReport ? (
          <DetailedSessionReportSheet
            visible={Boolean(closedSessionReport && reportStep)}
            data={closedSessionReport}
            onClose={() => setReportStep(false)}
          />
        ) : null}
        {renderClosedModal()}
      </Screen>
    );
  }

  // ── الحالة 2: جلسة حية — شاشة العرض ──
  const batch = batchOf(db, myLive.batchId)!;
  const course = courseOf(db, batch.courseId)!;
  const token = qrPayload?.token ?? '';
  const code = qrPayload?.backup_code ?? '••••••';
  const students = batchStudents(db, batch.id);
  const rows = db.attendance.filter((a) => a.sessionId === myLive.id && a.status !== 'absent');
  const recent = [...rows].sort((a, b) => (b.checkedInAt ?? 0) - (a.checkedInAt ?? 0)).slice(0, 4);

  const enterKiosk = () => {
    setKiosk(true);
    void enterFullscreen();
  };
  const leaveKiosk = () => {
    setKiosk(false);
    void exitFullscreen();
  };

  const wakeLabel = wakeStatus === 'active'
    ? t('kiosk.wakeOn')
    : wakeStatus === 'unsupported'
      ? t('kiosk.wakeUnsupported')
      : t('kiosk.wakeDenied');

  if (kiosk) {
    return (
      <Screen label={myLive.title} style={{ flex: 1, backgroundColor: '#05070F', alignItems: 'center', justifyContent: 'center', padding: spacing.s5, gap: spacing.s5 }}>
        <StatusBar hidden />
        <Txt variant="h2" color="#F1F5F9" align="center">{myLive.title}</Txt>
        <View style={{ backgroundColor: '#ffffff', padding: 20, borderRadius: 28 }}>
          {token ? <QRCode value={token} size={320} /> : <Icon name="sync" size={96} color={theme.brand} />}
        </View>
        <Txt variant="display" color="#F8FAFC" bold style={{ letterSpacing: 10, fontSize: 40 }}>{bidiIsolate(code)}</Txt>
        <LiveRegion politeness="polite">
          <Row center gap={spacing.s3}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: '#4ADE80' }} />
            <Txt variant="caption" color="#A8B0C2">{t('live.attendanceNow')}: {rows.length} / {students.length}</Txt>
          </Row>
        </LiveRegion>
        <Txt variant="micro" color={wakeStatus === 'active' ? '#4ADE80' : theme.warn} align="center">{wakeLabel}</Txt>
        <Btn title={t('kiosk.exit')} variant="secondary" icon="contract" onPress={leaveKiosk} accessibilityHint={t('kiosk.exitHint')} />
      </Screen>
    );
  }

  return (
    <Screen label={myLive.title} style={{ flex: 1, backgroundColor: isDark ? theme.bg : '#0E1230' }}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: spacing.s5, paddingTop: insets.top + spacing.s3, paddingBottom: spacing.s5, gap: spacing.s4 }}>
        {/* رأس الجلسة */}
        <FadeIn index={0}>
          <Row between center>
            <View style={{ flex: 1 }}>
              <Row center gap={spacing.s2}>
                <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: '#4ADE80' }} />
                <Txt variant="caption" color="#4ADE80">{t('common.liveStatus')}</Txt>
              </Row>
              <Txt variant="h1" color="#F1F5F9">{myLive.title}</Txt>
              <Txt variant="caption" color="#A8B0C2">{course.title} · {batch.room}</Txt>
            </View>
          </Row>
        </FadeIn>

        <Row gap={spacing.s4} style={{ alignItems: 'stretch' }} wrap>
          {/* QR العملاق بتصميم Liquid Glass وفخامة شاشات العرض */}
          <FadeIn index={1} style={{ flexGrow: 1, minWidth: 290 }}>
            <Card
              color={isDark ? 'rgba(30, 41, 59, 0.75)' : 'rgba(255, 255, 255, 0.95)'}
              style={{
                borderColor: isDark ? 'rgba(56, 189, 248, 0.35)' : 'rgba(56, 189, 248, 0.45)',
                alignItems: 'center',
                paddingVertical: 26,
                gap: spacing.s4,
                position: 'relative',
                overflow: 'hidden',
                shadowColor: '#38BDF8',
                shadowOffset: { width: 0, height: 8 },
                shadowOpacity: isDark ? 0.25 : 0.12,
                shadowRadius: 20,
                elevation: 8,
              }}
            >
              <BorderBeam
                size={160}
                duration={5000}
                borderWidth={2.5}
                colorFrom="#38BDF8"
                colorTo="#818CF8"
                borderRadius={radii.xl}
              />

              <View style={{ position: 'relative', alignItems: 'center', justifyContent: 'center' }}>
                <RingCountdown expiresAt={qrPayload?.expires_at} size={238} />
                <View style={{
                  backgroundColor: '#ffffff',
                  padding: 16,
                  borderRadius: 22,
                  shadowColor: '#000000',
                  shadowOffset: { width: 0, height: 6 },
                  shadowOpacity: 0.18,
                  shadowRadius: 14,
                  elevation: 6,
                }}>
                  {token ? <QRCode value={token} size={176} /> : <Icon name="sync" size={64} color={theme.brand} />}
                </View>
              </View>

              {/* الرمز الاحتياطي المكون من 6 أرقام بخط عريض وواضح جداً */}
              <View
                style={{
                  backgroundColor: isDark ? 'rgba(15, 23, 42, 0.85)' : 'rgba(241, 245, 249, 0.95)',
                  borderRadius: radii.md,
                  borderWidth: 1.5,
                  borderColor: isDark ? 'rgba(56, 189, 248, 0.4)' : 'rgba(203, 213, 225, 0.8)',
                  paddingHorizontal: 16,
                  paddingVertical: 8,
                  alignItems: 'center',
                  gap: spacing.s1,
                  shadowColor: '#000',
                  shadowOpacity: 0.1,
                  shadowRadius: 6,
                }}
              >
                <Row center gap={spacing.s2}>
                  <Icon name="keypad" size={16} color={isDark ? '#38BDF8' : theme.brand} />
                  <Txt variant="micro" color={isDark ? '#94A3B8' : theme.textSecondary} bold>
                    {t('live.codeLabel')} (في حال تعذر مسح الكاميرا):
                  </Txt>
                </Row>
                <Txt variant="numberHero" color={isDark ? '#F8FAFC' : '#0F172A'} style={{ letterSpacing: 8 }}>
                  {bidiIsolate(code)}
                </Txt>
              </View>
            </Card>
          </FadeIn>

          {/* العداد الحي + آخر الواصلين */}
          <FadeIn index={2} style={{ flexGrow: 1, minWidth: 280 }}>
            <View style={{ gap: spacing.s3 }}>
              <LiveRegion politeness="polite">
                <Card color="rgba(255,255,255,0.06)" style={{ borderColor: 'rgba(255,255,255,0.1)', alignItems: 'center', paddingVertical: 20 }}>
                  <Txt variant="caption" color="#A8B0C2">{t('live.attendanceNow')}</Txt>
                  <Row center gap={spacing.s2} style={{ alignItems: 'flex-end' }}>
                    <CountUp value={rows.length} variant="display" color="#4ADE80" />
                    <Txt variant="h2" color="#5B6478" style={{ marginBottom: 4 }}>{t('live.of')} {students.length}</Txt>
                  </Row>
                  <View style={{ alignSelf: 'stretch', marginTop: 8 }}>
                    <View style={{ height: 8, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.1)', overflow: 'hidden' }}>
                      <View style={{ height: 8, width: `${Math.round((rows.length / Math.max(students.length, 1)) * 100)}%`, backgroundColor: '#4ADE80' }} />
                    </View>
                  </View>
                </Card>
              </LiveRegion>

              <Card color="rgba(255,255,255,0.06)" style={{ borderColor: 'rgba(255,255,255,0.1)' }}>
                <Txt variant="caption" color="#A8B0C2" style={{ marginBottom: 8 }}>{t('live.recentArrivals')}</Txt>
                {recent.length === 0 ? (
                  <Txt variant="caption" color="#5B6478">{t('live.waiting')}</Txt>
                ) : (
                  <View style={{ gap: spacing.s2 }}>
                    {recent.map((r) => {
                      const st = profileOf(db, r.userId);
                      if (!st) return null;
                      return (
                        <Row key={r.userId} center gap={spacing.s2}>
                          <Avatar name={st.fullName} color={st.avatarColor} size={32} />
                          <View style={{ flex: 1 }}>
                            <Txt variant="caption" color="#F1F5F9">{st.fullName}</Txt>
                          </View>
                          <Tag
                            label={r.status === 'late' ? t('history.late') : t('history.present')}
                            color={r.status === 'late' ? theme.warn : '#4ADE80'}
                            bg="rgba(255,255,255,0.08)"
                            icon={r.method === 'manual' ? 'hand-left' : r.method === 'code' ? 'keypad' : 'qr-code'}
                          />
                        </Row>
                      );
                    })}
                  </View>
                )}
              </Card>
            </View>
          </FadeIn>
        </Row>

        {/* أزرار التحكم */}
        <FadeIn index={3}>
          <Row gap={spacing.s3} wrap>
            <Btn title={t('live.manualMark')} variant="secondary" icon="hand-left" onPress={() => setManualOpen(true)} />
            <Btn
              title={t('kiosk.enter')}
              variant="secondary"
              icon="expand"
              onPress={enterKiosk}
              accessibilityHint={t('kiosk.enterHint')}
            />
            <View style={{ flex: 1 }} />
            <Btn title={t('live.endSession')} variant="danger" icon="stop-circle" onPress={() => setEndConfirm(true)} />
          </Row>
        </FadeIn>
      </ScrollView>

      {/* تأكيد الإنهاء */}
      <Sheet visible={endConfirm && !reportStep} onClose={() => setEndConfirm(false)} title={t('live.endSession')}>
        <View style={{ gap: spacing.s3 }}>
          <Row center gap={spacing.s3}>
            <Icon name="warning" size={26} color={theme.warn} />
            <Txt variant="body" color={theme.textSecondary} style={{ flex: 1 }}>{t('live.endConfirm')}</Txt>
          </Row>
          <Row gap={spacing.s3}>
            <Btn title={t('common.confirm')} variant="danger" onPress={() => setReportStep(true)} />
            <Btn title={t('common.cancel')} variant="ghost" onPress={() => setEndConfirm(false)} />
          </Row>
        </View>
      </Sheet>

      {/* تقرير الجلسة — 3 حقول فقط */}
      <Sheet visible={reportStep && !closedSessionReport} onClose={() => {}} title={`${t('report.title')} — ${myLive.title}`}>
        <ScrollView>
          <View style={{ gap: spacing.s3 }}>
            <Card>
              <Row center gap={spacing.s2}>
                <Icon name="people" size={16} color={theme.brand} />
                <Txt variant="bodyMed">{t('report.summary', { x: rows.length, y: students.length })}</Txt>
              </Row>
            </Card>
            <Input label={`✍️ ${t('report.done')}`} value={done} onChange={setDone} multiline />
            <Input label={`📌 ${t('report.planned')}`} value={planned} onChange={setPlanned} multiline />
            <Input label={`⚠️ ${t('report.challenges')}`} value={challenges} onChange={setChallenges} multiline />
            <Btn title={t('report.submit')} size="lg" full loading={closing} onPress={endAndReport} icon="send" />
          </View>
        </ScrollView>
      </Sheet>

      {/* الرصد اليدوي */}
      <ManualMarkSheet visible={manualOpen} onClose={() => setManualOpen(false)} session={myLive} />
      {renderClosedModal()}
    </Screen>
  );

  function renderClosedModal() {
    return (
      <CelebrationModal
        visible={closedSummary != null && !reportStep}
        onClose={() => setClosedSummary(null)}
        title={t('live.closedSnack')}
        subtitle={closedSummary ? t('report.summary', { x: closedSummary.present, y: closedSummary.total }) : undefined}
        emoji="📋"
      />
    );
  }
}

// ── شاشة تقرير المحاضرة المفصل ──
export function DetailedSessionReportSheet({
  visible,
  data,
  onClose,
}: {
  visible: boolean;
  data: {
    session: TrainingSession;
    summary: { present: number; late: number; absent: number; excused: number; total: number };
    report: { done: string; planned: string; challenges: string };
    closedAt: number;
  };
  onClose: () => void;
}) {
  const { db, toast, refresh } = useApp();
  const { t, lang } = useI18n();
  const { theme } = useTheme();
  const batch = batchOf(db, data.session.batchId);
  const course = batch ? courseOf(db, batch.courseId) : undefined;
  const attRows = db.attendance.filter((a) => a.sessionId === data.session.id);
  const [notifying, setNotifying] = useState(false);

  const durationMin = data.session.startedAt
    ? Math.round((data.closedAt - data.session.startedAt) / 60000)
    : data.session.durationMin;

  return (
    <Sheet visible={visible} onClose={onClose} title={t('live.reportTitle', { title: data.session.title })}>
      <ScrollView contentContainerStyle={{ paddingBottom: 30, gap: spacing.s3 }} showsVerticalScrollIndicator={false}>
        {/* معلومات المحاضرة */}
        <Card>
          <Txt variant="h2">{course?.title ?? t('batches.courseFallback')}</Txt>
          <Txt variant="caption" color={theme.textSecondary}>
            {t('live.sessionMeta', { seq: data.session.seq, room: batch?.room ?? t('common.room'), min: durationMin })}
          </Txt>
          <Spacer size={spacing.s2} />
          <Row center gap={spacing.s3}>
            <Txt variant="micro" color={theme.textMuted}>
              {t('live.startedAt', { time: data.session.startedAt ? formatTime(data.session.startedAt, lang) : '—' })}
            </Txt>
            <Txt variant="micro" color={theme.textMuted}>
              {t('live.closedAt', { time: formatTime(data.closedAt, lang) })}
            </Txt>
          </Row>
        </Card>

        {/* إحصائيات الحضور */}
        <AutoGrid gap={spacing.s2} minColumnWidth={layout.minColumn.stat}>
          <Card style={{ flex: 1, alignItems: 'center', padding: 10 }}>
            <Txt variant="h2" color={theme.success}>{data.summary.present + data.summary.late}</Txt>
            <Txt variant="micro" color={theme.textMuted}>{t('history.present')}</Txt>
          </Card>
          <Card style={{ flex: 1, alignItems: 'center', padding: 10 }}>
            <Txt variant="h2" color={theme.danger}>{data.summary.absent}</Txt>
            <Txt variant="micro" color={theme.textMuted}>{t('history.absent')}</Txt>
          </Card>
          <Card style={{ flex: 1, alignItems: 'center', padding: 10 }}>
            <Txt variant="h2" color={theme.brand}>{data.summary.total}</Txt>
            <Txt variant="micro" color={theme.textMuted}>{t('common.students')}</Txt>
          </Card>
        </AutoGrid>

        {/* التقرير التدريبي الثلاثي */}
        {(data.report.done || data.report.planned || data.report.challenges) ? (
          <Card style={{ gap: spacing.s2 }}>
            <Txt variant="h3">{t('live.trainerReport')}</Txt>
            {data.report.done ? (
              <View>
                <Txt variant="micro" color={theme.textMuted}>✍️ {t('report.done')}</Txt>
                <Txt variant="body">{data.report.done}</Txt>
              </View>
            ) : null}
            {data.report.planned ? (
              <View>
                <Txt variant="micro" color={theme.textMuted}>📌 {t('report.planned')}</Txt>
                <Txt variant="body">{data.report.planned}</Txt>
              </View>
            ) : null}
            {data.report.challenges ? (
              <View>
                <Txt variant="micro" color={theme.textMuted}>⚠️ {t('report.challenges')}</Txt>
                <Txt variant="body">{data.report.challenges}</Txt>
              </View>
            ) : null}
          </Card>
        ) : null}

        {/* كشف الحاضرين الفعلي */}
        <Card noPad>
          <View style={{ padding: 12, borderBottomWidth: 1, borderBottomColor: theme.line }}>
            <Txt variant="h3">{t('live.rosterCount', { x: attRows.length })}</Txt>
          </View>
          {attRows.length === 0 ? (
            <View style={{ padding: 16 }}>
              <Txt variant="caption" color={theme.textMuted} align="center">{t('live.noRecords')}</Txt>
            </View>
          ) : (
            attRows.map((att, i) => {
              const st = profileOf(db, att.userId);
              return (
                <Row key={att.userId} center gap={spacing.s3} style={{ padding: 12, borderBottomWidth: i < attRows.length - 1 ? 1 : 0, borderBottomColor: theme.line }}>
                  <Avatar name={st?.fullName ?? t('management.studentFallback')} color={st?.avatarColor ?? theme.brand} size={36} />
                  <View style={{ flex: 1 }}>
                    <Txt variant="bodyMed">{st?.fullName ?? t('management.studentFallback')}</Txt>
                    <Txt variant="micro" color={theme.textMuted}>
                      {st?.phone ? `${st.phone} · ` : ''}
                      {att.method === 'manual' ? t('live.methodManual') : att.method === 'code' ? t('live.methodCode') : t('live.methodQr')}
                      {att.checkedInAt ? ` · ${formatTime(att.checkedInAt, lang)}` : ''}
                    </Txt>
                  </View>
                  <Tag
                    label={att.status === 'late' ? t('history.late') : att.status === 'excused' ? t('history.excused') : t('history.present')}
                    color={att.status === 'late' ? theme.warn : att.status === 'excused' ? theme.info : theme.success}
                    bg={att.status === 'late' ? theme.warnSoft : att.status === 'excused' ? theme.brandSoft : theme.successSoft}
                  />
                </Row>
              );
            })
          )}
        </Card>

        {data.summary.absent > 0 ? (
          <Btn
            title={t('sess.notifyAbsentees', { x: data.summary.absent })}
            variant="secondary"
            icon="notifications"
            loading={notifying}
            onPress={async () => {
              setNotifying(true);
              try {
                const res = await notifySessionAbsentees(data.session.id);
                toast(t('sess.absenteesNotified', { x: res.notified }), 'success');
                await refresh(['notifications']);
              } catch (e) {
                toast((e as Error).message, 'error');
              } finally {
                setNotifying(false);
              }
            }}
            full
          />
        ) : null}

        <Btn title={t('live.closeReport')} size="lg" full variant="ghost" onPress={onClose} />
      </ScrollView>
    </Sheet>
  );
}

// ── حلقة عداد التدوير ──
// النبضة الداخلية (500ms) هنا بدل الشاشة كاملة — كانت كل الشاشة (بما فيها QR
// والقوائم) تُعاد رسمها مرتين في الثانية لهذا المقياس وحده.
function RingCountdown({ expiresAt, size }: { expiresAt?: number; size: number }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (expiresAt === undefined) return;
    const iv = setInterval(() => setTick((x) => x + 1), 500);
    return () => clearInterval(iv);
  }, [expiresAt]);
  const stroke = 5;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const progress = expiresAt !== undefined
    ? Math.max(0, Math.min(1, (expiresAt - Date.now()) / QR_ROTATION_MS))
    : 0;
  const p = Math.max(0, Math.min(1, progress));
  return (
    <View style={{ position: 'absolute', width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke="rgba(255,255,255,0.12)" strokeWidth={stroke} fill="none" />
        <Circle
          cx={size / 2} cy={size / 2} r={r}
          stroke={p > 0.25 ? '#8B5CF6' : '#EF4444'}
          strokeWidth={stroke} fill="none"
          strokeDasharray={`${circ} ${circ}`}
          strokeDashoffset={circ * (1 - p)}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
    </View>
  );
}

// ── ورقة الرصد اليدوي (S33) ──
function ManualMarkSheet({ visible, onClose, session }: { visible: boolean; onClose: () => void; session: TrainingSession }) {
  const { t } = useI18n();
  const { theme } = useTheme();
  const { db, user, refresh, toast } = useApp();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [status, setStatus] = useState<'present' | 'late'>('present');
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);
  const [rosterStudents, setRosterStudents] = useState<any[]>([]);
  const [loadingRoster, setLoadingRoster] = useState(false);

  const localStudents = user ? batchStudents(db, session.batchId) : [];

  useEffect(() => {
    if (visible && user) {
      let active = true;
      const load = async () => {
        setLoadingRoster(true);
        try {
          const res = await getBatchRoster(session.batchId);
          if (active && res.students) {
            setRosterStudents(res.students.map((s) => ({
              id: s.id,
              fullName: s.full_name || t('management.studentFallback'),
              avatarColor: s.avatar_color || theme.brand,
              phone: s.phone || '',
              email: s.email || '',
            })));
          }
        } catch (error) {
          // Fallback to local cache
        } finally {
          if (active) setLoadingRoster(false);
        }
      };
      void load();
      return () => { active = false; };
    }
  }, [visible, session.batchId, theme.brand, user]);

  if (!user) return null;

  // دمج الطلاب من الكاش المحلي ومن الـ roster القادم من الخادم
  const allStudentsMap = new Map<string, { id: string; fullName: string; avatarColor: string; phone?: string; email?: string }>();
  localStudents.forEach((st) => allStudentsMap.set(st.id, { id: st.id, fullName: st.fullName, avatarColor: st.avatarColor, phone: st.phone || '', email: st.email || '' }));
  rosterStudents.forEach((st) => {
    if (!allStudentsMap.has(st.id)) allStudentsMap.set(st.id, st);
  });

  const sourceStudents = Array.from(allStudentsMap.values());

  const students = sourceStudents.filter((st) => {
    const r = db.attendance.find((a) => a.sessionId === session.id && a.userId === st.id);
    const already = r && r.status !== 'absent';
    // FUNC-07: بحث عربي مُطبَّع (كان includes لاتيني خام ⇒ يفشل مع «احمد» بلا همزة).
    const match = matchesSearch(st.fullName, query) || matchesSearch(st.phone ?? '', query);
    return !already && match;
  });

  const submit = async () => {
    if (!selected) return;
    if (reason.trim().length < 3) return;
    setSending(true);
    try {
      await manualMarkAttendance({ sessionId: session.id, userId: selected, status, reason: reason.trim() });
      await refresh(['attendance', 'points']);
      toast(t('manual.done'), 'success');
      setSelected(null);
      setReason('');
      onClose();
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <Sheet visible={visible} onClose={onClose} title={t('manual.title')}>
      <View style={{ gap: spacing.s3 }}>
        <Input value={query} onChange={setQuery} placeholder={t('users.searchPlaceholder')} icon="search" />
        <View style={{ maxHeight: 240 }}>
          {loadingRoster && sourceStudents.length === 0 ? (
            <View style={{ padding: 20, alignItems: 'center' }}>
              <Txt color={theme.textMuted}>{t('common.loading')}</Txt>
            </View>
          ) : (
            <ScrollView>
              <View style={{ gap: spacing.s2 }}>
                {students.length === 0 ? (
                  <View style={{ padding: 20, alignItems: 'center' }}>
                    <Txt color={theme.textMuted}>
                      {sourceStudents.length === 0 ? t('live.noBatchStudents') : t('live.allMarked')}
                    </Txt>
                  </View>
                ) : (
                  students.map((st) => {
                    const active = selected === st.id;
                    return (
                      <Card key={st.id} onPress={() => setSelected(st.id)} color={active ? theme.brandSoft : undefined} style={{ borderColor: active ? theme.brand : theme.line, padding: 10 }}>
                        <Row center gap={spacing.s2}>
                          <Avatar name={st.fullName} color={st.avatarColor} size={34} />
                          <View style={{ flex: 1 }}>
                            <Txt variant="bodyMed">{st.fullName}</Txt>
                            {st.phone ? <Txt variant="micro" color={theme.textMuted}>{st.phone}</Txt> : null}
                          </View>
                          {active ? <Icon name="checkmark-circle" size={20} color={theme.brand} /> : null}
                        </Row>
                      </Card>
                    );
                  })
                )}
              </View>
            </ScrollView>
          )}
        </View>
        <Row gap={spacing.s2}>
          <Btn title={t('manual.markPresent')} variant={status === 'present' ? 'success' : 'ghost'} icon="checkmark" onPress={() => setStatus('present')} />
          <Btn title={t('manual.markLate')} variant={status === 'late' ? 'secondary' : 'ghost'} icon="time" onPress={() => setStatus('late')} />
        </Row>
        <Input label={t('manual.reasonReq')} value={reason} onChange={setReason} placeholder={t('manual.reasonPlaceholder')} />
        <Btn title={t('common.confirm')} full size="lg" loading={sending} onPress={submit} disabled={!selected || reason.trim().length < 3} icon="hand-left" />
      </View>
    </Sheet>
  );
}
