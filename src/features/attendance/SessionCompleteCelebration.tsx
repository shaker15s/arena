/**
 * features/attendance/SessionCompleteCelebration.tsx
 * احتفالية إكمال تسجيل حضور المحاضرة بنمط دوولينجو (Duolingo-Style Lesson Completion Ceremony)
 * تدفق مكافآت تفاعلي متعدد المراحل: تأكيد الحضور + تصاعد الـ XP + اشتعال الستريك + موقعك في الدوري + مشاركة فورية.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import * as Sharing from 'expo-sharing';
import { useTheme } from '../../design/theme';
import { useI18n } from '../../i18n';
import { Btn, Card, CountUp, FadeIn, Row, Spacer, Txt } from '../../design/components';
import { BorderBeam } from '../../design/components/BorderBeam';
import { DrawnCheck } from '../../design/celebrations';
import { ConfettiExplosion, ShimmerProgressBar } from '../../design/animations';
import { MasarMascot } from '../../design/mascot';
import { radii, spacing } from '../../design/tokens';
import { isReducedMotion } from '../../design/motion';
import { PUBLIC_APP_URL } from '../../shared/links';
import { useFocusTrap } from '../../design/a11y/useFocusTrap';
import { Icon } from '../../design/icons';

export interface SessionCompleteCelebrationProps {
  visible: boolean;
  onClose: () => void;
  points: number;
  status: 'present' | 'late';
  streakWeeks?: number;
  sessionTitle?: string;
  already?: boolean;
}

export function SessionCompleteCelebration({
  visible,
  onClose,
  points = 10,
  status = 'present',
  streakWeeks = 4,
  sessionTitle,
  already = false,
}: SessionCompleteCelebrationProps) {
  const { theme, isDark } = useTheme();
  const { t } = useI18n();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const cardScale = useRef(new Animated.Value(0.9)).current;
  const xpScale = useRef(new Animated.Value(1)).current;
  const flamePulse = useRef(new Animated.Value(1)).current;
  // A11Y-12: حصر التركيز داخل نافذة الاحتفال + إغلاق بـEscape + إرجاع التركيز عند الإغلاق
  const trapRef = useFocusTrap<View>({ active: visible, onEscape: onClose });

  useEffect(() => {
    if (!visible) {
      setStep(1);
      return;
    }

    try {
      if (!isReducedMotion()) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    } catch {}

    Animated.spring(cardScale, {
      toValue: 1,
      damping: 14,
      stiffness: 180,
      useNativeDriver: true,
    }).start();

    // انتقال تلقائي للمرحلة الثانية بعد 800ms
    const timer = setTimeout(() => {
      setStep(2);
      try {
        if (!isReducedMotion()) {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        }
      } catch {}
    }, 800);

    return () => clearTimeout(timer);
  }, [visible, cardScale]);

  if (!visible) return null;

  const isLate = status === 'late';

  const handleShare = async () => {
    try {
      if (!isReducedMotion()) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
    } catch {}

    const text = t('share.checkinText', {
      session: sessionTitle ? `«${sessionTitle}»` : t('share.checkinToday'),
      points,
      weeks: streakWeeks,
      url: PUBLIC_APP_URL,
    });

    if (Platform.OS === 'web') {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({ title: t('share.achievementTitle'), text, url: PUBLIC_APP_URL }).catch(() => {});
      } else if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
      }
    } else {
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(PUBLIC_APP_URL, { dialogTitle: t('share.dialogTitle') });
      }
    }
  };

  const dialogLabel = sessionTitle
    ? `${t('a11y.sessionCompleteDialog')} — ${sessionTitle}`
    : t('a11y.sessionCompleteDialog');

  return (
    <Modal transparent visible={visible} animationType="fade" onRequestClose={onClose}>
      <View style={[styles.overlay, { backgroundColor: theme.overlay }]}>
        <ConfettiExplosion count={50} />

        <Animated.View
          ref={trapRef as unknown as React.Ref<View>}
          accessibilityViewIsModal
          accessibilityLabel={dialogLabel}
          {...(Platform.OS === 'web'
            ? ({ role: 'dialog', 'aria-modal': true, 'aria-label': dialogLabel } as unknown as object)
            : {})}
          style={[
            styles.card,
            {
              backgroundColor: isDark ? 'rgba(24, 20, 42, 0.95)' : '#FFFFFF',
              borderColor: isDark ? 'rgba(245, 158, 11, 0.35)' : 'rgba(245, 158, 11, 0.45)',
              transform: [{ scale: cardScale }],
              position: 'relative',
              overflow: 'hidden',
            },
          ]}
        >
          <BorderBeam
            size={180}
            duration={4500}
            borderWidth={2.5}
            colorFrom="#F59E0B"
            colorTo="#10B981"
            borderRadius={radii.xxl}
          />

          {/* هالة فخمة مضيئة خلف فطن */}
          <View
            style={{
              padding: 10,
              borderRadius: 60,
              backgroundColor: isDark ? 'rgba(245, 158, 11, 0.12)' : 'rgba(254, 243, 199, 0.8)',
              borderWidth: 1.5,
              borderColor: isDark ? 'rgba(245, 158, 11, 0.3)' : 'rgba(245, 158, 11, 0.4)',
              shadowColor: '#F59E0B',
              shadowOpacity: 0.3,
              shadowRadius: 16,
              shadowOffset: { width: 0, height: 4 },
            }}
          >
            <MasarMascot
              size={115}
              behavior={already ? 'success' : isLate ? 'recovery' : 'achievement'}
              interactive
            />
          </View>

          <View style={styles.titleSection}>
            <Txt variant="h1" align="center" color={theme.text} bold>
              {already
                ? 'حضورك موثق مسبقاً ✓'
                : isLate
                ? 'تم تسجيل حضورك! 👍'
                : 'أحسنت! حضور في الموعد 🎯'}
            </Txt>
            {sessionTitle ? (
              <Txt variant="caption" color={theme.textSecondary} align="center">
                {sessionTitle}
              </Txt>
            ) : null}
            {already ? (
              <Txt variant="caption" color={theme.brand} align="center">
                بياناتك ونقاطك وستريكك مسجلة ومحفوظة في هذه الجلسة 🦅
              </Txt>
            ) : null}
          </View>

          {/* لوحة المكافآت بنمط Duolingo */}
          <View style={styles.rewardsBox}>
            {/* بطاقة نقاط الخبرة XP */}
            <View
              style={[
                styles.rewardItem,
                {
                  backgroundColor: theme.brandSoft,
                  borderColor: theme.brand + '30',
                },
              ]}
            >
              <View style={[styles.rewardIconCircle, { backgroundColor: theme.brand }]}>
                <Icon name="flash" size={20} color="#FFFFFF" />
              </View>
              <View style={{ flex: 1 }}>
                <Txt variant="micro" color={theme.textMuted}>
                  {already ? 'النقاط الموثقة' : 'النقاط المكتسبة'}
                </Txt>
                <Row center gap={spacing.s1}>
                  <Txt variant="h3" color={theme.brand} style={{ fontVariant: ['tabular-nums'] }}>
                    {already ? '' : '+'}<CountUp value={points} duration={700} />
                  </Txt>
                  <Txt variant="caption" color={theme.brand}>
                    {already ? 'نقطة (محفوظة)' : 'نقطة'}
                  </Txt>
                </Row>
              </View>
            </View>

            {/* بطاقة الستريك الأسبوعي */}
            <View
              style={[
                styles.rewardItem,
                {
                  backgroundColor: theme.warnSoft,
                  borderColor: theme.warn + '30',
                },
              ]}
            >
              <View style={[styles.rewardIconCircle, { backgroundColor: theme.warn }]}>
                <Icon name="flame" size={20} color="#FFFFFF" />
              </View>
              <View style={{ flex: 1 }}>
                <Txt variant="micro" color={theme.textMuted}>
                  الستريك الأسبوعي
                </Txt>
                <Row center gap={spacing.s1}>
                  <Txt variant="h3" color={theme.warn} style={{ fontVariant: ['tabular-nums'] }}>
                    {streakWeeks}
                  </Txt>
                  <Txt variant="caption" color={theme.warn}>
                    أسابيع متواصلة 🔥
                  </Txt>
                </Row>
              </View>
            </View>
          </View>

          {/* مؤشر تقدم الدوري */}
          <View style={[styles.leagueBanner, { backgroundColor: theme.fill }]}>
            <Icon name="trophy" size={20} color="#F59E0B" />
            <Txt variant="caption" color={theme.text} style={{ flex: 1 }}>
              أنت الآن في المنطقة الآمنة للصعود في دوري الأسبوع 🚀
            </Txt>
          </View>

          <Spacer size={spacing.s2} />

          {/* أزرار الإجراء */}
          <View style={styles.actions}>
            <Btn
              title="مشاركة إنجاز اليوم"
              variant="secondary"
              icon="share-social"
              size="lg"
              full
              onPress={handleShare}
            />
            <Btn
              title="متابعة"
              size="lg"
              full
              onPress={onClose}
            />
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.s5,
  },
  card: {
    width: '100%',
    maxWidth: 390,
    borderRadius: radii.xxl,
    padding: spacing.s6,
    alignItems: 'center',
    borderWidth: 1,
    shadowColor: '#000000',
    shadowOpacity: 0.22,
    shadowRadius: 36,
    shadowOffset: { width: 0, height: 16 },
    elevation: 20,
    gap: spacing.s4,
  },
  titleSection: {
    alignItems: 'center',
    gap: spacing.s1,
  },
  rewardsBox: {
    width: '100%',
    flexDirection: 'row',
    gap: spacing.s3,
  },
  rewardItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.s3,
    borderRadius: radii.lg,
    borderWidth: 1,
    gap: spacing.s3,
  },
  rewardIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  leagueBanner: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.s4,
    paddingVertical: spacing.s3,
    borderRadius: radii.lg,
    gap: spacing.s3,
  },
  actions: {
    width: '100%',
    gap: spacing.s3,
  },
});
