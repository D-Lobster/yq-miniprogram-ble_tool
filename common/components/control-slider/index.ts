import type { SliderControl } from '../../framework/custom-card-types'
Component({
  options: { virtualHost: true },
  properties: {
    iconName: { type: String, value: 'slider' },
    control: { type: Object, value: {} as SliderControl },
    value: { type: Number, value: 0 },
    disabled: { type: Boolean, value: false },
    accentColor: { type: String, value: '#0EA5A0' },
    operationState: { type: String, value: '' },
    operationText: { type: String, value: '' },
  },
  methods: {
    onChanging(event: WechatMiniprogram.CustomEvent<{ value: number }>) {
      if (this.data.disabled) return
      this.triggerEvent('changing', { id: this.data.control.id, value: event.detail.value })
    },
    onChange(event: WechatMiniprogram.CustomEvent<{ value: number }>) {
      if (this.data.disabled) return
      this.triggerEvent('change', { id: this.data.control.id, value: event.detail.value })
    },
  },
})
