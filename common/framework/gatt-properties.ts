import type { EndpointCapability } from './custom-card-types'

export interface GattCharacteristicProperties {
  read: boolean
  write: boolean
  writeDefault: boolean
  writeNoResponse: boolean
  notify: boolean
  indicate: boolean
}

/** Match a configured property against the properties discovered from the device. */
export function supportsGattProperty(
  actual: GattCharacteristicProperties,
  capability: EndpointCapability,
): boolean {
  if (capability === 'write') return actual.write || actual.writeDefault
  return actual[capability]
}

/**
 * The configuration rule stores preferred properties in order. The first property supported
 * by the connected peripheral is selected; UI users never choose a write mode.
 */
export function resolveGattProperty(
  preferred: EndpointCapability[],
  actual: GattCharacteristicProperties,
): EndpointCapability | undefined {
  return preferred.find(capability => supportsGattProperty(actual, capability))
}

export function listActualGattProperties(actual: GattCharacteristicProperties): EndpointCapability[] {
  const result: EndpointCapability[] = []
  if (actual.write || actual.writeDefault) result.push('write')
  if (actual.writeNoResponse) result.push('writeNoResponse')
  if (actual.notify) result.push('notify')
  if (actual.indicate) result.push('indicate')
  if (actual.read) result.push('read')
  return result
}
