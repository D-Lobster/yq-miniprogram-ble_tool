import { createDefaultControl, createEmptyCard } from '../common/framework/custom-card-types'
import type { ControlConfig, CustomBleCard } from '../common/framework/custom-card-types'

export const DEVICE_TEMPLATES = [
  { id: 'lighting', name: '灯光与调色' },
  { id: 'sensor', name: '温湿度监测' },
  { id: 'terminal', name: '串口文本收发' },
  { id: 'sport', name: '运动计数仪表盘' },
]

/** Each instantiation owns fresh controls. Never supply hardware UUIDs or a binding. */
export function createTemplateCard(id: string): CustomBleCard {
  const template = DEVICE_TEMPLATES.find(item => item.id === id)
  if (!template) throw new Error('设备模板不存在')
  const card = createEmptyCard()
  card.name = template.name
  card.description = '示例协议，请按设备资料修改后再使用'
  function add<T extends ControlConfig['type']>(type: T, label: string,
    props: Partial<Extract<ControlConfig, { type: T }>> = {}) {
    const control = createDefaultControl(type, card.controls.length)
    card.controls.push(Object.assign(control, { label }, props))
  }
  switch (id) {
    case 'lighting':
      add('group', '灯光控制')
      add('toggle', '电源')
      add('slider', '亮度')
      add('color', '灯光颜色', { initialValue: '#FFB86B' })
      add('choice', '灯效', { options: [{ label: '常亮', value: 0 }, { label: '呼吸', value: 1 }] })
      break
    case 'sensor':
      add('group', '环境数据')
      add('display', '温度', { byteOffset: 0, valueType: 'int16_le', scale: 0.1, unit: '℃' })
      add('display', '相对湿度', { byteOffset: 2, valueType: 'uint16_le', scale: 0.1, unit: '%' })
      add('group', '设备操作')
      add('button', '查询数据', { command: { encoding: 'hex', template: 'AA 10 55' } })
      break
    case 'terminal':
      card.protocol.receiveText = { encoding: 'utf8', delimiter: 'crlf', maxBufferLength: 1024 }
      add('display', '设备状态', { textBinding: { prefix: 'STATE=' } })
      add('button', '查询状态', { command: { encoding: 'ascii', template: 'AT+STATE?', lineEnding: 'crlf' } })
      add('text', '发送文本', { command: { encoding: 'utf8', template: '{value}', lineEnding: 'crlf' } })
      break
    case 'sport':
      card.ui = { template: 'sport-dashboard' }
      add('group', '本次运动')
      add('display', '次数', { ui: { role: 'hero-metric' }, unit: '次', valueType: 'uint16_le' })
      add('display', '时长', { ui: { role: 'duration-metric' }, byteOffset: 2, valueType: 'uint16_le', unit: '秒' })
      add('group', '训练模式')
      add('button', '自由训练', { ui: { role: 'mode' }, command: { encoding: 'hex', template: 'AA 20 01 55' } })
      add('button', '定时训练', { ui: { role: 'mode' }, command: { encoding: 'hex', template: 'AA 20 02 55' } })
      add('button', '停止', { ui: { role: 'primary-action' }, command: { encoding: 'hex', template: 'AA 20 00 55' } })
      break
  }
  return card
}
