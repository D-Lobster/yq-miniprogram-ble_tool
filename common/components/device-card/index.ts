Component({
  options: { virtualHost: true, multipleSlots: true },
  properties: {
    name: { type: String, value: '' },
    deviceId: { type: String, value: '' },
    rssi: { type: Number, value: -100 },
    connected: { type: Boolean, value: false },
    extra: { type: String, value: '' },
  },
  methods: {
    onTap() { this.triggerEvent('action') },
  },
})
