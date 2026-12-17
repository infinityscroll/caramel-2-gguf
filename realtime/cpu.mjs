// Run the exact packaged site worker in a separate Node thread. All paths
// below are fixed application files. No client may supply a program or URL.
import { parentPort, workerData } from 'node:worker_threads';

globalThis.self = globalThis;
// file URLs report a literal "null" origin. Leave origin undefined so
// the bundled browser loader can resolve its own absolute file URLs.
globalThis.location = { href: new URL('../docs/' + workerData + '.js', import.meta.url).href };
globalThis.postMessage = (data, options) => parentPort.postMessage(data, options);
if (workerData === 'natural') await import('../docs/natural.js');
else if (workerData === 'instant') await import('../docs/instant.js');
else throw Error('Unknown CPU engine.');
parentPort.on('message', (data) => self.onmessage({ data }));
