/**
 * design/celebrations.tsx — لحظات الاحتفال المدروسة نفسيًا (وثيقة 03 S18 / 05 §5.3):
 * كونفيتي جسيمات + رسم ✓ بالأنيميشن + طيران النقاط + انبثاق الشارات.
 * تصميم Apple Liquid Glass.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Modal, Platform, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { LinearGradient } from 'expo-linear-gradient';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as Sharing from 'expo-sharing';
import * as Haptics from 'expo-haptics';
import { useTheme } from './theme';
import { Btn, Tag, Txt } from './components';
import { duration, isReducedMotion } from './motion';
import { radii, spacing } from './tokens';
import { useI18n } from '../i18n';
import { MasarMascot } from './mascot';
import { ConfettiExplosion } from './animations';
import { Icon } from './icons';
import { useFocusTrap } from './a11y/useFocusTrap';
import { PUBLIC_APP_URL } from '../shared/links';

// ── جسيمات الكونفيتي ──
const CONFETTI_COLORS = ['#007AFF', '#5856D6', '#30D158', '#FF9F0A', '#FF3B30', '#FFB800', '#34C759'];

export function ConfettiBurst({ count = 35 }: { count?: number }) {
  const particles = useMemo(() => {
    return Array.from({ length: Math.min(count, 40) }).map((_, i) => ({
      key: i,
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      x: new Animated.Value(0),
      y: new Animated.Value(0),
      opacity: new Animated.Value(1),
      dx: (Math.random() - 0.5) * 280,
      dy: -(60 + Math.random() * 240),
      size: 5 + Math.random() * 6,
      round: Math.random() > 0.5,
    }));
  }, [count]);

  useEffect(() => {
    if (isReducedMotion()) return;
    particles.forEach((p) => {
      const delay = Math.random() * 120;
      Animated.parallel([
        Animated.timing(p.x, { toValue: p.dx, duration: duration.celebration + Math.random() * 400, delay, useNativeDriver: true }),
        Animated.timing(p.y, { toValue: 300 + Math.random() * 120, duration: duration.celebration + Math.random() * 400, delay, useNativeDriver: true }),
        Animated.timing(p.opacity, { toValue: 0, duration: duration.celebration + Math.random() * 300, delay: delay + 200, useNativeDriver: true }),
      ]).start();
    });
  }, [particles]);

  if (isReducedMotion()) return null;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 160, alignSelf: 'center', zIndex: 5 }}>
      {particles.map((p) => (
        <Animated.View
          key={p.key}
          pointerEvents="none"
          style={{
            position: 'absolute',
            width: p.size,
            height: p.round ? p.size : p.size * 1.6,
            borderRadius: p.round ? p.size / 2 : 2,
            backgroundColor: p.color,
            opacity: p.opacity,
            transform: [{ translateX: p.x }, { translateY: p.y }, { rotate: `${(p.key * 47) % 180}deg` }],
          }}
        />
      ))}
    </View>
  );
}

// ── علامة ✓ ترسم نفسها (stroke) ──
export function DrawnCheck({ size = 120, color, onDone }: { size?: number; color: string; onDone?: () => void }) {
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(progress, {
      toValue: 1,
      duration: isReducedMotion() ? 200 : 480,
      useNativeDriver: false,
    }).start(() => onDone?.());
  }, [progress, onDone]);
  const AnimatedPath = Animated.createAnimatedComponent(Path);
  const checkLen = 80;
  const dash = progress.interpolate({ inputRange: [0, 1], outputRange: [checkLen, 0] });
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100">
      <Circle cx={50} cy={50} r={46} stroke={color} strokeWidth={2.5} fill="none" opacity={0.2} />
      <AnimatedPath
        d="M30 52 L45 66 L72 36"
        stroke={color}
        strokeWidth={7}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
        strokeDasharray={`${checkLen}`}
        strokeDashoffset={dash}
      />
    </Svg>
  );
}

// ── نافذة نجاح موحدة (Apple Glass) ──
export function CelebrationModal({
  visible, onClose, title, subtitle, points, streakSafe, emoji = '🎉',
  fly = true,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  points?: number;
  streakSafe?: boolean;
  emoji?: string;
  fly?: boolean;
}) {
  const { theme, isDark } = useTheme();
  const { t } = useI18n();
  const flyAnim = useRef(new Animated.Value(0)).current;
  // A11Y-12: حصر التركيز داخل نافذة الاحتفال + Escape يُغلق + إرجاع التركيز
  const trapRef = useFocusTrap<View>({ active: visible, onEscape: onClose });
  useEffect(() => {
    if (visible && points != null && fly) {
      flyAnim.setValue(0);
      Animated.spring(flyAnim, { toValue: 1, useNativeDriver: true, damping: 12, stiffness: 200 }).start();
    }
  }, [visible, points, fly, flyAnim]);

  if (!visible) return null;
  return (
    <Modal transparent visible={visible} animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: theme.overlay, alignItems: 'center', justifyContent: 'center', padding: spacing.s5 }}>
        <ConfettiBurst count={30} />
        <ConfettiExplosion count={32} />
        <Animated.View
          ref={trapRef as unknown as React.Ref<View>}
          accessibilityRole="alert"
          accessibilityLabel={`${title}. ${subtitle ?? ''}`}
          {...(Platform.OS === 'web'
            ? ({ role: 'alertdialog', 'aria-modal': true, 'aria-label': title } as unknown as object)
            : {})}
          style={{
            backgroundColor: theme.card,
            borderRadius: radii.xxl,
            padding: spacing.s6,
            alignItems: 'center',
            width: '100%',
            maxWidth: 380,
            borderWidth: 1,
            borderColor: theme.fillBorder,
            shadowColor: theme.glassShadow,
            shadowOpacity: 0.15,
            shadowRadius: 30,
            shadowOffset: { width: 0, height: 12 },
            gap: spacing.s3,
          }}
        >
          <MasarMascot size={110} mode={streakSafe ? 'streak_fire' : 'celebrating'} interactive />
          <Txt variant="h2" align="center">{title}</Txt>
          {subtitle ? <Txt variant="body" color={theme.textSecondary} align="center">{subtitle}</Txt> : null}
          {points != null && fly ? (
            <Animated.View style={{
              backgroundColor: theme.brandSoft,
              borderRadius: radii.full,
              paddingHorizontal: 20, paddingVertical: 10,
              opacity: flyAnim,
              transform: [{ translateY: flyAnim.interpolate({ inputRange: [0, 1], outputRange: [-30, 0] }) }, { scale: flyAnim.interpolate({ inputRange: [0, 1], outputRange: [1.4, 1] }) }],
            }}>
              <Txt variant="h3" color={theme.brandText}>+{points}</Txt>
            </Animated.View>
          ) : null}
          {streakSafe ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.s2 }}>
              <Icon name="flame" size={18} color={theme.flameFrom} />
              <Text style={{ fontSize: 24 }}>{emoji}</Text>
            </View>
          ) : null}
          <View style={{ alignSelf: 'stretch', gap: spacing.s2, marginTop: 10 }}>
            <Btn
              variant="secondary"
              icon="share-social-outline"
              title={t('common.share')}
              onPress={async () => {
                if (!isReducedMotion()) {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
                }
                const shareText = t('share.achievementText', {
                  title,
                  subtitle: subtitle ? `${subtitle}\n` : '',
                  points: points != null ? `${t('share.pointsLine', { points })}\n` : '',
                  url: PUBLIC_APP_URL,
                });
                if (Platform.OS === 'web') {
                  if (typeof navigator !== 'undefined' && navigator.share) {
                    await navigator.share({ title, text: shareText, url: PUBLIC_APP_URL }).catch(() => {});
                  } else if (typeof navigator !== 'undefined' && navigator.clipboard) {
                    await navigator.clipboard.writeText(shareText);
                  }
                } else {
                  if (await Sharing.isAvailableAsync()) {
                    await Sharing.shareAsync(PUBLIC_APP_URL, { dialogTitle: title });
                  }
                }
              }}
              size="lg"
              full
            />
            <Btn title={t('common.continue')} onPress={onClose} size="lg" full />
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

// ── انبثاق شارة مكتسبة (Apple Glass) ──
export function BadgeModal({ visible, onClose, badgeName, badgeDesc, rarityLabel, rarityColor, icon, progressLabel }: {
  visible: boolean; onClose: () => void; badgeName: string; badgeDesc: string;
  rarityLabel: string; rarityColor: string; icon: keyof typeof Ionicons.glyphMap;
  /** سطر التقدّم الحقيقي (مثال: «2 من 4 محاضرات») — يُعرض داخل نافذة الشارة. */
  progressLabel?: string;
}) {
  const { theme, isDark } = useTheme();
  const { t } = useI18n();
  const scale = useRef(new Animated.Value(0.3)).current;
  const rotate = useRef(new Animated.Value(0)).current;
  // A11Y-12: حصر التركيز داخل نافذة الشارة
  const trapRef = useFocusTrap<View>({ active: visible, onEscape: onClose });
  useEffect(() => {
    if (visible) {
      scale.setValue(isReducedMotion() ? 1 : 0.3);
      rotate.setValue(isReducedMotion() ? 1 : 0);
      if (!isReducedMotion()) {
        Animated.parallel([
          Animated.spring(scale, { toValue: 1, useNativeDriver: true, damping: 9, stiffness: 180 }),
          Animated.spring(rotate, { toValue: 1, useNativeDriver: true, damping: 15, stiffness: 80 }),
        ]).start();
      }
    }
  }, [visible, scale, rotate]);
  if (!visible) return null;

  const rotateDeg = rotate.interpolate({ inputRange: [0, 1], outputRange: ['-15deg', '0deg'] });

  return (
    <Modal transparent visible={visible} animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: theme.overlay, alignItems: 'center', justifyContent: 'center', padding: spacing.s5 }}>
        <ConfettiBurst count={30} />
        <Animated.View
          ref={trapRef as unknown as React.Ref<View>}
          accessibilityRole="alert"
          accessibilityLabel={t('a11y.newBadge', { name: badgeName, desc: badgeDesc })}
          {...(Platform.OS === 'web'
            ? ({ role: 'alertdialog', 'aria-modal': true, 'aria-label': badgeName } as unknown as object)
            : {})}
          style={{
            transform: [{ scale }, { rotateY: rotateDeg }],
            backgroundColor: theme.card,
            borderRadius: radii.xxl,
            padding: spacing.s6,
            alignItems: 'center',
            width: '100%',
            maxWidth: 360,
            gap: spacing.s4,
            borderWidth: 1,
            borderColor: theme.fillBorder,
            shadowColor: theme.glassShadow,
            shadowOpacity: 0.15,
            shadowRadius: 30,
            shadowOffset: { width: 0, height: 12 },
          }}
        >
          {/* Badge icon with rarity glow */}
          <View style={{ position: 'relative' }}>
            <View pointerEvents="none" style={{
              position: 'absolute', width: 140, height: 140, borderRadius: 70,
              backgroundColor: rarityColor + '15',
              top: -15, left: -15,
            }} />
            <Animated.View style={{
              width: 110, height: 110, borderRadius: 55,
              backgroundColor: rarityColor + '1A',
              borderWidth: 3, borderColor: rarityColor,
              alignItems: 'center', justifyContent: 'center',
              shadowColor: rarityColor,
              shadowOpacity: 0.3,
              shadowRadius: 16,
              shadowOffset: { width: 0, height: 6 },
            }}>
              <Icon name={icon} size={52} color={rarityColor} />
            </Animated.View>
          </View>
          <Txt variant="caption" color={rarityColor}>{rarityLabel}</Txt>
          <Txt variant="h1" align="center">{badgeName}</Txt>
          <Txt variant="body" color={theme.textSecondary} align="center">{badgeDesc}</Txt>
          {progressLabel ? (
            <Tag label={progressLabel} color={rarityColor} bg={rarityColor + '1A'} icon="stats-chart" />
          ) : null}
          <View style={{ alignSelf: 'stretch', marginTop: 10 }}>
            <Btn title={t('common.awesome')} onPress={onClose} size="lg" full />
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}
