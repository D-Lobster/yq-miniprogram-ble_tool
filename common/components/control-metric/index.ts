import type { DisplayControl } from '../../framework/custom-card-types'
Component({
  options: { virtualHost: true },
  properties: {
    iconName: { type: String, value: 'metric' },
    control: { type: Object, value: {} as DisplayControl },
    value: { type: null as any, value: '--' as string | number },
  },
})
