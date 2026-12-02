const assert = require('assert')
const { parseTpmsAdvertisement: parse } = require('../tmp/tpms-broadcast-test/tpms-adv-parser.js')
const mac = [0xc1,0x42,0x3e,0x81,0xc5,0x01]
function packet(length, p, t, battery=98, tail=0) {
  const b = Buffer.alloc(length)
  b.writeUInt16LE(0x100)
  const off = length === 18 ? 8 : 2
  if (length === 18) Buffer.from(mac).copy(b,2)
  b.writeUInt32LE(p >>> 0,off)
  b.writeUInt32LE(t >>> 0,off+4)
  b[off+8]=battery; b[off+9]=tail
  return b
}
function input(b,name='',uuid=[],id='C1:42:3E:81:C5:01') {
  return {deviceId:id,localName:name,RSSI:-45,advertisData:Uint8Array.from(b).buffer,advertisServiceUUIDs:uuid}
}
const a=packet(18,240500,-1250,98,1)
const x=packet(12,341825,2532)
let d=parse(input(a,'',['0000FBB0-0000-1000-8000-00805F9B34FB']))
assert.strictEqual(d.pressureKpa,240.5)
assert.strictEqual(d.temperatureC,-12.5)
assert.strictEqual(d.leak,true)
assert.strictEqual(d.mac,'C1:42:3E:81:C5:01')
d=parse(input(x,'TP-XDYEB16',[],'uuid-one'))
assert.strictEqual(d.pressureKpa,341.825)
assert.strictEqual(d.mac,'')
assert.strictEqual(d.leak,null)
assert.notStrictEqual(d.key,parse(input(x,'TP-XDYEB16',[],'uuid-two')).key)
assert.strictEqual(parse(input(packet(12,100508,2432),'TP-XDYEB16')).pressureKpa,100.508)
assert.strictEqual(parse(input(packet(12,0,2432),'TP-XDYEB16')).pressureKpa,0)
assert.strictEqual(parse(input(packet(18,0,2500),'TPMS1_81C501')).pressureKpa,0)
d=parse(input(packet(18,0xffffffff,0xffffffff,255),'TPMS1_81C501'))
assert.strictEqual(d.pressureKpa,null)
assert.strictEqual(d.temperatureC,null)
assert.strictEqual(d.battery,null)
assert.strictEqual(parse(input(a,'unrelated')),null)
assert.strictEqual(parse(input(x,'unrelated')),null)
assert.strictEqual(parse(input(packet(12,100000,2500,98,1),'TP-XDYEB16')),null)
const adv=Buffer.concat([Buffer.from([2,1,6,3,3,0xb0,0xfb,19,255]),a])
assert.strictEqual(parse(input(adv)).pressureKpa,240.5)
const name=Buffer.from('TP-XDYEB16')
const xadv=Buffer.concat([Buffer.from([2,1,6,name.length+1,9]),name,Buffer.from([13,255]),x])
assert.strictEqual(parse(input(xadv)).pressureKpa,341.825)
assert.strictEqual(parse(input(xadv.subarray(0,xadv.length-1))),null)
assert.strictEqual(parse(input(Buffer.alloc(0))),null)
console.log('TPMS broadcast parser tests PASS')
