Component({
  options: {
    virtualHost: true,
    multipleSlots: true,
  },
  properties: {
    block: { type: Boolean, value: false },
    rounded: { type: Boolean, value: false },
    primary: { type: Boolean, value: false },
    danger: { type: Boolean, value: false },
    disabled: { type: Boolean, value: false },
    loading: { type: Boolean, value: false },
    size: { type: String, value: 'default' },
  },
  methods: {
    onTap() {
      if (this.data.loading || this.data.disabled) return
      this.triggerEvent('action')
    },
  },
})
