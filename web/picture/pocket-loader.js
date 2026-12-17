// Captain is the shared speech decoder. Only the numeric model is personalized.
const PocketVoice = (() => {
	let loaded = false;
	function speak(text, options) {
		if (!loaded) {
			const data = document.getElementById('pocket-model').textContent;
			if (data.length !== 4 * Math.ceil(Captain.size / 3) || /[^A-Za-z0-9+/]/.test(data))
				throw Error('This Pocket voice is missing or incomplete.');
			const raw = atob(data);
			const weights = new Uint8Array(raw.length);
			for (let i = 0; i < raw.length; i++) weights[i] = raw.charCodeAt(i);
			Captain.load(weights);
			loaded = true;
		}
		return Captain.speak(text, options);
	}
	return { speak };
})();
