import { useCallback, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import {
  DEFAULT_SOUND_SETTINGS,
  getSoundSettings,
  pickCustomSound,
  playPreview,
  setBundledSound,
  setSoundSettings,
  stopPreview,
  type SoundSettings,
} from 'wakepool-alarm'

export function useAlarmSound() {
  const [settings, setSettings] = useState<SoundSettings>(DEFAULT_SOUND_SETTINGS)
  const [missingCustom, setMissingCustom] = useState(false)

  const refresh = useCallback(() => {
    const next = getSoundSettings()
    setSettings(next)
    if (next.fallback) setMissingCustom(true)
  }, [])

  useFocusEffect(
    useCallback(() => {
      refresh()
      return () => stopPreview()
    }, [refresh]),
  )

  async function patch(partial: Partial<SoundSettings>) {
    setSettings(await setSoundSettings(partial))
  }

  async function chooseBundled(id: string) {
    const next = await setBundledSound(id)
    setSettings(next)
    setMissingCustom(false)
    playPreview()
  }

  async function chooseCustom() {
    const next = await pickCustomSound()
    if (!next) return
    setSettings(next)
    setMissingCustom(false)
    playPreview()
  }

  return { settings, missingCustom, patch, chooseBundled, chooseCustom }
}
