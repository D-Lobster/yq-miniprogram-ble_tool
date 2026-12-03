/**
 * @file gatt-diagnostics.ts
 * @brief Human-readable GATT inventory and endpoint failure summaries.
 *
 * Pure formatting helpers shared by the device-profile page and regression tests.
 */

import type { GattInventory } from './gatt-inventory'
import type {
  DeviceGattEndpointResolution,
  EndpointAttemptStatus,
  EndpointResolution,
} from './device-profile-matcher'

const ROLE_LABELS = {
  write: 'Write',
  rx: 'RX',
  read: 'Read',
} as const

const ATTEMPT_LABELS: Record<EndpointAttemptStatus, string> = {
  selected: '匹配成功',
  'service-not-found': '未发现目标 Service',
  'characteristic-not-found': '未发现目标 Characteristic',
  'service-discovery-failed': 'Service 特征发现失败',
  'duplicate-service': 'Service UUID 重复',
  'duplicate-characteristic': 'Characteristic UUID 重复',
  'property-mismatch': 'Properties 不匹配',
}

const RESOLUTION_LABELS: Record<EndpointResolution['status'], string> = {
  selected: '已确定',
  unconfigured: '未配置',
  'not-found': '未找到可用端点',
  indeterminate: '无法安全确定',
}

/** Show Bluetooth SIG base UUIDs as their short 16-bit form. */
export function compactGattUuid(value: string): string {
  const uuid = String(value || '').trim().toUpperCase()
  const match = uuid.match(/^0000([0-9A-F]{4})-0000-1000-8000-00805F9B34FB$/)
  return match ? match[1] : uuid
}

export function formatGattInventoryDetails(inventory: GattInventory): string[] {
  if (inventory.services.length === 0) return ['平台未发现任何 GATT Service']

  return inventory.services.flatMap((service, serviceIndex) => {
    const serviceFlags = [
      service.isPrimary ? 'Primary' : 'Secondary',
      service.discoveryStatus === 'error' ? '发现失败' : '发现成功',
      service.duplicateUuid ? 'UUID 重复' : '',
    ].filter(Boolean)
    const lines = [
      'Service ' + (serviceIndex + 1) + '：' +
      compactGattUuid(service.uuid) + '（' + serviceFlags.join(' · ') + '）',
    ]

    if (service.discoveryStatus === 'error') {
      lines.push('  Characteristics 发现失败：' + (service.error || '未知错误'))
      return lines
    }

    service.characteristics.forEach(characteristic => {
      const properties = characteristic.propertyNames.length
        ? characteristic.propertyNames.join(' / ')
        : '无可用属性'
      lines.push(
        '  Characteristic：' + compactGattUuid(characteristic.uuid) +
        ' · Properties：' + properties +
        (characteristic.duplicateUuid ? ' · UUID 重复' : ''),
      )
    })
    return lines
  })
}

export function formatGattInventoryDiagnostics(inventory: GattInventory): string[] {
  return inventory.diagnostics.map(item =>
    '[' + item.severity.toUpperCase() + '] ' + item.code + '：' + item.message,
  )
}

export function formatGattEndpointSummary(
  resolution?: DeviceGattEndpointResolution,
): string[] {
  if (!resolution) return []

  const roles: Array<{ key: 'write' | 'rx' | 'read'; label: string }> = [
    { key: 'write', label: ROLE_LABELS.write },
    { key: 'rx', label: ROLE_LABELS.rx },
    { key: 'read', label: ROLE_LABELS.read },
  ]

  return roles.flatMap(role => {
    const item = resolution[role.key]
    if (item.status === 'unconfigured') return [role.label + '：未配置（可选）']

    const lines = [
      role.label + '：' + RESOLUTION_LABELS[item.status],
      '  诊断：' + item.message,
    ]
    item.attempts.forEach(attempt => {
      lines.push(
        '  候选 ' + (attempt.candidateIndex + 1) + '：' +
        compactGattUuid(attempt.serviceUuid) + ' / ' +
        compactGattUuid(attempt.characteristicUuid),
      )
      lines.push(
        '    结果：' + ATTEMPT_LABELS[attempt.status] +
        '；期望：' + (attempt.expectedProperties.join(' / ') || '未指定') +
        '；实际：' + (attempt.actualProperties.join(' / ') || '无') +
        '；' + attempt.message,
      )
    })
    return lines
  })
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values))
}

/**
 * Prioritize the first actionable reason over the generic "endpoints unresolved".
 * A missing Service is distinguished from a missing Characteristic or a
 * Properties mismatch. No endpoint requirements are relaxed here.
 */
export function buildGattDiagnosisSummary(
  inventory: GattInventory,
  resolution?: DeviceGattEndpointResolution,
): string {
  if (!resolution) return 'GATT 端点尚未完成解析。'

  const requiredRoles = (['write', 'rx', 'read'] as const)
    .map(key => ({ key, item: resolution[key] }))
    .filter(entry => entry.item.status !== 'unconfigured')

  const failedRoles = requiredRoles.filter(entry => entry.item.status !== 'selected')
  if (failedRoles.length === 0) return '所有已配置的 GATT 通信端点均已匹配。'

  const missingServices = unique(failedRoles.flatMap(entry => {
    const attempts = entry.item.attempts
    if (attempts.length === 0 || !attempts.every(attempt => attempt.status === 'service-not-found')) {
      return []
    }
    return attempts.map(attempt => compactGattUuid(attempt.serviceUuid))
  })).filter(uuid => {
    const target = uuid.toUpperCase()
    return !inventory.services.some(service => compactGattUuid(service.uuid) === target)
  })

  if (missingServices.length > 0) {
    const actualServices = inventory.services.map(service => compactGattUuid(service.uuid))
    return '未发现配置要求的 Service：' + missingServices.join('、') +
      '。设备实际提供：' + (actualServices.join('、') || '无') +
      '。当前设备与导入配置不匹配，请重新选择目标设备。'
  }

  const firstFailure = failedRoles[0]
  const attempt = firstFailure.item.attempts.find(item => item.status !== 'selected')
  if (!attempt) return firstFailure.item.message

  const role = ROLE_LABELS[firstFailure.key]
  const service = compactGattUuid(attempt.serviceUuid)
  const characteristic = compactGattUuid(attempt.characteristicUuid)

  if (attempt.status === 'characteristic-not-found') {
    return '已发现 Service ' + service + '，但未发现所需 Characteristic ' +
      characteristic + '（' + role + '）。'
  }
  if (attempt.status === 'property-mismatch') {
    return '已发现 ' + service + ' / ' + characteristic +
      '，但 Properties 不符合要求：需要 ' +
      attempt.expectedProperties.join(' / ') + '，设备实际支持 ' +
      (attempt.actualProperties.join(' / ') || '无') + '。'
  }
  if (attempt.status === 'service-discovery-failed') {
    return 'Service ' + service + ' 已发现，但无法读取其 Characteristics：' + attempt.message
  }
  if (attempt.status === 'duplicate-service' || attempt.status === 'duplicate-characteristic') {
    return '发现重复的 GATT UUID（' + service + ' / ' + characteristic +
      '），无法安全确定唯一通信端点。'
  }

  return role + ' 端点未能确定：' + attempt.message
}
