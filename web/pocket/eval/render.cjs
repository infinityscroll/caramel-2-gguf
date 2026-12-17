// Load synthetic speaker profiles and write mono PCM for local analysis.
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const digest = require('node:crypto').createHash('sha256')
const { lines, packet } = require('./voices.json')
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8')
const { Captain, VoiceTransfer } = vm.runInThisContext(
    read('../../lite/decoder.js') + '\n' + read('../transfer.js') + '\n({ Captain, VoiceTransfer });'
)
const [folder, modelFile] = process.argv.slice(2)
const model = fs.readFileSync(modelFile || path.join(__dirname, '../../../docs/transfer.bin'))
const trials = []
fs.mkdirSync(folder, { recursive: true })
for (const [voice, b64] of Object.entries(packet)) {
    const profile = VoiceTransfer.decode(Buffer.from(b64, 'base64'))
    Captain.load(VoiceTransfer.compile(model, profile))
    for (const [i, text] of lines.entries()) {
        const start = performance.now()
        const { pcm, sampleRate } = Captain.speak(text)
        const elapsed = performance.now() - start
        const file = voice + '__' + i + '.wav'
        const b = Buffer.alloc(44 + pcm.byteLength)
        b.write('RIFF', 0)
        b.writeUInt32LE(b.length - 8, 4)
        b.write('WAVEfmt ', 8)
        b.writeUInt32LE(16, 16)
        b.writeUInt16LE(1, 20)
        b.writeUInt16LE(1, 22)
        b.writeUInt32LE(sampleRate, 24)
        b.writeUInt32LE(sampleRate * 2, 28)
        b.writeUInt16LE(2, 32)
        b.writeUInt16LE(16, 34)
        b.write('data', 36)
        b.writeUInt32LE(pcm.byteLength, 40)
        for (let j = 0; j < pcm.length; j++) b.writeInt16LE(pcm[j], 44 + j * 2)
        fs.writeFileSync(path.join(folder, file), b)
        trials.push({ voice, file, text, elapsed, seconds: pcm.length / sampleRate })
    }
}
const report = {
    model_sha256: digest.update(model).digest('hex'),
    elapsed_ms: trials.reduce((n, r) => n + r.elapsed, 0),
    generated_seconds: trials.reduce((n, r) => n + r.seconds, 0),
    trials,
}
fs.writeFileSync(path.join(folder, 'run.json'), JSON.stringify(report, null, 2) + '\n')
console.log(report.generated_seconds.toFixed(2), 'seconds in', report.elapsed_ms.toFixed(0), 'ms')
