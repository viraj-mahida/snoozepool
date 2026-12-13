import { Redirect, Tabs } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { TabBar, type TabIconKind } from '../../components/ui'
import { useHistory } from '../../state/history'
import { colors } from '../../theme'

const TABS: { key: string; label: string; icon: TabIconKind }[] = [
  { key: 'index', label: 'Alarms', icon: 'clock' },
  { key: 'pool', label: 'Challenge', icon: 'target' },
  { key: 'settings', label: 'Settings', icon: 'sliders' },
]

export default function TabsLayout() {
  const { ready, prefs } = useHistory()
  if (ready && !prefs.onboarded) return <Redirect href="/welcome" />
  return (
    <Tabs
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.ink } }}
      tabBar={({ state, navigation }) => (
        <SafeAreaView edges={['bottom']} style={{ backgroundColor: colors.ink }}>
          <TabBar
            tabs={TABS}
            active={state.routes[state.index]?.name ?? 'index'}
            onSelect={(key) => navigation.navigate(key)}
          />
        </SafeAreaView>
      )}
    >
      <Tabs.Screen name="index" />
      <Tabs.Screen name="pool" />
      <Tabs.Screen name="settings" />
    </Tabs>
  )
}
