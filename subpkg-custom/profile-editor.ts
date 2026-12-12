import { createEmptyCard } from '../common/framework/custom-card-types'
import type { CustomBleCard } from '../common/framework/custom-card-types'
import type { DeviceProfileV5 } from '../common/framework/device-profile-types'

// The card only models the editable panel. Never flatten multi-variant GATT into it.
export function profileToEditorCard(profile: DeviceProfileV5): CustomBleCard {
  const panel = profile.controlPanel
  const card = createEmptyCard()
  return {
    ...card,
    id: profile.id,
    name: profile.name,
    description: profile.description || '',
    icon: panel?.icon || card.icon,
    color: panel?.color || card.color,
    ...(panel?.ui ? { ui: panel.ui } : {}),
    protocol: panel?.protocol || card.protocol,
    controls: [...(panel?.controls || [])].sort((a, b) => a.order - b.order),
  }
}

export function mergeProfileEdits(profile: DeviceProfileV5, card: CustomBleCard): DeviceProfileV5 {
  if (card.id !== profile.id) throw new Error('设备配置已变化，请重新打开')
  return {
    ...profile,
    name: card.name.trim(),
    description: card.description,
    controlPanel: {
      ...profile.controlPanel,
      color: card.color,
      ...(card.ui ? { ui: card.ui } : {}),
      protocol: card.protocol,
      controls: card.controls,
    },
  }
}
