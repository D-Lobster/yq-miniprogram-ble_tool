/**
 * @file subpkg-tpms/pages/settings/index.ts
 * @brief TPMS 预警设置页
 * @date 2026-06-30
 */

import { getStorage, setStorage } from '../../../common/utils/storage'

interface Thresholds {
  pressure: {
    low: number
    high: number
    lowNormal: number
    highNormal: number
  }
  temperature: {
    low: number
    high: number
    warm: number
  }
}

const DEFAULTS: Thresholds = {
  pressure: { low: 1.6, high: 3.0, lowNormal: 1.8, highNormal: 2.5 },
  temperature: { low: -40, high: 85, warm: 70 },
}

Page({
  data: {
    pressureLow: 1.6,
    pressureHigh: 3.0,
    pressureLowNormal: 1.8,
    pressureHighNormal: 2.5,
    tempLow: -40,
    tempHigh: 85,
    tempWarm: 70,
    historyMaxCount: 20,
    historyCountOptions: [10, 20, 30, 50],
    alarmEnabled: true,
    // 传感器量程 Px：LWP5700M=700（默认）/ LWP51400M=1400
    pressurePx: 700,
    pressurePxOptions: [
      { value: 700, label: 'LWP5700M (700)' },
      { value: 1400, label: 'LWP51400M (1400)' },
    ],
  },

  onLoad() {
    this.loadSettings()
  },

  loadSettings() {
    const thresholds = getStorage<Thresholds>('tpms_thresholds', DEFAULTS)
    const historyMax = getStorage<number>('tpms_historyMax', 20)
    const alarmEnabled = getStorage<boolean>('tpms_alarmEnabled', true)
    const pressurePx = getStorage<number>('tpms_pressurePx', 700)

    this.setData({
      pressureLow: thresholds.pressure.low,
      pressureHigh: thresholds.pressure.high,
      pressureLowNormal: thresholds.pressure.lowNormal,
      pressureHighNormal: thresholds.pressure.highNormal,
      tempLow: thresholds.temperature.low,
      tempHigh: thresholds.temperature.high,
      tempWarm: thresholds.temperature.warm,
      historyMaxCount: historyMax,
      alarmEnabled,
      pressurePx,
    })
  },

  onPressureLowChange(e: any) { const v = e.detail.value; if (v === '') return; this.setData({ pressureLow: +v }) },
  onPressureHighChange(e: any) { const v = e.detail.value; if (v === '') return; this.setData({ pressureHigh: +v }) },
  onPressureLowNormalChange(e: any) { const v = e.detail.value; if (v === '') return; this.setData({ pressureLowNormal: +v }) },
  onPressureHighNormalChange(e: any) { const v = e.detail.value; if (v === '') return; this.setData({ pressureHighNormal: +v }) },
  onTempLowChange(e: any) { const v = e.detail.value; if (v === '') return; this.setData({ tempLow: +v }) },
  onTempHighChange(e: any) { const v = e.detail.value; if (v === '') return; this.setData({ tempHigh: +v }) },
  onTempWarmChange(e: any) { const v = e.detail.value; if (v === '') return; this.setData({ tempWarm: +v }) },

  onHistoryCountTap(e: any) {
    const value = +e.currentTarget.dataset.value
    this.setData({ historyMaxCount: value })
  },

  /** 传感器量程 Px 切换（LWP5700M=700 / LWP51400M=1400） */
  onPressurePxTap(e: any) {
    const value = +e.currentTarget.dataset.value
    this.setData({ pressurePx: value })
  },

  onAlarmToggle(e: any) {
    this.setData({ alarmEnabled: e.detail.value })
  },

  onSave() {
    const thresholds: Thresholds = {
      pressure: {
        low: this.data.pressureLow,
        high: this.data.pressureHigh,
        lowNormal: this.data.pressureLowNormal,
        highNormal: this.data.pressureHighNormal,
      },
      temperature: {
        low: this.data.tempLow,
        high: this.data.tempHigh,
        warm: this.data.tempWarm,
      },
    }

    setStorage('tpms_thresholds', thresholds)
    setStorage('tpms_historyMax', this.data.historyMaxCount)
    setStorage('tpms_alarmEnabled', this.data.alarmEnabled)
    setStorage('tpms_pressurePx', this.data.pressurePx)

    wx.showToast({ title: '设置已保存', icon: 'success' })
  },

  onReset() {
    wx.showModal({
      title: '确认恢复默认',
      content: '确定要恢复所有设置为默认值吗？',
      success: (res) => {
        if (res.confirm) {
          setStorage('tpms_thresholds', DEFAULTS)
          setStorage('tpms_historyMax', 20)
          setStorage('tpms_alarmEnabled', true)
          setStorage('tpms_pressurePx', 700)
          this.loadSettings()
          wx.showToast({ title: '已恢复默认', icon: 'success' })
        }
      }
    })
  },
})
