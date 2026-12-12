Component({
  options: { virtualHost: true },
  properties: {
    options: { type: Array, value: [] as { label: string }[] },
    selected: { type: Number, value: -1 },
    disabled: { type: Boolean, value: false },
  },
  methods: {
    onSelect(e: WechatMiniprogram.BaseEvent) {
      const index = Number(e.currentTarget.dataset.index)
      if (this.data.disabled || !this.data.options[index]) return
      this.triggerEvent('select', { value: index })
    },
  },
})
