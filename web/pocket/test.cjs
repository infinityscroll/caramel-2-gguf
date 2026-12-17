/* Run on Node 24 from any directory. No network, GPU or dependencies. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const fixtures = require('./model/fixtures.json')
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8')
const { Captain, VoiceTransfer } = vm.runInThisContext(
    read('../lite/decoder.js') + '\n' + read('transfer.js') + '\n({ Captain, VoiceTransfer });'
)
const model = fs.readFileSync(process.argv[2] ?? path.join(__dirname, '../../docs/transfer.bin'))
const backup = Buffer.from(model)
assert.equal(VoiceTransfer.version, 1)
assert.equal(VoiceTransfer.size, 1509748)
assert.equal(model.byteLength, VoiceTransfer.size)
assert.throws(() => VoiceTransfer.compile(model, []))
assert.throws(() => VoiceTransfer.compile(model, Array(88).fill(NaN)))
assert.throws(() => VoiceTransfer.compile(new Uint8Array(model.length), Array(88).fill(0)))
assert.throws(() => VoiceTransfer.encode(new Float32Array(87)))
assert.throws(() => VoiceTransfer.decode(new Uint16Array(88)))
assert.throws(() => VoiceTransfer.decode(new Uint8Array(89)))

for (let code = 0; code < 256; code++) {
    const packet = new Uint8Array(88).fill(code)
    const decoded = VoiceTransfer.decode(packet)
    assert.ok(decoded.every(Number.isFinite))
    assert.deepEqual(VoiceTransfer.encode(decoded), packet)
}

const clips = []
for (const [name, fixture] of Object.entries(fixtures)) {
    const packet = Uint8Array.from(Buffer.from(fixture, 'base64'))
    const profile = VoiceTransfer.decode(packet)
    const bytes = VoiceTransfer.compile(model, profile)
    assert.equal(bytes.length, 745776)
    assert.deepEqual(model, backup)
    assert.deepEqual(VoiceTransfer.encode(profile), packet)
    assert.deepEqual(VoiceTransfer.compile(model, profile), bytes)
    Captain.load(bytes)
    const clip = Captain.speak('A picture can read a line it has never heard before.')
    assert.equal(clip.sampleRate, 24000)
    assert.ok(clip.pcm.length >= clip.sampleRate)
    assert.ok(clip.pcm.some(n => Math.abs(n) > 2000))
    clips.push(clip.pcm)
    console.log(name, Math.round(1000 * clip.pcm.length / clip.sampleRate), 'ms')
}
assert.notDeepEqual(clips[0], clips[1])
console.log('Pocket profiles, compiler and decoder passed.')
