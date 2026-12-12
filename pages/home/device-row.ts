import { countRenderableControls } from '../../common/framework/custom-card-types'
import type { CustomBleCard } from '../../common/framework/custom-card-types'
import type { DeviceProfileV5 } from '../../common/framework/device-profile-types'
import type { DeviceProfileBindingRecord } from '../../common/framework/device-profile-binding-store'

const iconRules = [
  { icon: 'light', pattern: /灯|照明|light|lamp|bulb|\bled\b|rgb/i },
  { icon: 'sport', pattern: /跳绳|运动|健身|计步|rope|sport|fitness/i },
  { icon: 'temperature', pattern: /温度|温湿|测温|温控|thermo|temp|humidity/i },
  { icon: 'lock', pattern: /锁|门禁|lock/i },
  { icon: 'fan', pattern: /风扇|风机|fan/i },
  { icon: 'switch', pattern: /开关|插座|继电器|switch|relay|socket|plug/i },
]

// 只选择本地图标，通用的 control / bluetooth 提示仍允许按名称识别。
function deviceIcon(hint: string | undefined, name: string): string {
  return iconRules.find(rule => rule.pattern.test(hint || ''))?.icon
    || iconRules.find(rule => rule.pattern.test(name))?.icon
    || 'bluetooth'
}

export function deviceRow(config: CustomBleCard | DeviceProfileV5, binding?: DeviceProfileBindingRecord) {
  const card = config.schemaVersion === 4 ? config : undefined
  const panel = config.schemaVersion === 5 ? config.controlPanel : config
  const bound = Boolean(card ? card.device?.deviceId : binding?.deviceId)
  const deviceName = (card ? card.device?.name : binding?.deviceName) || ''
  const name = config.name || deviceName || '未命名设备'
  const count = countRenderableControls(config)
  const color = panel?.color || ''
  const draft = card?.status === 'draft'
  return {
    key: (card ? 'card:' : 'profile:') + config.id,
    id: config.id,
    isProfile: !card,
    name,
    icon: deviceIcon(panel?.icon, name + ' ' + deviceName),
    tint: /^#[0-9a-f]{6}$/i.test(color) ? color : '',
    detail: [
      bound && (deviceName && deviceName !== name ? deviceName : '已绑定'),
      count > 0 && count + ' 个控件',
    ].filter(Boolean).join(' · '),
    status: draft ? '草稿' : bound ? '未连接' : '未绑定',
  }
}

export type DeviceRow = ReturnType<typeof deviceRow>
