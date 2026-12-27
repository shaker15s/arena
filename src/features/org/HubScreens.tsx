/**
 * features/org — Hub: S49 قواعد اللعبة + S50 استوديو الشارات + S51 المراسلات + S52 سجل العمليات
 * + S46 إصدار الشهادات.
 */
import React, { useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useApp } from '../../data/store';
import {
  audit, batchOf, batchStudents, courseOf, isBatchComplete, issuanceTable, previewRuleImpact,
  profileOf, ruleValue,
} from '../../data/engine';
import { RULE_DEFS } from '../../data/rules';
import { useTheme } from '../../design/theme';
import { useI18n } from '../../i18n';
import {
  AutoGrid, Avatar, Btn, Card, Chip, CustomSwitch, Empty, FadeIn, Header, Input,
  ListRow, Row, Screen, Segmented, Sheet, SkeletonList, Spacer, Tag, Txt,
} from '../../design/components';
import { CelebrationModal } from '../../design/celebrations';
import { layout, spacing, radii } from '../../design/tokens';
import { timePast, formatDate } from '../../shared/format';
import { Certificate } from '../../data/types';
import {
  getAnalytics, issueBatchCertificates, sendBroadcast, setBadgeActive, updateGamificationRule,
  type AnalyticsScope, type AnalyticsResult,
} from '../../data/actions';
import { saveCsv, toCsv } from '../../shared/export';
import { Icon } from '../../design/icons';

// ───────────────────────────── Hub (مقسّم) ─────────────────────────────

type HubTab = 'rules' | 'badges' | 'broadcast' | 'audit' | 'analytics';

export function HubScreen() {
  const { t } = useI18n();
  const { theme } = useTheme();
  const [tab, setTab] = useState<HubTab>('rules');

  return (
    <Screen label={t('tabs.hub')} style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: spacing.s5, paddingTop: spacing.s3, paddingBottom: spacing.s5, gap: spacing.s3 }}>
        <Header title={t('tabs.hub')} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.s2, paddingVertical: 2 }}>
          {[
            { value: 'rules', label: t('studio.title'), icon: 'options' },
            { value: 'badges', label: t('badges.title'), icon: 'medal' },
            { value: 'broadcast', label: t('broadcast.title'), icon: 'megaphone' },
            { value: 'audit', label: t('audit.title'), icon: 'document-lock' },
            { value: 'analytics', label: t('analytics.title'), icon: 'analytics' },
          ].map((item) => (
            <Chip
              key={item.value}
              label={item.label}
              icon={item.icon as any}
              active={tab === item.value}
              onPress={() => setTab(item.value as HubTab)}
            />
          ))}
        </ScrollView>
        {tab === 'rules' ? <RulesStudio /> : null}
        {tab === 'badges' ? <BadgeStudio /> : null}
        {tab === 'broadcast' ? <BroadcastComposer /> : null}
        {tab === 'audit' ? <AuditLog /> : null}
        {tab === 'analytics' ? <AnalyticsPanel /> : null}
      </ScrollView>
    </Screen>
  );
}

// ───────────────────────────── S53 التحليلات الخادمية ─────────────────────────────

function AnalyticsPanel() {
  const { t } = useI18n();
  const { theme } = useTheme();
  const { db, user, syncing, refresh, toast } = useApp();
  const [scope, setScope] = useState<AnalyticsScope>('branch');
  const [scopeId, setScopeId] = useState<string | null>(null);
  const [data, setData] = useState<AnalyticsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // حارس السباقات: استجابة قديمة (scope تغيّر أو user وصل لاحقًا) لا تلوّث
  // الحالة الحالية ولا تعيد الهيكل الرمادي دون داعٍ.
  const reqRef = useRef(0);

  useEffect(() => { void load(); }, [scope, scopeId, user]);

  const load = async () => {
    if (!user) return;
    const req = ++reqRef.current;
    setLoading(true);
    setError('');
    try {
      const result = await getAnalytics(scope, scopeId);
      if (reqRef.current === req) setData(result);
    } catch (e) {
      if (reqRef.current === req) setError((e as Error).message);
    } finally {
      if (reqRef.current === req) setLoading(false);
    }
  };

  // Choose the default scope id when a scope with a natural selector is picked.
  const active = scope === 'branch' ? db.branches : scope === 'course' ? db.courses : scope === 'batch' ? db.batches : [];
  const scopeLabel = (id: string) =>
    scope === 'branch' ? (db.branches.find((x) => x.id === id)?.name ?? id)
    : scope === 'course' ? (db.courses.find((x) => x.id === id)?.title ?? id)
    : scope === 'batch' ? (courseOf(db, db.batches.find((x) => x.id === id)?.courseId ?? '')?.title ?? id)
    : id;

  return (
    <View style={{ gap: spacing.s3 }}>
      <Card>
        <Row center gap={spacing.s2}>
          <Icon name="stats-chart" size={16} color={theme.brand} />
          <Txt variant="caption" color={theme.textSecondary} style={{ flex: 1 }}>{t('analytics.subtitle')}</Txt>
        </Row>
      </Card>
      <Row gap={spacing.s2} wrap>
        {(['branch', 'course', 'batch', 'session'] as AnalyticsScope[]).map((s) => (
          <Chip key={s} label={t(`analytics.scope.${s}` as any)} active={scope === s} onPress={() => { setScope(s); setScopeId(null); }} />
        ))}
      </Row>
      {active.length > 0 ? (
        <Row gap={spacing.s2} wrap>
          <Chip key="all" label={t('common.all')} active={scopeId == null} onPress={() => setScopeId(null)} />
          {active.map((item) => (
            <Chip key={item.id} label={scopeLabel(item.id)} active={scopeId === item.id} onPress={() => setScopeId(item.id)} />
          ))}
          {scope === 'session' ? (
            db.sessions.filter((s) => s.status === 'closed').map((s) => (
              <Chip key={s.id} label={`${s.seq}`} active={scopeId === s.id} onPress={() => setScopeId(s.id)} />
            ))
          ) : null}
        </Row>
      ) : null}
      {loading ? (
        // هيكل رمادي (نمط التطبيقات الكبيرة) بدل سطر نصي جامد لا يوحي بالمكانة.
        <SkeletonList count={2} height={84} />
      ) : error ? (
        <Card color={theme.dangerSoft}><Txt variant="caption" color={theme.danger}>{error}</Txt></Card>
      ) : data ? (
        <>
          <AutoGrid gap={spacing.s3} minColumnWidth={layout.minColumn.stat}>
            <AnalyticsCard label={t('analytics.sessions')} value={data.sessions} color={theme.brand} icon="calendar" />
            <AnalyticsCard label={t('analytics.enrollments')} value={data.enrollments} color={theme.success} icon="people" />
            <AnalyticsCard label={t('analytics.attendance')} value={data.attendance} color={theme.teal} icon="checkmark-done" />
          </AutoGrid>
          <Card>
            <Row between center>
              <Row center gap={spacing.s2}>
                <Icon name="pulse" size={16} color={theme.warn} />
                <Txt variant="bodyMed">{t('analytics.attendanceRatio')}</Txt>
              </Row>
              <Txt variant="h2" color={data.attendanceRatio >= 75 ? theme.success : theme.warn}>{data.attendanceRatio}%</Txt>
            </Row>
          </Card>
          <Row gap={spacing.s2}>
            <View style={{ flex: 1 }}>
              <Btn title={t('common.refresh')} variant="ghost" icon="refresh" onPress={() => { void refresh(['profiles', 'courses', 'batches', 'sessions', 'attendance', 'certificates', 'admin']); void load(); }} loading={syncing} full />
            </View>
            <View style={{ flex: 1 }}>
              <Btn
                title={t('analytics.export')}
                variant="secondary"
                icon="download"
                full
                onPress={() => {
                  const scopeKey = (`analytics.scope.${data.scope}`) as 'analytics.scope.branch';
                  const csv = toCsv([
                    [t(scopeKey), data.scope_id ?? t('common.all')],
                    [t('analytics.sessions'), data.sessions],
                    [t('analytics.enrollments'), data.enrollments],
                    [t('analytics.attendance'), data.attendance],
                    [t('analytics.attendanceRatio'), `${data.attendanceRatio}%`],
                  ]);
                  void saveCsv(`masar-analytics-${data.scope}.csv`, csv).then((ok) => {
                    if (ok) toast(t('analytics.exported'), 'success');
                  });
                }}
              />
            </View>
          </Row>
        </>
      ) : null}
    </View>
  );
}

function AnalyticsCard({ label, value, color, icon }: { label: string; value: number; color: string; icon: keyof typeof Ionicons.glyphMap }) {
  return (
    <Card style={{ flex: 1, alignItems: 'center', gap: spacing.s1, paddingVertical: 14 }}>
      <View style={{ width: 36, height: 36, borderRadius: 11, backgroundColor: color + '1F', alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={18} color={color} />
      </View>
      <Txt variant="h3">{value}</Txt>
      <Txt variant="micro" align="center">{label}</Txt>
    </Card>
  );
}

// ───────────────────────────── S49 قواعد اللعبة — الجوهرة الإدارية ─────────────────────────────

function RulesStudio() {
  const { t } = useI18n();
  const { theme } = useTheme();
  const { db, user, refresh, toast } = useApp();
  const [editing, setEditing] = useState<{ key: string; value: string } | null>(null);
  const [impact, setImpact] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  if (!user) return null;

  const labels: Record<string, string> = {
    'points.present': t('rules.presentPts'),
    'points.late': t('rules.latePts'),
    'attendance.late_window_min': t('rules.lateWindow'),
    'certificate.min_attendance_pct': t('rules.certPct'),
    'kudos.monthly_quota_per_instructor': t('rules.kudosQuota'),
    'streak.freeze_max_hold': t('rules.freezeMax'),
    'streak.min_sessions_week': t('rules.weekSessions'),
    'league.promotion_pct': t('rules.leagueMove') + ' ↗',
    'league.relegation_pct': t('rules.leagueMove') + ' ↘',
    'points.month_bonus': t('rules.monthBonus'),
    'points.course_complete': t('rules.completeBonus'),
    'points.rating': t('reason.rating'),
  };

  const openEdit = (key: string) => {
    const v = ruleValue(db, key);
    setEditing({ key, value: String(v) });
    setImpact(null);
  };

  const computeImpact = (key: string, value: number) => {
    const r = previewRuleImpact(db, key, value);
    setImpact(r.affected);
  };

  const save = async () => {
    if (!editing) return;
    const value = parseFloat(editing.value);
    setSaving(true);
    try {
      await updateGamificationRule(editing.key, value);
      await refresh(['core']);
      toast(t('studio.saved'), 'success');
      setEditing(null);
      setImpact(null);
    } catch {
      toast(t('studio.outOfBounds'), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Card>
        <Row center gap={spacing.s2}>
          <Icon name="flash" size={16} color={theme.brand} />
          <Txt variant="caption" color={theme.textSecondary} style={{ flex: 1 }}>{t('rules.updatedBy')}</Txt>
        </Row>
      </Card>
      {RULE_DEFS.map((def, i) => {
        const current = ruleValue(db, def.key);
        const defLabel = labels[def.key] ?? def.key;
        return (
          <FadeIn key={def.key} index={i}>
            <Card>
              <Row center gap={spacing.s3}>
                <View style={{ flex: 1 }}>
                  <Txt variant="bodyMed">{defLabel}</Txt>
                  <Txt variant="micro" color={theme.textMuted}>{t('studio.minMax', { min: def.min, max: def.max })}</Txt>
                </View>
                <Tag label={def.unit === 'pct' ? `${current}%` : String(current)} color={theme.brand} bg={theme.brandSoft} icon="options" />
                <Btn title={t('common.edit')} size="sm" variant="secondary" onPress={() => openEdit(def.key)} />
              </Row>

              {editing?.key === def.key ? (
                <View style={{ marginTop: 12, gap: spacing.s3, borderTopWidth: 1, borderTopColor: theme.line, paddingTop: 12 }}>
                  <Row gap={spacing.s3}>
                    <View style={{ flex: 1 }}>
                      <Input
                        value={editing.value}
                        onChange={(v) => {
                          setEditing({ key: def.key, value: v.replace(/[^\d.]/g, '') });
                          setImpact(null);
                        }}
                        keyboardType="decimal-pad"
                      />
                    </View>
                    <Btn title={t('studio.impact')} variant="ghost" icon="analytics" onPress={() => computeImpact(def.key, parseFloat(editing.value) || 0)} />
                  </Row>
                  {impact != null ? (
                    <Card color={impact > 0 ? theme.warnSoft : theme.successSoft} noPad style={{ padding: 10, borderColor: impact > 0 ? theme.warn + '44' : theme.success + '44' }}>
                      <Row center gap={spacing.s2}>
                        <Icon name={impact > 0 ? 'warning' : 'checkmark-circle'} size={16} color={impact > 0 ? theme.warn : theme.success} />
                        <Txt variant="caption" color={impact > 0 ? theme.warn : theme.success} style={{ flex: 1 }}>
                          {impact > 0 ? t('studio.impactResult', { x: impact }) : t('studio.impactNone')}
                        </Txt>
                      </Row>
                    </Card>
                  ) : null}
                  <Row gap={spacing.s2}>
                    <Btn title={t('studio.save')} loading={saving} onPress={save} icon="checkmark" />
                    <Btn title={t('common.cancel')} variant="ghost" onPress={() => { setEditing(null); setImpact(null); }} />
                  </Row>
                </View>
              ) : null}
            </Card>
          </FadeIn>
        );
      })}
    </>
  );
}

// ───────────────────────────── S50 استوديو الشارات ─────────────────────────────

function BadgeStudio() {
  const { t, lang } = useI18n();
  const { theme } = useTheme();
  const { db, refresh, toast } = useApp();

  const rarityColor = (r: string) =>
    r === 'legendary' ? theme.rarityLegendary : r === 'epic' ? theme.rarityEpic : r === 'rare' ? theme.rarityRare : theme.rarityCommon;

  return (
    <>
      {db.badges.map((badge, i) => {
        const holders = db.userBadges.filter((u) => u.badgeCode === badge.code).length;
        return (
          <FadeIn key={badge.code} index={i}>
            <Card>
              <Row center gap={spacing.s3}>
                <View style={{
                  width: 48, height: 48, borderRadius: 24,
                  backgroundColor: rarityColor(badge.rarity) + '22',
                  borderWidth: 2, borderColor: rarityColor(badge.rarity),
                  alignItems: 'center', justifyContent: 'center',
                }}>
                  <Icon name={badge.icon as any} size={22} color={badge.active ? rarityColor(badge.rarity) : theme.textMuted} />
                </View>
                <View style={{ flex: 1 }}>
                  <Txt variant="bodyMed">{lang === 'ar' ? badge.nameAr : badge.nameEn}</Txt>
                  <Txt variant="micro" color={theme.textMuted}>{lang === 'ar' ? badge.descAr : badge.descEn}</Txt>
                  <Txt variant="micro" color={theme.brand}>{holders} {t('common.students')}</Txt>
                </View>
                <View style={{ alignItems: 'flex-end', gap: spacing.s2 }}>
                  <Tag label={t(`achievements.rarity.${badge.rarity}` as any)} color={rarityColor(badge.rarity)} bg={rarityColor(badge.rarity) + '1F'} />
                  <CustomSwitch
                    value={badge.active}
                    onChange={async (v) => {
                      try {
                        await setBadgeActive(badge.code, v);
                        await refresh(['gamification']);
                        toast(t('common.done') + ' ✓', 'success');
                      } catch (error) {
                        toast((error as Error).message, 'error');
                      }
                    }}
                  />
                </View>
              </Row>
            </Card>
          </FadeIn>
        );
      })}
    </>
  );
}

// ───────────────────────────── S51 المراسلات الجماعية ─────────────────────────────

function BroadcastComposer() {
  const { t } = useI18n();
  const { theme } = useTheme();
  const { db, user, toast } = useApp();
  const [scope, setScope] = useState<'all' | 'branch' | 'batch'>('all');
  const [branchId, setBranchId] = useState<string>(db.branches[0]?.id ?? '');
  const [batchId, setBatchId] = useState<string>(db.batches[0]?.id ?? '');
  const [type, setType] = useState<'alert' | 'reminder' | 'congrats'>('reminder');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);

  if (!user) return null;

  const targetCount =
    scope === 'all' ? db.profiles.filter((p) => p.status === 'active' && p.id !== user.id).length
    : scope === 'branch' ? db.profiles.filter((p) => p.status === 'active' && p.id !== user.id && p.branchId === branchId).length
    : batchStudents(db, batchId).length;

  const typeMeta = {
    alert: { icon: 'alert-circle' as const, color: theme.danger, label: t('broadcast.typeAlert') },
    reminder: { icon: 'alarm' as const, color: theme.brand, label: t('broadcast.typeReminder') },
    congrats: { icon: 'sparkles' as const, color: theme.certGold, label: t('broadcast.typeCongrats') },
  };

  const send = async () => {
    if (title.trim().length < 2 || body.trim().length < 4) return;
    setSending(true);
    try {
      const reached = await sendBroadcast({
        scope,
        scopeId: scope === 'branch' ? branchId : scope === 'batch' ? batchId : undefined,
        title: title.trim(),
        body: body.trim(),
      });
      toast(t('broadcast.sent', { x: reached }), 'success');
      setTitle('');
      setBody('');
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setSending(false);
    }
  };

  const meta = typeMeta[type];

  return (
    <View style={{ gap: spacing.s4 }}>
      <Card>
        <Txt variant="caption" color={theme.textSecondary}>{t('broadcast.scope')}</Txt>
        <Spacer size={spacing.s2} />
        <Row gap={spacing.s2} wrap>
          <Chip label={t('broadcast.scopeAll')} active={scope === 'all'} onPress={() => setScope('all')} />
          <Chip label={t('broadcast.scopeBranch')} active={scope === 'branch'} onPress={() => setScope('branch')} />
          <Chip label={t('broadcast.scopeBatch')} active={scope === 'batch'} onPress={() => setScope('batch')} />
        </Row>
        {scope === 'branch' ? (
          <>
            <Spacer size={spacing.s2} />
            <Row gap={spacing.s2} wrap>
              {db.branches.map((b) => (
                <Chip key={b.id} label={b.name.replace('فرع ', '')} active={branchId === b.id} onPress={() => setBranchId(b.id)} />
              ))}
            </Row>
          </>
        ) : null}
        {scope === 'batch' ? (
          <>
            <Spacer size={spacing.s2} />
            <Row gap={spacing.s2} wrap>
              {db.batches.map((b) => (
                <Chip key={b.id} label={courseOf(db, b.courseId)?.title ?? b.id} active={batchId === b.id} onPress={() => setBatchId(b.id)} />
              ))}
            </Row>
          </>
        ) : null}
        <Spacer size={spacing.s3} />
        <Row center gap={spacing.s2}>
          <Icon name="people" size={14} color={theme.brand} />
          <Txt variant="caption" color={theme.brand}>{targetCount}</Txt>
        </Row>
      </Card>

      <Card>
        <Txt variant="caption" color={theme.textSecondary}>{t('broadcast.type')}</Txt>
        <Spacer size={spacing.s2} />
        <Row gap={spacing.s2} wrap>
          {(['alert', 'reminder', 'congrats'] as const).map((x) => (
            <Chip key={x} label={typeMeta[x].label} active={type === x} onPress={() => setType(x)} icon={typeMeta[x].icon} />
          ))}
        </Row>
        <Spacer size={spacing.s3} />
        <Input label={t('common.name')} value={title} onChange={setTitle} icon="megaphone" />
        <Spacer size={spacing.s3} />
        <Input label={t('broadcast.message')} value={body} onChange={setBody} multiline />
      </Card>

      {/* معاينة حية كما ستصل */}
      {title.trim() ? (
        <FadeIn>
          <Txt variant="caption" color={theme.textMuted}>{t('broadcast.preview')}</Txt>
          <Card style={{ borderColor: meta.color + '55', backgroundColor: theme.card }}>
            <Row center gap={spacing.s3}>
              <View style={{ width: 42, height: 42, borderRadius: 13, backgroundColor: meta.color + '1F', alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={meta.icon} size={19} color={meta.color} />
              </View>
              <View style={{ flex: 1 }}>
                <Txt variant="bodyMed">{title}</Txt>
                <Txt variant="caption" color={theme.textSecondary}>{body}</Txt>
                <Txt variant="micro" color={theme.textMuted}>{t('common.appName')} · {t('common.now')}</Txt>
              </View>
            </Row>
          </Card>
        </FadeIn>
      ) : null}

      <Btn title={t('broadcast.send')} size="lg" full icon="send" loading={sending} onPress={send} disabled={title.trim().length < 2 || body.trim().length < 4} />
    </View>
  );
}

// ───────────────────────────── S52 سجل العمليات ─────────────────────────────

function AuditLog() {
  const { t, lang } = useI18n();
  const { theme } = useTheme();
  const { db } = useApp();

  const actionIcon = (action: string): keyof typeof Ionicons.glyphMap =>
    action === 'award_kudos' ? 'heart'
    : action === 'admin_update_rule' ? 'options'
    : action === 'broadcast' ? 'megaphone'
    : action === 'issue_certificates' ? 'ribbon'
    : action === 'close_session' ? 'stop-circle'
    : action === 'start_session' ? 'play-circle'
    : 'document-text';

  return (
    <>
      {db.audit.length === 0 ? (
        <Empty emoji="📜" title={t('audit.empty')} />
      ) : (
        db.audit.slice(0, 40).map((a, i) => {
          const actor = profileOf(db, a.actorId);
          return (
            <FadeIn key={a.id} index={Math.min(i, 6)}>
              <Card>
                <Row center gap={spacing.s3}>
                  <View style={{ width: 38, height: 38, borderRadius: 12, backgroundColor: theme.brandSoft, alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name={actionIcon(a.action)} size={17} color={theme.brand} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Txt variant="caption" bold>{a.action}</Txt>
                    <Txt variant="micro" color={theme.textMuted}>
                      {t('audit.actor')}: {actor?.fullName ?? a.actorId} · {timePast(a.createdAt, lang)}
                    </Txt>
                    <Txt variant="micro" color={theme.textMuted} numberOfLines={1}>
                      {a.target} · {JSON.stringify(a.payload)}
                    </Txt>
                  </View>
                </Row>
              </Card>
            </FadeIn>
          );
        })
      )}
    </>
  );
}

// ───────────────────────────── S46 إصدار الشهادات ─────────────────────────────

export function IssueCertificatesScreen({ navigation }: any) {
  const { t } = useI18n();
  const { theme } = useTheme();
  const { db, user, refresh, toast } = useApp();
  const completedBatches = db.batches.filter((b) => isBatchComplete(db, b.id));
  const [batchId, setBatchId] = useState<string | null>(completedBatches[0]?.id ?? null);
  const [issuing, setIssuing] = useState(false);
  const [celebrate, setCelebrate] = useState<number | null>(null);

  if (!user) return null;
  const pctRule = ruleValue(db, 'certificate.min_attendance_pct');
  const table = batchId ? issuanceTable(db, batchId) : [];
  const eligibleRows = table.filter((r) => r.eligible && !r.alreadyIssued);
  const alreadyAll = table.length > 0 && eligibleRows.length === 0;

  const issue = async () => {
    if (!batchId) return;
    setIssuing(true);
    try {
      const issued = await issueBatchCertificates(batchId);
      await refresh(['certificates']);
      setCelebrate(issued);
      toast(t('issue.issuedSnack', { x: issued }), 'success');
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setIssuing(false);
    }
  };

  return (
    <Screen label={t('issue.title')} style={{ flex: 1 }}>
      <Header title={t('issue.title')} back={() => navigation.goBack()} subtitle={t('issue.ruleNote', { pct: pctRule })} />
      <ScrollView contentContainerStyle={{ padding: spacing.s5, gap: spacing.s3, paddingBottom: 40 }}>
        {completedBatches.length === 0 ? (
          <Empty emoji="🎓" title={t('issue.noCompleted')} />
        ) : (
          <>
            <Txt variant="caption" color={theme.textSecondary}>{t('issue.pickBatch')}</Txt>
            <Row gap={spacing.s2} wrap>
              {completedBatches.map((b) => (
                <Chip key={b.id} label={courseOf(db, b.courseId)?.title ?? b.id} active={batchId === b.id} onPress={() => setBatchId(b.id)} />
              ))}
            </Row>

            {table.map((row, i) => (
              <FadeIn key={row.user.id} index={Math.min(i, 8)}>
                <Card>
                  <Row center gap={spacing.s3}>
                    <Avatar name={row.user.fullName} color={row.user.avatarColor} size={40} />
                    <View style={{ flex: 1 }}>
                      <Txt variant="bodyMed">{row.user.fullName}</Txt>
                      <Txt variant="micro" color={theme.textMuted}>{t('issue.attendancePct')}: {row.pct}%</Txt>
                    </View>
                    {row.alreadyIssued ? (
                      <Tag label={t('issue.alreadyIssued')} color={theme.brand} bg={theme.brandSoft} icon="ribbon" />
                    ) : row.eligible ? (
                      <Tag label={t('issue.eligible')} color={theme.success} bg={theme.successSoft} icon="checkmark-circle" />
                    ) : (
                      <Tag label={`${t('issue.notEligible')} — ${row.pct}%`} color={theme.danger} bg={theme.dangerSoft} icon="close-circle" />
                    )}
                  </Row>
                </Card>
              </FadeIn>
            ))}

            {alreadyAll ? (
              <Card>
                <Row center gap={spacing.s2}>
                  <Icon name="checkmark-done" size={18} color={theme.success} />
                  <Txt variant="body" color={theme.success}>{t('issue.alreadyIssued')}</Txt>
                </Row>
              </Card>
            ) : (
              <Btn
                title={t('issue.issueAll', { x: eligibleRows.length })}
                size="lg" full icon="ribbon"
                loading={issuing}
                disabled={eligibleRows.length === 0}
                onPress={issue}
              />
            )}
          </>
        )}
      </ScrollView>

      <CelebrationModal
        visible={celebrate != null}
        onClose={() => setCelebrate(null)}
        title={t('issue.issuedSnack', { x: celebrate ?? 0 })}
        subtitle={t('certs.congrats')}
        emoji="🎓"
      />
    </Screen>
  );
}
