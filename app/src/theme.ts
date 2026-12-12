import { Platform, StyleSheet } from 'react-native'

export const colors = {
  ink: '#F2F0EC',
  inkLift: '#F7F5F2',
  surface: '#FFFFFF',
  surfaceLift: '#ECE9E4',
  card: '#FFFFFF',
  border: '#E4E1DB',
  line: '#ECE9E4',
  paper: '#1A1715',
  paperDim: '#57514B',
  muted: '#6B645E',
  faint: '#D6D1C9',
  dawn: '#C2410C',
  dawnDeep: '#9A3412',
  dawnSoft: '#FDE7DC',
  onDawn: '#FFFFFF',
  success: '#276B43',
  successSoft: '#E3F1E8',
  dusk: '#6B5A80',
  miss: '#B42318',
  missSoft: '#FDE8E6',
}

export const shadow = Platform.select({
  ios: { shadowColor: '#1A1715', shadowOpacity: 0.05, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
  default: {},
}) as object

export const accentShadow = Platform.select({
  ios: { shadowColor: '#C2410C', shadowOpacity: 0.25, shadowRadius: 12, shadowOffset: { width: 0, height: 6 } },
  default: { elevation: 3 },
}) as object

const sans = Platform.select({ ios: 'System', android: 'sans-serif', default: 'system-ui' }) as string

export const fonts = { sans, serif: sans, medium: sans }

export const type = StyleSheet.create({
  wordmarkItalic: { fontFamily: sans, fontSize: 20, fontWeight: '700', color: colors.paper, letterSpacing: -0.4 },
  wordmarkSans: { fontFamily: sans, fontSize: 20, fontWeight: '700', color: colors.dawn, letterSpacing: -0.4 },
  display: {
    fontFamily: sans,
    fontSize: 44,
    fontWeight: '600',
    letterSpacing: -1.2,
    lineHeight: 50,
    color: colors.paper,
    textAlign: 'center',
  },
  title: { fontFamily: sans, fontSize: 22, fontWeight: '600', letterSpacing: -0.4, color: colors.paper },
  headline: { fontFamily: sans, fontSize: 17, fontWeight: '600', color: colors.paper },
  kicker: { fontFamily: sans, fontSize: 17, fontWeight: '600', color: colors.paper },
  hour: {
    fontFamily: sans,
    fontSize: 80,
    fontWeight: '600',
    color: colors.paper,
    letterSpacing: -3,
    lineHeight: 88,
    fontVariant: ['tabular-nums'],
  },
  colon: { fontFamily: sans, fontSize: 64, fontWeight: '600', color: colors.paper, lineHeight: 80 },
  period: { fontFamily: sans, fontWeight: '500', color: colors.paper, marginLeft: 3 },
  body: { fontFamily: sans, fontSize: 16, lineHeight: 23, color: colors.paperDim },
  detail: { fontFamily: sans, fontSize: 15, lineHeight: 21, color: colors.paperDim, textAlign: 'center' },
  label: { fontFamily: sans, fontSize: 14, fontWeight: '500', color: colors.paperDim },
  caption: { fontFamily: sans, fontSize: 13, lineHeight: 18, color: colors.muted },
  button: { fontFamily: sans, fontSize: 16, fontWeight: '600', color: colors.onDawn },
  ghost: { fontFamily: sans, fontSize: 16, fontWeight: '600', color: colors.paper },
  section: {
    fontFamily: sans,
    fontSize: 13,
    fontWeight: '600',
    color: colors.muted,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
})
