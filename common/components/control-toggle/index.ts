import type { ToggleControl } from '../../framework/custom-card-types'
Component({
  options: { virtualHost: true },
  properties: {
    iconName: { type: String, value: 'toggle' },
    control: { type: Object, value: {} as ToggleControl },
    value: { type: Boolean, value: false },
    disabled: { type: Boolean, value: false },
    accentColor: { type: String, value: '#0EA5A0' },
    operationState: { type: String, value: '' },
    operationText: { type: String, value: '' },
  },
  methods: {
    onChange(event: WechatMiniprogram.CustomEvent<{ value: boolean }>) {
      if (this.data.disabled || this.data.operationState === 'sending' || this.data.operationState === 'waiting') return
      this.triggerEvent('change', { id: this.data.control.id, value: event.detail.value })
    },
  },
})
