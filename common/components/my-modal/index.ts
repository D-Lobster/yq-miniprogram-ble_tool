Component({
  options: {
    virtualHost: true,
    multipleSlots: true,
  },
  properties: {
    visible: { type: Boolean, value: false },
    title: { type: String, value: '' },
  },
  methods: {
    onClose() {
      this.triggerEvent('close')
    },
  },
})
