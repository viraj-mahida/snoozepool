import { useEffect, useState } from 'react'
import { Linking, Text, View } from 'react-native'
import { router } from 'expo-router'
import { wakeRecordAddress } from '../solana/program'
import { recordSummary, type WakeRecord } from '../solana/record'
import { addressExplorerUrl } from '../state/tx'
import { colors, type } from '../theme'
import { Card, GhostButton } from './ui'

/**
 * The owner's public wake record (program v3). Written only by the program,
 * so the streak here is the same one anyone can read from the chain.
 */
export function RecordCard({ owner, record }: { owner: string; record: WakeRecord | null }) {
  const [pda, setPda] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    wakeRecordAddress(owner as never)
      .then((address) => alive && setPda(address))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [owner])
  const { headline, detail } = recordSummary(record)
  return (
    <Card style={{ gap: 4 }} accessibilityLabel={`On-chain wake record. ${headline}. ${detail}`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={[type.label, { color: colors.paperDim }]}>ON-CHAIN WAKE RECORD</Text>
      </View>
      <Text style={type.headline}>{headline}</Text>
      <Text style={type.caption}>{detail}</Text>
      {record && pda ? (
        <GhostButton label="Check it on the explorer" onPress={() => void Linking.openURL(addressExplorerUrl(pda))} />
      ) : null}
      <GhostButton label="Wake buddies" onPress={() => router.push('/buddies')} />
    </Card>
  )
}
