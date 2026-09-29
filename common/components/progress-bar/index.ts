Component({
  options: { virtualHost: true },
  properties: {
    percent: { type: Number, value: 0 },
    statusText: { type: String, value: '' },
    color: { type: String, value: 'var(--color-primary)' },
  },
})
