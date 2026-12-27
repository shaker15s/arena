/**
 * features/gamification — S19 المحفظة + S20 الدوري + S21 الإنجازات + قواعد اللعبة الشفافة.
 */
import React, { useMemo, useState } from 'react';
import { FlatList, Platform, RefreshControl, ScrollView, Share, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { LinearGradient } from 'expo-linear-gradient';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useApp, useAppActions, useAuth, useDb, useSyncStatus } from '../../data/store';
import {
  balanceOf, badgeBoard, getWeeklyLeague, levelOf, nearestBadge, profileOf,
  risingStars, gamifGet, courseStreak,
} from '../../data/engine';
import { useTheme } from '../../design/theme';
import { useI18n } from '../../i18n';
import {
  Avatar, Btn, Card, CountUp, Empty, FadeIn, Flame, Header, ProgressBar,
  Row, Screen, Segmented, Spacer, Tag, Txt, XPBar,
} from '../../design/components';
import { AnimatedTabContent } from '../../design/AnimatedTabContent';
import { BadgeModal } from '../../design/celebrations';
import { spacing, radii, leagueTierColors, levels } from '../../design/tokens';
import { formatDate, timePast } from '../../shared/format';
import { PointReason, BadgeRarity } from '../../data/types';
import { MasarMascot } from '../../design/mascot';
import { Icon } from '../../design/icons';
import { StreakHero } from './StreakHero';

// ───────────────────────────── S19 المحفظة ─────────────────────────────

const REASON_ICONS: Record<PointReason, { icon: keyof typeof Ionicons.glyphMap; key: PointReason }> = {
  'attendance.present': { icon: 'checkmark-circle', key: 'attendance.present' },
  'attendance.late': { icon: 'time', key: 'attendance.late' },
  'course.complete': { icon: 'trophy', key: 'course.complete' },
  kudos: { icon: 'heart', key: 'kudos' },
  rating: { icon: 'star', key: 'rating' },
  'session.feedback': { icon: 'chatbubble-ellipses', key: 'session.feedback' },
  'month.bonus': { icon: 'calendar', key: 'month.bonus' },
  'admin.grant': { icon: 'gift', key: 'admin.grant' },
};

export function WalletScreen({ navigation }: any) {
  const { t, lang } = useI18n();
  const { theme } = useTheme();
  const { db, user, refresh, syncing } = useApp();

  if (!user) return null;
  const balance = balanceOf(db, user.id);
  const { level, into, nextAt } = levelOf(db, user.id);
  const levelThresholds = [0, 100, 300, 700, 1500, 3000, 6000, 12000];
  const levelSpan = nextAt != null ? nextAt - levelThresholds[level - 1] : null;
  const levelProgress = levelSpan ? into / levelSpan : 1;
  const events = [...db.pointEvents].filter((e) => e.userId === user.id).sort((a, b) => b.createdAt - a.createdAt).slice(0, 60);
  const levelMeta = levels[level - 1];

  return (
    <Screen label={t('wallet.title')} style={{ flex: 1 }}>
      <Header title={t('wallet.title')} back={() => navigation.goBack()} />
      <FlatList
        data={events}
        keyExtractor={(e) => e.id}
        initialNumToRender={12}
        windowSize={5}
        contentContainerStyle={{ padding: spacing.s5, gap: spacing.s4 }}
        refreshControl={
          <RefreshControl
            refreshing={syncing}
            onRefresh={() => void refresh()}
            tintColor={theme.brand}
            colors={[theme.brand]}
          />
        }
        ListHeaderComponent={
          <View style={{ gap: spacing.s4 }}>
            {/* البطاقة الكبرى — Gradient */}
            <FadeIn index={0}>
              <LinearGradient
                colors={[theme.brandGradientFrom, theme.brandGradientTo]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={{ borderRadius: radii.xl, paddingVertical: 28, paddingHorizontal: 20, shadowColor: theme.brand, shadowOpacity: 0.3, shadowRadius: 24, shadowOffset: { width: 0, height: 12 }, elevation: 12 }}
              >
                <View style={{ alignItems: 'center', gap: spacing.s2 }}>
                  <Txt variant="caption" color="rgba(255,255,255,0.75)">{t('wallet.total')}</Txt>
                  <CountUp value={balance} variant="display" color="#fff" />
                  <Row center gap={spacing.s2} style={{ marginTop: 6 }}>
                    <View style={{ backgroundColor: 'rgba(255,255,255,0.18)', borderRadius: radii.full, paddingHorizontal: 16, paddingVertical: 7 }}>
                      <Row center gap={spacing.s2}>
                        <Icon name="shield-half" size={14} color="#fff" />
                        <Txt variant="caption" color="#fff">{t('wallet.level')} {level} · {t(`level.${level}` as any)}</Txt>
                      </Row>
                    </View>
                  </Row>
                </View>
              </LinearGradient>
            </FadeIn>

            {/* تقدم المستوى بنظام XPBar المتدرج */}
            <FadeIn index={1}>
              <Card style={{ paddingVertical: 18 }}>
                <XPBar
                  currentXP={into}
                  maxXP={levelSpan ?? into}
                  level={level}
                  levelTitle={t(('level.' + level) as any)}
                  height={12}
                />
                {nextAt != null ? (
                  <Txt variant="micro" color={theme.textMuted} align="center" style={{ marginTop: 10 }}>
                    {t('wallet.toNext', { x: nextAt - balance, name: t(('level.' + (level + 1)) as any) })}
                  </Txt>
                ) : null}
              </Card>
            </FadeIn>

            {/* الدفتر */}
            <FadeIn index={2}>
              <Txt variant="h3">{t('wallet.ledger')}</Txt>
            </FadeIn>
          </View>
        }
        ListEmptyComponent={<Empty emoji="💫" title={t('wallet.empty')} />}
        renderItem={({ item: e, index: i }) => {
          const meta = REASON_ICONS[e.reasonCode];
          const grantedBy = e.awardedBy ? profileOf(db, e.awardedBy) : null;
          return (
            <FadeIn index={Math.min(i, 5)}>
              <Card>
                <Row center gap={spacing.s3}>
                  <View style={{ width: 42, height: 42, borderRadius: 13, backgroundColor: theme.successSoft, alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name={meta.icon} size={20} color={theme.success} />
                  </View>
                  <View style={{ flex: 1, gap: spacing.s1 }}>
                    <Txt variant="bodyMed">{t(('reason.' + e.reasonCode) as any)}</Txt>
                    <Txt variant="micro" color={theme.textMuted}>
                      {timePast(e.createdAt, lang)}
                      {grantedBy ? ' · ' + t('wallet.manualGrant', { name: grantedBy.fullName }) : ''}
                    </Txt>
                  </View>
                  <Txt variant="h3" color={e.points >= 0 ? theme.success : theme.danger}>
                    {e.points >= 0 ? '+' : ''}{e.points}
                  </Txt>
                </Row>
              </Card>
            </FadeIn>
          );
        }}
      />
    </Screen>
  );
}

// ───────────────────────────── S20 الدوري ─────────────────────────────

export function LeagueScreen({ navigation }: any) {
  const { t, lang } = useI18n();
  const { theme } = useTheme();
  const { db } = useDb();
  const { user } = useAuth();
  const { syncing } = useSyncStatus();
  const { toast, refresh } = useAppActions();
  const [board, setBoard] = useState<'league' | 'rising' | 'alltime'>('league');

  // الهوك قبل الإرجاع المبكر و`user?.id` داخل الحساب (إصلاح خطأ ترتيب كامن).
  // الهوك قبل الإرجاع المبكر و`user?.id` داخل الحساب (إصلاح خطأ ترتيب كامن).
  const allTimeRows = useMemo(() => {
    return db.profiles
      .filter((p) => p.role === 'student' && p.status === 'active')
      .map((st) => {
        const totalPts = balanceOf(db, st.id);
        const g = gamifGet(db, st.id);
        const bestStreak = Math.max(
          g.currentStreakWeeks,
          ...db.enrollments
            .filter((e) => e.userId === st.id && e.status === 'active')
            .map((e) => courseStreak(db, st.id, e.batchId)),
          0
        );
        const badgesCount = db.userBadges.filter((b) => b.userId === st.id).length;
        return {
          user: st,
          points: totalPts,
          streak: bestStreak,
          badgesCount,
          isYou: st.id === user?.id,
        };
      })
      .sort((a, b) => b.points - a.points || b.streak - a.streak);
  }, [db.profiles, db.pointEvents, db.attendance, db.userBadges, db.gamification, db.enrollments, user?.id]);

  if (!user) return null;

  const league = getWeeklyLeague(db, user.id);
  const rising = risingStars(db, user.id);
  const tierColor = leagueTierColors[league.tier] ?? theme.brand;
  const remaining = league.endsAt - Date.now();
  const daysLeft = Math.floor(remaining / 86_400_000);
  const hoursLeft = Math.floor((remaining % 86_400_000) / 3_600_000);


  const renderRow = (r: { user: any; xp: number; rank: number; zone: string; isYou: boolean }, i: number) => (
    <FadeIn key={r.user.id} index={Math.min(i, 8)}>
      <Card
        color={r.isYou ? theme.brandSoft : undefined}
        style={{
          borderColor: r.zone === 'promotion' ? theme.success + '55' : r.zone === 'relegation' ? theme.danger + '44' : r.isYou ? theme.brand : theme.line,
          borderWidth: (r.zone === 'promotion' || r.zone === 'relegation') ? 1.5 : r.isYou ? 2 : 1,
          backgroundColor:
            r.zone === 'promotion' ? theme.successSoft + 'AA'
            : r.zone === 'relegation' ? theme.line + '55'
            : r.isYou ? theme.brandSoft : theme.card,
        }}
      >
        <Row center gap={spacing.s3}>
          {/* minWidth لا width: «#10» بعرض 28px كان يُقصّ — العرض يتسع حسب الرقم */}
          <Txt variant="h3" color={theme.textSecondary} numberOfLines={1} style={{ minWidth: 30 }}>#{r.rank}</Txt>
          <Avatar name={r.user.fullName} color={r.user.avatarColor} size={38} />
          <View style={{ flex: 1 }}>
            <Txt variant="bodyMed">{r.isYou ? `${r.user.fullName} (${t('league.you')})` : r.user.fullName}</Txt>
          </View>
          <Row center gap={spacing.s1}>
            <Icon name="flash" size={13} color={theme.certGold} />
            <Txt variant="h3">{r.xp}</Txt>
          </Row>
        </Row>
      </Card>
    </FadeIn>
  );

  const activeData: any[] = board === 'alltime' ? allTimeRows : board === 'rising' ? rising : league.rows;

  return (
    <Screen label={t('league.title')} style={{ flex: 1 }}>
      <Header title={t('league.title')} back={() => navigation.goBack()} />
      <FlatList
        data={activeData}
        keyExtractor={(r: any) => String(r.user?.id ?? r.rank)}
        initialNumToRender={12}
        windowSize={5}
        contentContainerStyle={{ padding: spacing.s5, gap: spacing.s3, paddingBottom: 60 }}
        refreshControl={
          <RefreshControl
            refreshing={syncing}
            onRefresh={() => void refresh()}
            tintColor={theme.brand}
            colors={[theme.brand]}
          />
        }
        ListHeaderComponent={
          <View style={{ gap: spacing.s3 }}>
            {/* السلسلة الأسبوعية: تربط «ستريك» بـ«الدوري» في نفس الشاشة */}
            <FadeIn index={0}>
              <StreakHero onProtect={() => toast(t('streak.hintRisk'), 'info')} />
            </FadeIn>

            <FadeIn index={1}>
              <Card
                onPress={() => {
                  toast(t('league.tierToast', { tier: t(('tier.' + league.tier) as any) }), 'info');
                }}
                style={{
                  alignItems: 'center',
                  paddingVertical: 22,
                  gap: spacing.s2,
                  borderWidth: 1.5,
                  borderColor: tierColor + '44',
                }}
              >
                <View
                  style={{
                    width: 84,
                    height: 84,
                    borderRadius: 42,
                    backgroundColor: tierColor + '18',
                    alignItems: 'center',
                    justifyContent: 'center',
                    shadowColor: tierColor,
                    shadowOpacity: 0.35,
                    shadowRadius: 16,
                    shadowOffset: { width: 0, height: 4 },
                    marginBottom: 2,
                  }}
                >
                  <Icon name="shield" size={54} color={tierColor} />
                </View>
                <Txt variant="h2" color={tierColor}>{t(('tier.' + league.tier) as any)}</Txt>
                <Row center gap={spacing.s2}>
                  <Icon name="hourglass" size={13} color={theme.textMuted} />
                  <Txt variant="caption" color={theme.textMuted}>
                    {t('league.endsIn')} {daysLeft} {t('common.days')} · {hoursLeft} {t('common.hours')}
                  </Txt>
                </Row>
                <Row gap={spacing.s4} style={{ marginTop: 4 }}>
                  <Txt variant="micro" color={theme.success}>▲ {t('league.promotionHint', { x: league.promoPct })}</Txt>
                  <Txt variant="micro" color={theme.textMuted}>▼ {t('league.relegationHint', { x: league.relPct })}</Txt>
                </Row>
              </Card>
            </FadeIn>

            <Segmented
              value={board}
              onChange={setBoard}
              options={[
                { value: 'league', label: t(('tier.' + league.tier) as any), icon: 'shield' },
                { value: 'rising', label: t('league.rising'), icon: 'rocket' },
                { value: 'alltime', label: t('league.alltime'), icon: 'trophy' },
              ]}
            />

            {board === 'league' && league.rows.length > 0 ? (
              <Row gap={spacing.s3} style={{ justifyContent: 'center' }}>
                <Row center gap={spacing.s1}><View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: theme.success + '55' }} /><Txt variant="micro" color={theme.textMuted}>{t('league.promotionZone')}</Txt></Row>
                <Row center gap={spacing.s1}><View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: theme.card }} /><Txt variant="micro" color={theme.textMuted}>{t('league.safeZone')}</Txt></Row>
                <Row center gap={spacing.s1}><View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: theme.line }} /><Txt variant="micro" color={theme.textMuted}>{t('league.relegationZone')}</Txt></Row>
              </Row>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          board === 'rising' ? (
            <Empty emoji="🌱" title={t('league.firstWeek')} />
          ) : (
            <View style={{ alignItems: 'center', paddingVertical: 40 }}>
              <MasarMascot size={110} mode="greeting" interactive />
              <View style={{ height: 16 }} />
              <Txt variant="h3" align="center">{t('league.firstWeek')}</Txt>
              <Txt variant="body" color={theme.textSecondary} align="center" style={{ marginTop: 8 }}>
                الدوري بدأ قريبًا — ادعُ زملاءك!
              </Txt>
            </View>
          )
        }
        renderItem={({ item: r, index: i }) =>
          board === 'alltime' ? (
            <FadeIn index={Math.min(i, 8)}>
              <Card
                color={r.isYou ? theme.brandSoft : undefined}
                style={{
                  borderColor: r.isYou ? theme.brand : theme.line,
                  borderWidth: r.isYou ? 2 : 1,
                }}
              >
                <Row center gap={spacing.s3}>
                  <Txt variant="h3" numberOfLines={1} color={i === 0 ? theme.certGold : i === 1 ? theme.teal : i === 2 ? theme.brand : theme.textSecondary} style={{ minWidth: 30 }}>
                    #{i + 1}
                  </Txt>
                  <Avatar name={r.user.fullName} color={r.user.avatarColor} size={40} />
                  <View style={{ flex: 1 }}>
                    <Txt variant="bodyMed">{r.isYou ? r.user.fullName + ' (' + t('league.you') + ')' : r.user.fullName}</Txt>
                    <Row center gap={spacing.s2} style={{ marginTop: 2 }}>
                      <Row center gap={spacing.s1}>
                        <Flame size={13} urgent={r.streak >= 4} />
                        <Txt variant="micro" color={theme.textMuted}>{t('league.weekCount', { x: r.streak })}</Txt>
                      </Row>
                      <Txt variant="micro" color={theme.textMuted}>·</Txt>
                      <Row center gap={spacing.s1}>
                        <Icon name="ribbon" size={13} color={theme.brand} />
                        <Txt variant="micro" color={theme.textMuted}>{t('league.badgeCount', { x: r.badgesCount })}</Txt>
                      </Row>
                    </Row>
                  </View>
                  <Row center gap={spacing.s1}>
                    <Icon name="sparkles" size={14} color={theme.certGold} />
                    <Txt variant="h3" color={theme.brand}>{r.points}</Txt>
                  </Row>
                </Row>
              </Card>
            </FadeIn>
          ) : (
            renderRow(r, i)
          )
        }
      />
    </Screen>
  );
}

// ───────────────────────────── S21 قاعة الإنجازات ─────────────────────────────

export function AchievementsScreen({ navigation }: any) {
  const { t, lang } = useI18n();
  const { theme } = useTheme();
  const { db } = useDb();
  const { user } = useAuth();
  const { syncing } = useSyncStatus();
  const { toast, refresh } = useAppActions();
  const [rarityFilter, setRarityFilter] = useState<'all' | BadgeRarity>('all');
  const [selectedBadge, setSelectedBadge] = useState<any | null>(null);
  // `badgeBoard` ترتّب: المكتسبة أولًا ثم الأقرب للكسب — أحسن من ترتيب عشوائي.
  const board = useMemo(
    () => (user ? badgeBoard(db, user.id) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      db.userBadges, db.badges, db.gamification, db.attendance, db.certificates,
      db.ratings, db.sessionFeedback, db.enrollments, db.sessions, db.profiles,
      db.pointEvents, db.rules, user?.id,
    ],
  );
  if (!user) return null;

  const rarityColor = (r: BadgeRarity) =>
    r === 'legendary' ? theme.rarityLegendary : r === 'epic' ? theme.rarityEpic : r === 'rare' ? theme.rarityRare : theme.rarityCommon;
  const rarityLabel = (r: BadgeRarity) => t(`achievements.rarity.${r}` as any);

  const detailOf = (code: string) => board.find((row) => row.badge.code === code)!.detail;
  const badges = board
    .map((row) => row.badge)
    .filter((b) => rarityFilter === 'all' || b.rarity === rarityFilter);
  const earnedCount = db.userBadges.filter((u) => u.userId === user.id).length;

  return (
    <Screen label={t('achievements.title')} style={{ flex: 1 }}>
      <Header title={t('achievements.title')} subtitle={`${earnedCount}/${db.badges.length}`} back={() => navigation.goBack()} />
      <ScrollView
        contentContainerStyle={{ padding: spacing.s5, gap: spacing.s3 }}
        refreshControl={
          <RefreshControl
            refreshing={syncing}
            onRefresh={() => void refresh()}
            tintColor={theme.brand}
            colors={[theme.brand]}
          />
        }
      >
        <Row gap={spacing.s2} wrap>
          {(['all', 'common', 'rare', 'epic', 'legendary'] as const).map((r) => (
            <Btn
              key={r}
              title={r === 'all' ? t('common.all') : rarityLabel(r)}
              size="sm"
              variant={rarityFilter === r ? 'secondary' : 'ghost'}
              onPress={() => setRarityFilter(r as any)}
            />
          ))}
        </Row>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.s3, justifyContent: 'space-between' }}>
          {badges.map((badge, i) => {
            const earned = db.userBadges.find((u) => u.userId === user.id && u.badgeCode === badge.code);
            // التقدّم الحقيقي: عدّاد + هدف (مثال: 2 من 4 محاضرات) بدل نسبة مُخمَّنة.
            const detail = detailOf(badge.code);
            const progress = detail.progress;
            const color = rarityColor(badge.rarity);
            const badgeTitle = lang === 'ar' ? badge.nameAr : badge.nameEn;
            return (
              <FadeIn key={badge.code} index={Math.min(i, 8)} style={{ flexBasis: '48%', flexGrow: 1, minWidth: 150 }}>
                <Card
                  onPress={() => {
                    setSelectedBadge(badge);
                  }}
                  style={{ alignItems: 'center', gap: spacing.s2, opacity: earned ? 1 : 0.84, paddingVertical: 18 }}
                >
                  <View style={{
                    width: 68, height: 68, borderRadius: 34,
                    backgroundColor: earned ? color + '22' : theme.bg,
                    borderWidth: 2.5, borderColor: earned ? color : theme.line,
                    alignItems: 'center', justifyContent: 'center',
                    shadowColor: earned ? color : 'transparent', shadowOpacity: 0.5, shadowRadius: 10, shadowOffset: { width: 0, height: 0 },
                  }}>
                    <Icon name={badge.icon as any} size={32} color={earned ? color : theme.textMuted} />
                    {!earned ? <Icon name="lock-closed" size={14} color={theme.textMuted} style={{ position: 'absolute', bottom: -2, end: -2, backgroundColor: theme.card, borderRadius: 8, padding: 1 }} /> : null}
                  </View>
                  <Txt variant="micro" color={color}>{rarityLabel(badge.rarity)}</Txt>
                  <Txt variant="caption" align="center" bold>{badgeTitle}</Txt>
                  <Txt variant="micro" color={theme.textMuted} align="center" numberOfLines={2}>
                    {t('achievements.howTo')}: {lang === 'ar' ? badge.descAr : badge.descEn}
                  </Txt>
                  {!earned && detail.achievable ? (
                    <View style={{ alignSelf: 'stretch', gap: spacing.s1 }}>
                      <ProgressBar progress={progress} height={5} color={color} />
                      <Txt variant="micro" color={theme.textMuted} align="center">
                        {detail.target > 1
                          ? t('badges.progressOf', {
                            current: String(detail.current),
                            target: String(detail.target),
                            unit: t(`day.unit.${badge.metric}` as any),
                          })
                          : `${Math.round(progress * 100)}%`}
                      </Txt>
                    </View>
                  ) : !earned ? (
                    <Tag label={t('badges.notAchievable')} color={theme.textMuted} bg={theme.bg} icon="hourglass" />
                  ) : earned ? (
                    <>
                      <Tag label={t('achievements.earned')} color={theme.success} bg={theme.successSoft} icon="checkmark" />
                      <Btn
                        title={t('achievements.share')}
                        size="sm"
                        variant="ghost"
                        icon="share-social"
                        onPress={async () => {
                          const text = `${t('achievements.shareTitle')}\n🏅 ${badgeTitle}\n${lang === 'ar' ? badge.descAr : badge.descEn}`;
                          try {
                            if (Platform.OS === 'web') {
                              if (navigator.share) await navigator.share({ text, title: t('achievements.shareTitle') });
                              else if (navigator.clipboard) await navigator.clipboard.writeText(text);
                              else await Clipboard.setStringAsync(text);
                            } else {
                              await Share.share({ message: text, title: t('achievements.shareTitle') });
                            }
                            toast(t('achievements.shareHint'), 'success');
                          } catch {
                            /* المستخدم ألغى المشاركة */
                          }
                        }}
                      />
                    </>
                  ) : (
                    <Tag label={t('achievements.locked')} color={theme.textMuted} bg={theme.bg} icon="lock-closed" />
                  )}
                </Card>
              </FadeIn>
            );
          })}
        </View>
      </ScrollView>

      {selectedBadge ? (
        <BadgeModal
          visible={selectedBadge != null}
          onClose={() => setSelectedBadge(null)}
          badgeName={lang === 'ar' ? selectedBadge.nameAr : selectedBadge.nameEn}
          badgeDesc={lang === 'ar' ? selectedBadge.descAr : selectedBadge.descEn}
          rarityLabel={rarityLabel(selectedBadge.rarity)}
          rarityColor={rarityColor(selectedBadge.rarity)}
          icon={selectedBadge.icon as any}
          progressLabel={detailOf(selectedBadge.code).achievable
            ? t('badges.progressOf', {
              current: String(detailOf(selectedBadge.code).current),
              target: String(detailOf(selectedBadge.code).target),
              unit: t(`day.unit.${selectedBadge.metric}` as any),
            })
            : t('badges.notAchievable')}
        />
      ) : null}
    </Screen>
  );
}

// ───────────────────────────── قواعد اللعبة (شفافية عامة) ─────────────────────────────

export function RulesGuideScreen({ navigation }: any) {
  const { t } = useI18n();
  const { theme } = useTheme();
  const { db } = useApp();
  const rv = (key: string, def: number) => {
    const r = db.rules.find((x) => x.key === key);
    return typeof r?.value === 'number' ? r.value : def;
  };

  const rows: Array<{ icon: keyof typeof Ionicons.glyphMap; label: string; value: string; color: string }> = [
    { icon: 'checkmark-circle', label: t('rules.presentPts'), value: `+${rv('points.present', 10)}`, color: theme.success },
    { icon: 'time', label: t('rules.latePts'), value: `+${rv('points.late', 7)}`, color: theme.warn },
    { icon: 'hourglass', label: t('rules.lateWindow'), value: t('rules.minutesX', { x: rv('attendance.late_window_min', 15) }), color: theme.brand },
    { icon: 'calendar', label: t('rules.monthBonus'), value: `+${rv('points.month_bonus', 50)}`, color: theme.teal },
    { icon: 'trophy', label: t('rules.completeBonus'), value: `+${rv('points.course_complete', 100)}`, color: theme.certGold },
    { icon: 'ribbon', label: t('rules.certPct'), value: `${rv('certificate.min_attendance_pct', 75)}%`, color: theme.brand },
    { icon: 'snow', label: t('rules.freezeMax'), value: `${rv('streak.freeze_max_hold', 2)}`, color: theme.info },
    { icon: 'trending-up', label: t('rules.leagueMove'), value: `${rv('league.promotion_pct', 15)}%`, color: theme.success },
    { icon: 'heart', label: t('rules.kudosQuota'), value: `${rv('kudos.monthly_quota_per_instructor', 200)}`, color: theme.danger },
  ];

  const streakRows: Array<{ icon: keyof typeof Ionicons.glyphMap; label: string; value: string; color: string }> = [
    { icon: 'flame', label: t('rules.streakSection'), value: `${rv('streak.min_sessions_week', 1)}`, color: theme.warn },
    { icon: 'snow', label: t('rules.freezeMax'), value: `${rv('streak.freeze_max_hold', 2)}`, color: theme.info },
  ];

  const leagueRows: Array<{ icon: keyof typeof Ionicons.glyphMap; label: string; value: string; color: string }> = [
    { icon: 'trending-up', label: t('rules.leagueMove'), value: `${rv('league.promotion_pct', 15)}%`, color: theme.success },
    { icon: 'trending-down', label: t('rules.leagueSection'), value: `${rv('league.relegation_pct', 15)}%`, color: theme.danger },
  ];

  return (
    <Screen label={t('rules.title')} style={{ flex: 1 }}>
      <Header title={t('rules.title')} back={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ padding: spacing.s5, gap: spacing.s4 }}>
        <FadeIn index={0}>
          <Card>
            <Row center gap={spacing.s2}>
              <Icon name="eye" size={18} color={theme.brand} />
              <Txt variant="caption" color={theme.textSecondary} style={{ flex: 1 }}>{t('rules.updatedBy')}</Txt>
            </Row>
          </Card>
        </FadeIn>

        <FadeIn index={1}>
          <Txt variant="h3">{t('rules.pointsSection')}</Txt>
          <Card noPad>
            {rows.slice(0, 5).map((r, i) => (
              <RuleLine key={i} {...r} last={i === 4} />
            ))}
          </Card>
        </FadeIn>

        <FadeIn index={2}>
          <Txt variant="h3">{t('rules.streakSection')}</Txt>
          <Card noPad>
            {streakRows.map((r, i) => (
              <RuleLine key={r.label} {...r} last={i === streakRows.length - 1} />
            ))}
          </Card>
        </FadeIn>

        <FadeIn index={3}>
          <Txt variant="h3">{t('rules.leagueSection')}</Txt>
          <Card noPad>
            {leagueRows.map((r, i) => (
              <RuleLine key={r.label} {...r} last={i === leagueRows.length - 1} />
            ))}
          </Card>
        </FadeIn>

        <FadeIn index={4}>
          <Txt variant="h3">{t('rules.certSection')}</Txt>
          <Card noPad>
            {rows.slice(5).map((r, i) => (
              <RuleLine key={i} {...r} last={i === rows.slice(5).length - 1} />
            ))}
          </Card>
        </FadeIn>
      </ScrollView>
    </Screen>
  );
}

function RuleLine({ icon, label, value, color, last }: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string; color: string; last?: boolean }) {
  const { theme } = useTheme();
  return (
    <Row center gap={spacing.s3} style={{ padding: 13, borderBottomWidth: last ? 0 : 1, borderBottomColor: theme.line }}>
      <View style={{ width: 36, height: 36, borderRadius: 11, backgroundColor: color + '1F', alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={17} color={color} />
      </View>
      <Txt variant="body" style={{ flex: 1 }}>{label}</Txt>
      <Txt variant="h3" color={color}>{value}</Txt>
    </Row>
  );
}
