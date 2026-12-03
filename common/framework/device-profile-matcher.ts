/**
 * @file device-profile-matcher.ts
 * @brief Pure V5 device identity, variant and GATT endpoint matching.
 *
 * This module makes decisions from explicit profile rules and observed evidence.
 * It performs no BLE I/O, firmware reads, writes, subscriptions or storage.
 */

import { normalizeUuid } from './custom-card-types'
import type { EndpointCapability, GattEndpoint, GattProfile } from './custom-card-types'
import { listActualGattProperties, supportsGattProperty } from './gatt-properties'
import type {
  DeviceProfileV5,
  DeviceProfileVariant,
  DeviceIdentityRules,
  FirmwareVersionReadRule,
  GattFingerprintRule,
  GattEndpointCandidate,
} from './device-profile-types'
import { validateDeviceProfile } from './device-profile-types'
import type {
  GattInventory,
  GattInventoryService,
  GattInventoryCharacteristic,
} from './gatt-inventory'

export interface AdvertisedDeviceEvidence {
  name?: string
  advertisedServiceUuids?: string[]
}

export interface FirmwareVersionEvidence {
  serviceUuid: string
  characteristicUuid: string
  encoding: 'hex' | 'ascii' | 'utf8'
  value: string
}

export type IdentityMatchStatus =
  | 'matched'
  | 'not-matched'
  | 'insufficient-evidence'
  | 'manual-selection-required'

export interface IdentityMatchResult {
  status: IdentityMatchStatus
  matchedRules: string[]
  failedRules: string[]
  missingEvidence: string[]
}

export type ConditionMatchStatus = 'matched' | 'not-matched' | 'indeterminate'

export interface VariantConditionResult {
  status: ConditionMatchStatus
  matchedConditions: string[]
  failedConditions: string[]
  indeterminateConditions: string[]
}

export interface VariantEvaluation {
  variantId: string
  priority: number
  fallback: boolean
  status: ConditionMatchStatus | 'fallback'
  conditions: VariantConditionResult
}

export type VariantSelectionStatus = 'selected' | 'indeterminate' | 'ambiguous' | 'invalid-profile'

export interface VariantSelectionResult {
  status: VariantSelectionStatus
  selectedVariant?: DeviceProfileVariant
  evaluations: VariantEvaluation[]
  reason: string
}

export type EndpointAttemptStatus =
  | 'selected'
  | 'service-not-found'
  | 'characteristic-not-found'
  | 'service-discovery-failed'
  | 'duplicate-service'
  | 'duplicate-characteristic'
  | 'property-mismatch'

export interface EndpointCandidateAttempt {
  candidateIndex: number
  serviceUuid: string
  characteristicUuid: string
  status: EndpointAttemptStatus
  expectedProperties: EndpointCapability[]
  actualProperties: EndpointCapability[]
  selectedProperty?: EndpointCapability
  message: string
}

export type EndpointResolutionStatus = 'selected' | 'unconfigured' | 'not-found' | 'indeterminate'

export interface ResolvedGattEndpoint {
  serviceUuid: string
  characteristicUuid: string
  selectedProperty: EndpointCapability
  expectedProperties: EndpointCapability[]
  actualProperties: EndpointCapability[]
  candidateIndex: number
}

export interface EndpointResolution {
  role: 'write' | 'rx' | 'read'
  status: EndpointResolutionStatus
  selected?: ResolvedGattEndpoint
  attempts: EndpointCandidateAttempt[]
  message: string
}

export interface DeviceGattEndpointResolution {
  status: 'resolved' | 'incomplete' | 'unresolved'
  write: EndpointResolution
  rx: EndpointResolution
  read: EndpointResolution
}

function safeNormalizeUuid(value: string): string | null {
  try { return normalizeUuid(value) }
  catch (_error) { return null }
}

function normalizeEvidenceUuids(values: string[] | undefined): Set<string> {
  const result = new Set<string>()
  for (const value of values || []) {
    const normalized = safeNormalizeUuid(value)
    if (normalized) result.add(normalized)
  }
  return result
}

function hasIdentityConditions(rules: DeviceIdentityRules): boolean {
  const name = rules.advertisedName
  return Boolean(
    (name && ((name.exact && name.exact.length) || (name.prefixes && name.prefixes.length))) ||
    (rules.advertisedServiceUuidsAnyOf && rules.advertisedServiceUuidsAnyOf.length),
  )
}

/**
 * Profile identity groups are ANDed; exact/prefix names and advertised UUIDs
 * within each group are ORed. Name comparisons are literal and case-sensitive.
 */
export function matchDeviceIdentity(
  rules: DeviceIdentityRules,
  evidence: AdvertisedDeviceEvidence,
): IdentityMatchResult {
  if (!hasIdentityConditions(rules)) {
    return {
      status: 'manual-selection-required',
      matchedRules: [],
      failedRules: [],
      missingEvidence: [],
    }
  }

  const matchedRules: string[] = []
  const failedRules: string[] = []
  const missingEvidence: string[] = []

  const nameRule = rules.advertisedName
  if (nameRule) {
    if (evidence.name === undefined) {
      missingEvidence.push('advertisedName')
    } else {
      const name = evidence.name
      const exactMatch = (nameRule.exact || []).includes(name)
      const prefixMatch = (nameRule.prefixes || []).some(prefix => name.startsWith(prefix))
      if (exactMatch || prefixMatch) matchedRules.push('advertisedName')
      else failedRules.push('advertisedName')
    }
  }

  if (rules.advertisedServiceUuidsAnyOf) {
    if (evidence.advertisedServiceUuids === undefined) {
      missingEvidence.push('advertisedServiceUuidsAnyOf')
    } else {
      const observed = normalizeEvidenceUuids(evidence.advertisedServiceUuids)
      const expected = rules.advertisedServiceUuidsAnyOf
        .map(safeNormalizeUuid)
        .filter((uuid): uuid is string => uuid !== null)
      if (expected.some(uuid => observed.has(uuid))) {
        matchedRules.push('advertisedServiceUuidsAnyOf')
      } else {
        failedRules.push('advertisedServiceUuidsAnyOf')
      }
    }
  }

  const status: IdentityMatchStatus = failedRules.length > 0
    ? 'not-matched'
    : missingEvidence.length > 0
      ? 'insufficient-evidence'
      : 'matched'
  return { status, matchedRules, failedRules, missingEvidence }
}

function findServices(inventory: GattInventory, uuid: string): GattInventoryService[] {
  const normalized = safeNormalizeUuid(uuid)
  if (!normalized) return []
  return inventory.services.filter(service => service.normalizedUuid === normalized)
}

function findCharacteristics(
  service: GattInventoryService,
  uuid: string,
): GattInventoryCharacteristic[] {
  const normalized = safeNormalizeUuid(uuid)
  if (!normalized) return []
  return service.characteristics.filter(characteristic => characteristic.normalizedUuid === normalized)
}

function matchFirmwareVersion(
  rule: FirmwareVersionReadRule,
  evidence: FirmwareVersionEvidence[],
  inventory: GattInventory,
): ConditionMatchStatus {
  const serviceUuid = safeNormalizeUuid(rule.serviceUuid)
  const characteristicUuid = safeNormalizeUuid(rule.characteristicUuid)
  if (!serviceUuid || !characteristicUuid) return 'indeterminate'

  const services = findServices(inventory, serviceUuid)
  if (services.length === 0) return 'not-matched'
  if (services.length > 1 || services.some(service => service.duplicateUuid)) return 'indeterminate'
  if (services[0].discoveryStatus === 'error') return 'indeterminate'

  const characteristics = findCharacteristics(services[0], characteristicUuid)
  if (characteristics.length === 0) return 'not-matched'
  if (characteristics.length > 1 || characteristics.some(item => item.duplicateUuid)) return 'indeterminate'
  if (!supportsGattProperty(characteristics[0].properties, 'read')) return 'not-matched'

  const reads = evidence.filter(item =>
    safeNormalizeUuid(item.serviceUuid) === serviceUuid &&
    safeNormalizeUuid(item.characteristicUuid) === characteristicUuid &&
    item.encoding === rule.encoding,
  )
  if (reads.length === 0) return 'indeterminate'

  const values = new Set(reads.map(item => item.value))
  if (values.size !== 1) return 'indeterminate'
  const read = reads[0]

  const exactMatch = (rule.exact || []).includes(read.value)
  const prefixMatch = (rule.prefixes || []).some(prefix => read.value.startsWith(prefix))
  return exactMatch || prefixMatch ? 'matched' : 'not-matched'
}

function matchGattFingerprint(
  rule: GattFingerprintRule,
  inventory: GattInventory,
): ConditionMatchStatus {
  let hasIndeterminate = false

  for (const serviceUuid of rule.requiredServiceUuids || []) {
    const matches = findServices(inventory, serviceUuid)
    if (matches.length === 0) return 'not-matched'
    if (matches.length > 1 || matches.some(service => service.duplicateUuid)) {
      hasIndeterminate = true
    }
  }

  for (const required of rule.requiredCharacteristics || []) {
    const services = findServices(inventory, required.serviceUuid)
    if (services.length === 0) return 'not-matched'
    if (services.length > 1 || services.some(service => service.duplicateUuid)) {
      hasIndeterminate = true
      continue
    }

    const service = services[0]
    if (service.discoveryStatus === 'error') {
      hasIndeterminate = true
      continue
    }

    const characteristics = findCharacteristics(service, required.characteristicUuid)
    if (characteristics.length === 0) return 'not-matched'
    if (characteristics.length > 1 || characteristics.some(characteristic => characteristic.duplicateUuid)) {
      hasIndeterminate = true
      continue
    }

    if (required.propertiesAnyOf && !required.propertiesAnyOf.some(property =>
      supportsGattProperty(characteristics[0].properties, property),
    )) {
      return 'not-matched'
    }
  }

  return hasIndeterminate ? 'indeterminate' : 'matched'
}

function evaluateVariant(
  variant: DeviceProfileVariant,
  inventory: GattInventory,
  firmwareEvidence: FirmwareVersionEvidence[],
): VariantEvaluation {
  if (variant.fallback) {
    return {
      variantId: variant.id,
      priority: variant.priority,
      fallback: true,
      status: 'fallback',
      conditions: { status: 'matched', matchedConditions: [], failedConditions: [], indeterminateConditions: [] },
    }
  }

  const matchedConditions: string[] = []
  const failedConditions: string[] = []
  const indeterminateConditions: string[] = []
  const match = variant.match

  if (match?.firmwareVersion) {
    const status = matchFirmwareVersion(match.firmwareVersion, firmwareEvidence, inventory)
    if (status === 'matched') matchedConditions.push('firmwareVersion')
    else if (status === 'not-matched') failedConditions.push('firmwareVersion')
    else indeterminateConditions.push('firmwareVersion')
  }

  if (match?.gattFingerprint) {
    const status = matchGattFingerprint(match.gattFingerprint, inventory)
    if (status === 'matched') matchedConditions.push('gattFingerprint')
    else if (status === 'not-matched') failedConditions.push('gattFingerprint')
    else indeterminateConditions.push('gattFingerprint')
  }

  const status: ConditionMatchStatus = failedConditions.length > 0
    ? 'not-matched'
    : indeterminateConditions.length > 0
      ? 'indeterminate'
      : 'matched'

  return {
    variantId: variant.id,
    priority: variant.priority,
    fallback: false,
    status,
    conditions: { status, matchedConditions, failedConditions, indeterminateConditions },
  }
}

/**
 * Select the highest-priority matching non-fallback variant.
 * An unresolved higher-priority variant blocks selection of a lower-priority
 * match; fallback is selected only when every non-fallback variant is known not
 * to match.
 */
export function selectDeviceProfileVariant(
  profile: DeviceProfileV5,
  inventory: GattInventory,
  firmwareEvidence: FirmwareVersionEvidence[] = [],
): VariantSelectionResult {
  const validation = validateDeviceProfile(profile)
  if (!validation.valid) {
    return {
      status: 'invalid-profile',
      evaluations: [],
      reason: 'Device Profile 无效：' + validation.errors.join('；'),
    }
  }

  const evaluations = profile.variants.map(variant =>
    evaluateVariant(variant, inventory, firmwareEvidence),
  )
  const matched = evaluations
    .filter(item => !item.fallback && item.status === 'matched')
    .sort((a, b) => b.priority - a.priority)
  const indeterminate = evaluations
    .filter(item => !item.fallback && item.status === 'indeterminate')
    .sort((a, b) => b.priority - a.priority)

  if (matched.length > 0) {
    const highest = matched[0]
    const samePriority = matched.filter(item => item.priority === highest.priority)
    if (samePriority.length > 1) {
      return {
        status: 'ambiguous',
        evaluations,
        reason: '多个非 fallback 分支以相同优先级命中：' + samePriority.map(item => item.variantId).join(', '),
      }
    }
    if (indeterminate.some(item => item.priority >= highest.priority)) {
      return {
        status: 'indeterminate',
        evaluations,
        reason: '存在优先级不低于当前命中分支、但证据不足的配置分支，暂不能安全选择',
      }
    }
    const selectedVariant = profile.variants.find(item => item.id === highest.variantId)
    return {
      status: 'selected',
      selectedVariant,
      evaluations,
      reason: '已选择最高优先级命中分支：' + highest.variantId,
    }
  }

  if (indeterminate.length > 0) {
    return {
      status: 'indeterminate',
      evaluations,
      reason: '非 fallback 分支存在未能判定的匹配条件，不安全地回退到默认分支',
    }
  }

  const fallback = profile.variants.find(item => item.fallback)
  return {
    status: 'selected',
    selectedVariant: fallback,
    evaluations,
    reason: '没有非 fallback 分支命中，选择 fallback：' + (fallback?.id || 'unknown'),
  }
}

function inspectCandidate(
  candidate: GattEndpointCandidate,
  candidateIndex: number,
  role: 'write' | 'rx' | 'read',
  inventory: GattInventory,
): EndpointCandidateAttempt {
  const expectedProperties = [...candidate.properties]
  const services = findServices(inventory, candidate.serviceUuid)
  if (services.length === 0) {
    return {
      candidateIndex,
      serviceUuid: candidate.serviceUuid,
      characteristicUuid: candidate.characteristicUuid,
      status: 'service-not-found',
      expectedProperties,
      actualProperties: [],
      message: '未发现候选 Service',
    }
  }
  if (services.length > 1 || services.some(service => service.duplicateUuid)) {
    return {
      candidateIndex,
      serviceUuid: candidate.serviceUuid,
      characteristicUuid: candidate.characteristicUuid,
      status: 'duplicate-service',
      expectedProperties,
      actualProperties: [],
      message: '候选 Service UUID 重复，无法确定唯一实例',
    }
  }

  const service = services[0]
  if (service.discoveryStatus === 'error') {
    return {
      candidateIndex,
      serviceUuid: candidate.serviceUuid,
      characteristicUuid: candidate.characteristicUuid,
      status: 'service-discovery-failed',
      expectedProperties,
      actualProperties: [],
      message: '候选 Service 的 Characteristics 发现失败：' + (service.error || '未知错误'),
    }
  }

  const characteristics = findCharacteristics(service, candidate.characteristicUuid)
  if (characteristics.length === 0) {
    return {
      candidateIndex,
      serviceUuid: candidate.serviceUuid,
      characteristicUuid: candidate.characteristicUuid,
      status: 'characteristic-not-found',
      expectedProperties,
      actualProperties: [],
      message: '候选 Characteristic 不存在',
    }
  }
  if (characteristics.length > 1 || characteristics.some(characteristic => characteristic.duplicateUuid)) {
    return {
      candidateIndex,
      serviceUuid: candidate.serviceUuid,
      characteristicUuid: candidate.characteristicUuid,
      status: 'duplicate-characteristic',
      expectedProperties,
      actualProperties: listActualGattProperties(characteristics[0].properties),
      message: '候选 Characteristic UUID 重复，无法确定唯一实例',
    }
  }

  const characteristic = characteristics[0]
  const selectedProperty = candidate.properties.find(property =>
    supportsGattProperty(characteristic.properties, property),
  )
  if (!selectedProperty) {
    return {
      candidateIndex,
      serviceUuid: candidate.serviceUuid,
      characteristicUuid: candidate.characteristicUuid,
      status: 'property-mismatch',
      expectedProperties,
      actualProperties: listActualGattProperties(characteristic.properties),
      message: role + ' 候选属性不匹配；规则要求：' + expectedProperties.join(' / ') +
        '；设备实际支持：' + (characteristic.propertyNames.join(' / ') || '无'),
    }
  }

  return {
    candidateIndex,
    serviceUuid: candidate.serviceUuid,
    characteristicUuid: candidate.characteristicUuid,
    status: 'selected',
    expectedProperties,
    actualProperties: listActualGattProperties(characteristic.properties),
    selectedProperty,
    message: '命中候选端点，选择属性：' + selectedProperty,
  }
}

function resolveCandidateList(
  candidates: GattEndpointCandidate[],
  role: 'write' | 'rx' | 'read',
  inventory: GattInventory,
): EndpointResolution {
  if (candidates.length === 0) {
    return { role, status: 'unconfigured', attempts: [], message: '未配置此角色的候选端点' }
  }

  const attempts: EndpointCandidateAttempt[] = []
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index]
    const attempt = inspectCandidate(candidate, index, role, inventory)
    attempts.push(attempt)

    if (attempt.status === 'selected') {
      return {
        role,
        status: 'selected',
        selected: {
          serviceUuid: normalizeUuid(candidate.serviceUuid),
          characteristicUuid: normalizeUuid(candidate.characteristicUuid),
          selectedProperty: attempt.selectedProperty as EndpointCapability,
          expectedProperties: [...candidate.properties],
          actualProperties: [...attempt.actualProperties],
          candidateIndex: index,
        },
        attempts,
        message: attempt.message,
      }
    }

    // A failed discovery or duplicate UUID means a preferred candidate may
    // still exist. Do not silently skip it and bind a lower-priority endpoint.
    if (attempt.status === 'service-discovery-failed' ||
      attempt.status === 'duplicate-service' ||
      attempt.status === 'duplicate-characteristic') {
      return {
        role,
        status: 'indeterminate',
        attempts,
        message: attempt.message + '；停止尝试后续低优先级候选',
      }
    }
  }

  return {
    role,
    status: 'not-found',
    attempts,
    message: '所有候选端点均不存在或不支持所配置的 Properties',
  }
}

/** Resolve ordered endpoint candidates without performing any GATT operation. */
export function resolveDeviceGattEndpoints(
  variant: DeviceProfileVariant,
  inventory: GattInventory,
): DeviceGattEndpointResolution {
  const write = resolveCandidateList(variant.gatt.write, 'write', inventory)
  const rx = resolveCandidateList(variant.gatt.rx, 'rx', inventory)
  const read = resolveCandidateList(variant.gatt.read, 'read', inventory)
  const resolutions = [write, rx, read]
  const hasIndeterminate = resolutions.some(item => item.status === 'indeterminate')
  const hasMissingConfigured = resolutions.some(item => item.status === 'not-found')
  const hasAnySelected = resolutions.some(item => item.status === 'selected')

  return {
    status: hasIndeterminate
      ? 'incomplete'
      : hasMissingConfigured
        ? 'unresolved'
        : hasAnySelected
          ? 'resolved'
          : 'unresolved',
    write,
    rx,
    read,
  }
}

/**
 * Adapt a successful P3 result to the existing CustomGattSession GattProfile.
 * Only the selected property is passed through, so the session revalidates the
 * exact mode against the live device before subscribing or writing.
 */
export function toGattProfile(
  variant: DeviceProfileVariant,
  resolution: DeviceGattEndpointResolution,
): GattProfile {
  if (resolution.status !== 'resolved') {
    throw new Error('GATT 候选端点尚未全部确定，不能生成会话配置')
  }
  if (resolution.write.status !== 'selected' || !resolution.write.selected) {
    throw new Error('缺少已确定的写入端点，无法启动 GATT Session')
  }
  if (variant.gatt.rx.length > 0 && (resolution.rx.status !== 'selected' || !resolution.rx.selected)) {
    throw new Error('已配置接收候选端点，但没有确定可用端点')
  }
  if (variant.gatt.read.length > 0 && (resolution.read.status !== 'selected' || !resolution.read.selected)) {
    throw new Error('已配置读取候选端点，但没有确定可用端点')
  }

  const toEndpoint = (endpoint: ResolvedGattEndpoint): GattEndpoint => ({
    serviceUuid: endpoint.serviceUuid,
    characteristicUuid: endpoint.characteristicUuid,
    properties: [endpoint.selectedProperty],
  })

  return {
    write: toEndpoint(resolution.write.selected),
    rx: resolution.rx.selected ? toEndpoint(resolution.rx.selected) : undefined,
    read: resolution.read.selected ? toEndpoint(resolution.read.selected) : undefined,
    mtu: variant.gatt.mtu,
  }
}

/** Validate a profile once at the orchestration boundary before any matching. */
export function assertValidDeviceProfile(profile: DeviceProfileV5): void {
  const result = validateDeviceProfile(profile)
  if (!result.valid) throw new Error('Device Profile 无效：' + result.errors.join('；'))
}
