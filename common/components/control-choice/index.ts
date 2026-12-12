import type { ChoiceControl } from '../../framework/custom-card-types'
import { shortChoices } from '../../framework/panel-presentation'

Component({
  options: { virtualHost: true },
  properties: {
    iconName: { type: String, value: 'choice' },
    control: { type: Object, value: {} as ChoiceControl },
    choiceIndex: { type: Number, value: -1 },
    disabled: { type: Boolean, value: false },
    operationState: { type: String, value: '' },
    operationText: { type: String, value: '' },
  },
  data: { segmented: false },
  observers: {
    'control.options'(options: { label: string }[]) {
      this.setData({ segmented: shortChoices(options || []) })
    },
  },
  methods: {
    onChange(event: WechatMiniprogram.CustomEvent<{ value: string | number }>) {
      if (this.data.disabled || this.data.operationState === 'sending' || this.data.operationState === 'waiting') return
      this.triggerEvent('change', { id: this.data.control.id, value: event.detail.value })
    },
  },
})
