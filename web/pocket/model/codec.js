    // Pocket v1. Pitch is uniform on the log-frequency axis. The remaining
    // channels use fixed training statistics with a companded residual.
    // Version belongs to the surrounding URL or container.
    var codec = /*CODEC*/;
    var span = Math.asinh(12);
    function encode(profile) {
        if (!profile || profile.length !== 88) throw Error("Expected an 88-value voice profile.");
        var bytes = new Uint8Array(88);
        for (var i=0;i<88;i++) {
            if (!Number.isFinite(profile[i])) throw Error("Invalid acoustic feature.");
            var z=(profile[i]-codec[i][0])/codec[i][1];
            var q=i===0?z:127.5*(1+Math.asinh(z)/span);
            bytes[i]=clamp(Math.round(q),0,255);
        }
        return bytes;
    }
    function decode(bytes) {
        if (!bytes || bytes.length!==88 || bytes.BYTES_PER_ELEMENT!==1)
            throw Error("Expected 88 voice bytes.");
        var profile=new Float32Array(88);
        for (var i=0;i<88;i++) {
            var code=bytes[i]&255;
            var z=i===0?code:Math.sinh((code/127.5-1)*span);
            profile[i]=codec[i][0]+codec[i][1]*z;
        }
        return profile;
    }
