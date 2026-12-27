/**
 * features/notifications — S25 مركز الإشعارات (مجمعة باليوم).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, FlatList, Platform, RefreshControl, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useApp } from '../../data/store';
import { useTheme } from '../../design/theme';
import { useI18n } from '../../i18n';
import { Btn, Card, CustomSwitch, Empty, Header, Input, Row, Screen, Sheet, Txt } from '../../design/components';
import {
  DEFAULT_PUSH_PREFERENCES, getPushPreferences, setPushPreferences, type PushPreferences,
} from '../../data/actions';
import { SUPABASE_ENABLED } from '../../data/supabase';
import { sizes, spacing } from '../../design/tokens';
import { isReducedMotion } from '../../design/motion';
import { sameDay, timePast } from '../../shared/format';
import { AppNotification } from '../../data/types';
import { screenForNotification } from '../../shared/notifyRoute';
import { Icon } from '../../design/icons';

const TYPE_META: Record<AppNotification['type'], { icon: keyof typeof Ionicons.glyphMap; color: string }> = {
  session: { icon: 'calendar', color: '#4F46E5' },
  excuse: { icon: 'shield', color: '#0EA5E9' },
  badge: { icon: 'medal', color: '#A855F7' },
  cert: { icon: 'ribbon', color: '#F0B429' },
  league: { icon: 'trophy', color: '#F59E0B' },
  broadcast: { icon: 'megaphone', color: '#14B8A6' },
  streak: { icon: 'flame', color: '#EF4444' },
  system: { icon: 'information-circle', color: '#64748B' },
};

interface NotificationCardProps {
  item: AppNotification;
  lang: 'ar' | 'en';
  theme: any;
  pulseAnim: Animated.Value;
  onPress: () => void;
}

const NotificationCard = React.memo(function NotificationCard({
  item,
  lang,
  theme,
  pulseAnim,
  onPress,
}: NotificationCardProps) {
  const meta = TYPE_META[item.type] || TYPE_META.system || { icon: 'information-circle', color: theme?.brand ?? '#64748B' };

  return (
    <Card
      onPress={onPress}
      style={{
        opacity: item.read ? 0.85 : 1,
        borderColor: item.read ? theme.line : meta.color + '55',
        borderStartWidth: item.read ? 0 : 3,
        borderStartColor: meta.color,
        marginBottom: 8,
      }}
    >
      <Row center gap={spacing.s3}>
        <View
          style={{
            width: 42,
            height: 42,
            borderRadius: 13,
            backgroundColor: meta.color + '1F',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name={meta.icon} size={19} color={meta.color} />
        </View>
        <View style={{ flex: 1, gap: spacing.s1 }}>
          <Txt variant="bodyMed">{item.title}</Txt>
          <Txt variant="caption" color={theme.textSecondary}>
            {item.body}
          </Txt>
          <Txt variant="micro" color={theme.textMuted}>
            {timePast(item.createdAt, lang)}
          </Txt>
        </View>
        {!item.read ? (
          <Animated.View
            style={{
              width: 9,
              height: 9,
              borderRadius: 5,
              backgroundColor: theme.brand,
              transform: [{ scale: isReducedMotion() ? 1 : pulseAnim }],
            }}
          />
        ) : null}
      </Row>
    </Card>
  );
});

interface NotificationGroupProps {
  label: string;
  rows: AppNotification[];
  lang: 'ar' | 'en';
  theme: any;
  pulseAnim: Animated.Value;
  onItemPress: (item: AppNotification) => void;
}

const NotificationGroup = React.memo(function NotificationGroup({
  label,
  rows,
  lang,
  theme,
  pulseAnim,
  onItemPress,
}: NotificationGroupProps) {
  if (rows.length === 0) return null;

  return (
    <View style={{ marginTop: 6 }}>
      <Txt variant="caption" color={theme.textMuted} style={{ marginBottom: 6 }}>
        {label}
      </Txt>
      {rows.map((n) => (
        <NotificationCard
          key={n.id}
          item={n}
          lang={lang}
          theme={theme}
          pulseAnim={pulseAnim}
          onPress={() => onItemPress(n)}
        />
      ))}
    </View>
  );
});

/**
 * حقل وقت HH:MM بسيط: خانتان رقميتان بلا منتقي منصّة (يعمل على الويب
 * والأجهزة بنفس الشكل)، مع تسمية وصول واضحة لكل خانة.
 */
function TimeField({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const { theme } = useTheme();
  const [hh, mm] = value.split(':');
  const parts: Array<{ key: 'h' | 'm'; text: string; max: number }> = [
    { key: 'h', text: hh ?? '00', max: 23 },
    { key: 'm', text: mm ?? '00', max: 59 },
  ];
  return (
    <Row center gap={spacing.s1}>
      {parts.map((p, idx) => (
        <React.Fragment key={p.key}>
          {idx === 1 ? <Txt variant="bodyMed" color={theme.textMuted}>:</Txt> : null}
          <Input
            value={p.text}
            onChange={(text) => {
              const digits = text.replace(/\D/g, '').slice(0, 2);
              const n = Math.min(p.max, Number(digits || '0'));
              const next = String(n).padStart(2, '0');
              onChange(p.key === 'h' ? `${next}:${mm ?? '00'}` : `${hh ?? '00'}:${next}`);
            }}
            label={`${label} ${idx === 0 ? 'HH' : 'MM'}`}
            width={sizes.timeField}
            accessibilityLabel={`${label} ${idx === 0 ? 'HH' : 'MM'}`}
          />
        </React.Fragment>
      ))}
    </Row>
  );
}

export function NotificationsScreen({ navigation }: any) {
  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (isReducedMotion()) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1.4, duration: 800, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 800, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulseAnim]);

  const { t, lang } = useI18n();
  const { theme } = useTheme();
  const { db, user, markNotificationsRead, refresh, syncing } = useApp();

  const mine = useMemo(() => {
    return (db.notifications || [])
      .filter((n) => n.userId === user?.id)
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [db.notifications, user?.id]);

  const hasUnread = useMemo(() => mine.some((n) => !n.read), [mine]);

  // ── تفضيلات الإشعارات (الخادم يفرضها عند توزيع الدفع) ──
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [prefs, setPrefs] = useState<PushPreferences>(DEFAULT_PUSH_PREFERENCES);
  const [prefsError, setPrefsError] = useState<string | null>(null);

  useEffect(() => {
    if (!SUPABASE_ENABLED || !user) return;
    let cancelled = false;
    void getPushPreferences().then((p) => {
      if (!cancelled) setPrefs(p);
    });
    return () => {
      cancelled = true;
    };
  }, [user]);

  // FUNC-11: نوع القيمة يحدّد نوع المفتاح (منطقية للتصنيفات، نص للساعات).
  type BooleanPrefKey = {
    [K in keyof PushPreferences]: PushPreferences[K] extends boolean ? K : never
  }[keyof PushPreferences];

  const togglePref = useCallback((key: BooleanPrefKey) => {
    setPrefs((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      // تفاؤلي مع تراجع عند فشل الخادم — لا يُترك المفتاح كاذبًا.
      void setPushPreferences(next).catch(() => {
        setPrefs(prev);
        setPrefsError(t('notif.prefsError'));
      });
      setPrefsError(null);
      return next;
    });
  }, [t]);

  const PREF_ROWS: Array<{ key: BooleanPrefKey; icon: keyof typeof Ionicons.glyphMap; label: string }> = useMemo(() => [
    { key: 'session', icon: 'calendar', label: t('notif.prefSession') },
    { key: 'excuse', icon: 'shield', label: t('notif.prefExcuse') },
    { key: 'cert', icon: 'ribbon', label: t('notif.prefCert') },
    { key: 'progress', icon: 'medal', label: t('notif.prefProgress') },
    { key: 'system', icon: 'megaphone', label: t('notif.prefSystem') },
    { key: 'quiet_enabled', icon: 'moon', label: t('notif.quietTitle') },
    { key: 'digest_enabled', icon: 'albums', label: t('notif.digestTitle') },
  ], [t]);

  /** FUNC-11: تحديث نافذة الحظر الليلي — تحقّق قبل الإرسال ثم حفظ تفاؤلي. */
  const setQuietWindow = useCallback((which: 'quiet_from' | 'quiet_to', value: string) => {
    if (!/^\d{2}:\d{2}$/.test(value)) return;
    setPrefs((prev) => {
      const next = { ...prev, [which]: value } as PushPreferences;
      if (next.quiet_from === next.quiet_to) {
        setPrefsError(t('notif.quietInvalid'));
        return prev;
      }
      void setPushPreferences(next).catch(() => {
        setPrefs(prev);
        setPrefsError(t('notif.prefsError'));
      });
      setPrefsError(null);
      return next;
    });
  }, [t]);

  const { todayRows, yesterdayRows, olderRows } = useMemo(() => {
    const now = Date.now();
    const yesterday = now - 86_400_000;
    return {
      todayRows: mine.filter((n) => sameDay(n.createdAt, now)),
      yesterdayRows: mine.filter((n) => sameDay(n.createdAt, yesterday)),
      olderRows: mine.filter((n) => !sameDay(n.createdAt, now) && !sameDay(n.createdAt, yesterday)),
    };
  }, [mine]);

  const handleCardPress = useCallback((n: AppNotification) => {
    const dest = screenForNotification(n.type, user?.role);
    if (dest) navigation.navigate(dest.name, dest.params);
  }, [navigation, user?.role]);

  const sections = useMemo(() => [
    { key: 'today', label: t('common.today'), rows: todayRows },
    { key: 'yesterday', label: t('common.yesterday'), rows: yesterdayRows },
    { key: 'earlier', label: t('notif.earlier'), rows: olderRows },
  ].filter((s) => s.rows.length > 0), [t, todayRows, yesterdayRows, olderRows]);

  return (
    <Screen label={t('notif.title')} style={{ flex: 1 }}>
      <Header
        title={t('notif.title')}
        back={() => navigation.goBack()}
        right={
          <Row gap={spacing.s2} center>
            {hasUnread ? (
              <Btn
                title={t('notif.markAllRead')}
                size="sm"
                variant="secondary"
                icon="checkmark-done"
                onPress={() => markNotificationsRead()}
              />
            ) : null}
            <Btn
              title={t('notif.prefsTitle')}
              size="sm"
              variant="secondary"
              icon="options"
              onPress={() => setPrefsOpen(true)}
            />
          </Row>
        }
      />
      <FlatList
        data={sections}
        keyExtractor={(s) => s.key}
        initialNumToRender={10}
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
        ListEmptyComponent={<Empty emoji="🔔" title={t('notif.empty')} />}
        renderItem={({ item: sec }) => (
          <NotificationGroup
            label={sec.label}
            rows={sec.rows}
            lang={lang}
            theme={theme}
            pulseAnim={pulseAnim}
            onItemPress={handleCardPress}
          />
        )}
      />

      <Sheet visible={prefsOpen} onClose={() => setPrefsOpen(false)} title={t('notif.prefsTitle')}>
        <Txt variant="caption" color={theme.textSecondary}>{t('notif.prefsHint')}</Txt>
        <View style={{ height: 12 }} />
        {PREF_ROWS.map((row) => (
          <Card key={row.key} style={{ marginBottom: 8 }}>
            <Row between center gap={spacing.s3}>
              <Row center gap={spacing.s3} style={{ flex: 1 }}>
                <Icon name={row.icon} size={19} color={theme.brand} />
                <Txt variant="bodyMed" style={{ flex: 1 }}>{row.label}</Txt>
              </Row>
              <CustomSwitch
                value={prefs[row.key]}
                onChange={() => togglePref(row.key)}
                accessibilityLabel={row.label}
              />
            </Row>
          </Card>
        ))}
        {prefs.quiet_enabled ? (
          <Card style={{ marginBottom: 8 }}>
            <Txt variant="micro" color={theme.textSecondary} style={{ marginBottom: 8 }}>
              {t('notif.quietHint')}
            </Txt>
            <Row center gap={spacing.s3} wrap>
              <Txt variant="caption" color={theme.textSecondary}>{t('notif.quietFrom')}</Txt>
              <TimeField value={prefs.quiet_from} onChange={(v) => setQuietWindow('quiet_from', v)} label={t('notif.quietFrom')} />
              <Txt variant="caption" color={theme.textSecondary}>{t('notif.quietTo')}</Txt>
              <TimeField value={prefs.quiet_to} onChange={(v) => setQuietWindow('quiet_to', v)} label={t('notif.quietTo')} />
            </Row>
          </Card>
        ) : null}
        {prefs.digest_enabled ? (
          <Txt variant="micro" color={theme.textMuted} style={{ marginBottom: 8 }}>{t('notif.digestHint')}</Txt>
        ) : null}
        {prefsError ? <Txt variant="caption" color={theme.danger}>{prefsError}</Txt> : null}
        {Platform.OS === 'web' ? (
          <Txt variant="micro" color={theme.textMuted}>{t('notif.prefsWebNote')}</Txt>
        ) : null}
      </Sheet>
    </Screen>
  );
}
