import { useCallback, useEffect, useMemo, useState } from 'react'
import { Alert, Linking, ScrollView, Share, Text, TextInput, Vibration, View } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { address as toAddress } from '@solana/kit'
import { CodeCamera } from '../components/Missions'
import { BackGlyph, Group, Header, IconButton, ListRow, PrimaryButton, Screen, SecondaryButton } from '../components/ui'
import { fetchWakeRecord, wakeRecordAddress } from '../solana/program'
import type { WakeRecord } from '../solana/record'
import { addressExplorerUrl } from '../state/tx'
import {
  addBuddy,
  boardLine,
  type Buddy,
  rankBoard,
  readBuddies,
  removeBuddy,
  shareText,
  shortAddress,
  upToday,
} from '../wake/buddies'
import { colors, type } from '../theme'
import { goBack } from '../nav'

const KEY = 'snoozepool.buddies.v1'

const inputStyle = {
  minHeight: 54,
  borderRadius: 16,
  borderWidth: 1,
  borderColor: colors.border,
  backgroundColor: colors.card,
  paddingHorizontal: 16,
  fontSize: 16,
  color: colors.paper,
} as const

/** Wake buddies: compare public on-chain wake records with people you know. */
export default function Buddies() {
  const wallet = useMobileWallet()
  const me = wallet.account?.address ?? null
  const rpc = wallet.client.rpc
  const [list, setList] = useState<Buddy[] | null>(null)
  const [records, setRecords] = useState<Record<string, WakeRecord | null>>({})
  const [adding, setAdding] = useState<'off' | 'type' | 'scan'>('off')
  const [input, setInput] = useState('')
  const [label, setLabel] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((json) => setList(readBuddies(json)))
      .catch(() => setList([]))
  }, [])

  const save = useCallback((next: Buddy[]) => {
    setList(next)
    void AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => undefined)
  }, [])

  const wallets = useMemo(() => [...(me ? [me] : []), ...(list ?? []).map((b) => b.address)], [me, list])

  const load = useCallback(async () => {
    const entries = await Promise.all(
      wallets.map(async (owner) => {
        const record = await fetchWakeRecord(rpc, toAddress(owner)).catch(() => undefined)
        return [owner, record] as const
      }),
    )
    setRecords((old) => {
      const next = { ...old }
      for (const [owner, record] of entries) if (record !== undefined) next[owner] = record
      return next
    })
  }, [rpc, wallets])

  useEffect(() => {
    void load()
  }, [load])

  const nowSec = Math.floor(Date.now() / 1000)
  const rows = rankBoard([
    ...(me ? [{ address: me, label: 'You', me: true, record: records[me] }] : []),
    ...(list ?? []).map((b) => ({ address: b.address, label: b.label, me: false, record: records[b.address] })),
  ])

  function tryAdd(value: string) {
    const result = addBuddy(list ?? [], value, label, me, Date.now())
    if ('error' in result) {
      setError(result.error)
      return false
    }
    save(result.list)
    setInput('')
    setLabel('')
    setError(null)
    setAdding('off')
    return true
  }

  function onScan(data: string) {
    if (adding !== 'scan') return
    if (tryAdd(data)) Vibration.vibrate(40)
  }

  async function openRecord(owner: string) {
    const pda = await wakeRecordAddress(toAddress(owner))
    void Linking.openURL(addressExplorerUrl(pda))
  }

  async function shareMine(owner: string) {
    const record = records[owner]
    const url = record ? addressExplorerUrl(await wakeRecordAddress(toAddress(owner))) : undefined
    void Share.share({ message: shareText(owner, record, url) })
  }

  function confirmRemove(buddy: { address: string; label: string }) {
    Alert.alert(`Remove ${buddy.label}?`, 'They won’t be told. You can add them again any time.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => save(removeBuddy(list ?? [], buddy.address)) },
    ])
  }

  return (
    <Screen>
      <Header
        title="Wake buddies"
        left={
          <IconButton accessibilityLabel="Back" onPress={() => goBack('/pool')}>
            <BackGlyph />
          </IconButton>
        }
      />
      <ScrollView
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32, gap: 16 }}
      >
        <Text style={[type.body, { marginTop: 8 }]}>
          Follow friends’ wallets and compare streaks. Every number here is read from the chain, written only by the
          SnoozePool program, so nobody can fake a streak. Your list stays on this phone.
        </Text>

        <Group title="Leaderboard" footer="Tap a row to check that record on the explorer.">
          {rows.length === 0 ? (
            <ListRow title="Connect a wallet to join the board" detail="Challenge tab → Get set up" last />
          ) : (
            rows.map((row, i) => (
              <ListRow
                key={row.address}
                leading={
                  <Text
                    style={[type.headline, { width: 28, color: i === 0 && row.record ? colors.dawn : colors.muted }]}
                  >
                    {i + 1}
                  </Text>
                }
                title={
                  row.me || row.label === shortAddress(row.address)
                    ? row.label
                    : `${row.label} · ${shortAddress(row.address)}`
                }
                detail={`${upToday(row.record, nowSec) ? 'Up today · ' : ''}${boardLine(row.record)}`}
                trailing={
                  <Text style={[type.headline, { color: row.record?.streak ? colors.success : colors.muted }]}>
                    {row.record ? `${row.record.streak}🔥` : '–'}
                  </Text>
                }
                onPress={row.record ? () => void openRecord(row.address) : undefined}
                last={i === rows.length - 1}
              />
            ))
          )}
        </Group>
        {list && list.length > 0 ? (
          <Group title="Manage">
            {list.map((buddy, i) => (
              <ListRow
                key={buddy.address}
                title={buddy.label}
                detail={buddy.label === shortAddress(buddy.address) ? undefined : shortAddress(buddy.address)}
                trailing={<Text style={[type.label, { color: colors.miss }]}>Remove</Text>}
                onPress={() => confirmRemove(buddy)}
                last={i === list.length - 1}
              />
            ))}
          </Group>
        ) : null}

        {adding === 'off' ? (
          <>
            <PrimaryButton label="Add a buddy" onPress={() => setAdding('type')} />
            {me ? <SecondaryButton label="Share my wallet" onPress={() => void shareMine(me)} /> : null}
          </>
        ) : (
          <View style={{ gap: 12 }}>
            {adding === 'scan' ? (
              <>
                <CodeCamera onCode={onScan} height={300} />
                <Text style={[type.caption, { textAlign: 'center' }]}>
                  Scan the QR on their wallet’s Receive screen.
                </Text>
              </>
            ) : (
              <TextInput
                value={input}
                onChangeText={(text) => {
                  setInput(text)
                  setError(null)
                }}
                placeholder="Their wallet address"
                placeholderTextColor={colors.muted}
                autoCapitalize="none"
                autoCorrect={false}
                accessibilityLabel="Buddy wallet address"
                returnKeyType="done"
                onSubmitEditing={() => tryAdd(input)}
                style={inputStyle}
              />
            )}
            <TextInput
              value={label}
              onChangeText={setLabel}
              placeholder="Name (optional)"
              placeholderTextColor={colors.muted}
              maxLength={24}
              accessibilityLabel="Buddy name"
              returnKeyType="done"
              onSubmitEditing={adding === 'type' ? () => tryAdd(input) : undefined}
              style={inputStyle}
            />
            {error ? <Text style={[type.label, { color: colors.miss }]}>{error}</Text> : null}
            {adding === 'type' ? <PrimaryButton label="Add" onPress={() => tryAdd(input)} /> : null}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <SecondaryButton
                label={adding === 'scan' ? 'Type it instead' : 'Scan a QR'}
                onPress={() => {
                  setError(null)
                  setAdding(adding === 'scan' ? 'type' : 'scan')
                }}
              />
              <SecondaryButton
                label="Cancel"
                onPress={() => {
                  setAdding('off')
                  setError(null)
                }}
              />
            </View>
          </View>
        )}
      </ScrollView>
    </Screen>
  )
}
