Component({
  options: { virtualHost: true },
  properties: {
    value: { type: Boolean, value: false },
    label: { type: String, value: '' },
  },
  methods: {
    onTap() {
      this.triggerEvent('input', { value: !this.properties.value })
    },
  },
})
