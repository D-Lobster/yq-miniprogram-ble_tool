import type { ToggleControl } from '../../framework/custom-card-types'
Component({
  options: { virtualHost: true },
  data: { actions: [{ label: '开启', value: 1 }, { label: '关闭', value: 0 }] },
  properties: {
    confirmed: { type: Boolean, value: false },
    iconName: { type: String, value: 'toggle' },
    control: { type: Object, value: {} as ToggleControl },
    value: { type: Boolean, value: false },
    disabled: { type: Boolean, value: false },
    accentColor: { type: String, value: '#0EA5A0' },
    operationState: { type: String, value: '' },
    operationText: { type: String, value: '' },
  },
  methods: {
    onSelect(e: WechatMiniprogram.CustomEvent<{ value: number }>) {
      if (this.data.disabled || ['sending', 'waiting'].includes(this.data.operationState)) return
      this.triggerEvent('change', { id: this.data.control.id, value: e.detail.value === 0 })
    },
    onChange(event: WechatMiniprogram.CustomEvent<{ value: boolean }>) {
      if (this.data.disabled || this.data.operationState === 'sending' || this.data.operationState === 'waiting') return
      this.triggerEvent('change', { id: this.data.control.id, value: event.detail.value })
    },
  },
})
