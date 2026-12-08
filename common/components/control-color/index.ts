import type { ColorControl } from '../../framework/custom-card-types'
Component({
  options: { virtualHost: true },
  properties: {
    iconName: { type: String, value: 'color' },
    control: { type: Object, value: {} as ColorControl },
    colorValue: { type: String, value: '#FFFFFF' },
    colorHue: { type: Number, value: 0 },
    disabled: { type: Boolean, value: false },
    operationState: { type: String, value: '' },
    operationText: { type: String, value: '' },
  },
  methods: {
    onHueChange(event: WechatMiniprogram.CustomEvent<{ value: number }>) {
      if (this.data.disabled) return
      this.triggerEvent('huechange', { id: this.data.control.id, value: event.detail.value })
    },
    onPreset(event: WechatMiniprogram.BaseEvent) {
      // Keep local color selection available while disconnected; only BLE sending is gated.
      this.triggerEvent('preset', {
        id: this.data.control.id,
        color: event.currentTarget.dataset.color as string,
      })
    },
    onSend() {
      if (this.data.disabled || this.data.operationState === 'sending' || this.data.operationState === 'waiting') return
      this.triggerEvent('send', { id: this.data.control.id })
    },
  },
})
