import type { ChoiceControl } from '../../framework/custom-card-types'
Component({
  options: { virtualHost: true },
  properties: {
    iconName: { type: String, value: 'choice' },
    control: { type: Object, value: {} as ChoiceControl },
    choiceIndex: { type: Number, value: 0 },
    disabled: { type: Boolean, value: false },
    operationState: { type: String, value: '' },
    operationText: { type: String, value: '' },
  },
  methods: {
    onChange(event: WechatMiniprogram.CustomEvent<{ value: string }>) {
      if (this.data.disabled || this.data.operationState === 'sending' || this.data.operationState === 'waiting') return
      this.triggerEvent('change', { id: this.data.control.id, value: event.detail.value })
    },
  },
})
