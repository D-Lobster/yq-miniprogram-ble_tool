import type { ButtonControl } from '../../framework/custom-card-types'
Component({
  options: { virtualHost: true },
  properties: {
    control: { type: Object, value: {} as ButtonControl },
    iconName: { type: String, value: 'command' },
    disabled: { type: Boolean, value: false },
    operationState: { type: String, value: '' },
    operationText: { type: String, value: '' },
  },
  methods: {
    onAction() {
      if (this.data.disabled || this.data.operationState === 'sending' || this.data.operationState === 'waiting') return
      this.triggerEvent('action', { id: this.data.control.id })
    },
  },
})
