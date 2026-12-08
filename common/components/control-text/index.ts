import type { TextInputControl } from '../../framework/custom-card-types'
Component({
  options: { virtualHost: true },
  properties: {
    iconName: { type: String, value: 'text' },
    control: { type: Object, value: {} as TextInputControl },
    textValue: { type: String, value: '' },
    disabled: { type: Boolean, value: false },
    operationState: { type: String, value: '' },
    operationText: { type: String, value: '' },
  },
  methods: {
    onInput(event: WechatMiniprogram.CustomEvent<{ value: string }>) {
      this.triggerEvent('input', { id: this.data.control.id, value: event.detail.value })
    },
    onSend() {
      if (this.data.disabled || this.data.operationState === 'sending' || this.data.operationState === 'waiting') return
      this.triggerEvent('send', { id: this.data.control.id })
    },
  },
})
