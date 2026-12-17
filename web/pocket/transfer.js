/* A shared acoustic model with speaker-conditioned normalization.
   Load data from a trusted package. No JavaScript is read from a voice. */
var VoiceTransfer = (function () {
    "use strict";
    var size = 1509748, base = 745776;
    var layers = [[80512, 80384, 128], [97664, 97536, 128], [114816, 114688, 128], [165605, 165477, 128], [138592, 138496, 96], [152992, 152896, 96], [162784, 162688, 96], [165829, 165733, 96]];
    function clamp(x,a,b) { return Math.max(a,Math.min(b,x)); }
    function compile(bytes,profile) {
        if (!bytes || bytes.BYTES_PER_ELEMENT!==1 || bytes.length!==size ||
            bytes[0]!==86 || bytes[1]!==84 || bytes[2]!==80 || bytes[3]!==49)
            throw Error("Invalid voice transfer model.");
        if (!profile || profile.length!==88) throw Error("Expected an 88-value voice profile.");
        var output=new Uint8Array(bytes.subarray(4,4+base)), params=new Float32Array(output.buffer);
        var tail=new Uint8Array(bytes.subarray(4+base));
        var data=new Float32Array(tail.buffer), start=0;
        function read(n) { var a=data.subarray(start,start+n); start+=n; return a; }
        function dense(x,rows,activate) {
            var depth=x.length, matrix=read(depth*rows), bias=read(rows);
            var y=new Float32Array(rows);
            for(var i=0;i<rows;i++) {
                var a=bias[i], offset=i*depth;
                for (var j=0;j<depth;j++) a+=matrix[offset+j]*x[j];
                y[i]=activate?a/(1+Math.exp(-a)):.35*a;
            }
            return y;
        }
        var mean=read(88), scale=read(88), prior=read(96*88), i,j,s;
        var raw=new Float32Array(88), x=new Float32Array(88);
        for(i=0;i<88;i++){
            if(!Number.isFinite(profile[i]) || Math.abs(profile[i])>100)
                throw Error("Invalid acoustic feature.");
            raw[i]=profile[i]-mean[i];
            x[i]=clamp(raw[i]*scale[i],-3.5,3.5);
        }
        var v=dense(dense(x,96,true),1792,false);
        var offset=0;
        for(i=0;i<layers.length;i++){
            var layer=layers[i], n=layer[2];
            for(j=0;j<n;j++){
                s=1+v[offset+j];
                params[layer[0]+j]*=s;
                params[layer[1]+j]=params[layer[1]+j]*s+v[offset+n+j];
            }
            offset+=2*n;
        }
        var ratio=clamp(.3+.7*profile[1]/.175,.72,1.40);
        var mu=165376, sigma=174631;
        params[mu]=params[mu]*ratio+clamp(profile[0],-1,1.25);
        params[sigma]*=ratio;
        var spectral=new Float32Array(96);
        for(i=0;i<96;i++){
            s=0;
            for(j=0;j<88;j++)s+=prior[i*88+j]*raw[j];
            spectral[i]=clamp(s,-.95,.95);
        }
        for(i=0;i<96;i++){
            s=0;
            for(j=0;j<96;j++)s+=Math.cos(i*Math.PI*(j+.5)/96)*spectral[j];
            params[mu+5+i]+=s/(i?48:96);
        }
        return output;
    }
    // Pocket v1. Pitch is uniform on the log-frequency axis. The remaining
    // channels use fixed training statistics with a companded residual.
    // Version belongs to the surrounding URL or container.
    var codec = [[-0.6131045,0.0070265],[0.1726902,0.0485072],[0.7558573,0.0888493],[3.4113266,0.5394256],[-0.3553158,0.0392414],[-0.1421264,0.0156965],[1.0194463,0.0825233],[1.6010065,0.2311175],[1.9275888,0.2286523],[0.374453,0.1481358],[0.6786846,0.1513898],[0.7221168,0.173345],[0.2347571,0.1717407],[0.2653373,0.1289888],[0.1538942,0.0857485],[0.0305452,0.0630526],[0.1109196,0.0736967],[0.0692105,0.0790106],[0.1327161,0.0503227],[0.0002472,0.0583196],[0.0759589,0.0530335],[0.043285,0.0442111],[-0.0915836,0.0363667],[0.0167678,0.0310196],[0.0257095,0.0420098],[0.0237438,0.0264351],[-0.0531988,0.030661],[-0.0236441,0.0352532],[-0.0197428,0.024303],[-0.0185334,0.026853],[0.0505775,0.0221911],[-0.0300631,0.0202659],[-0.0496259,0.0201049],[0.0189283,0.017903],[0.0127936,0.0182245],[-0.0226582,0.0168835],[-0.0111521,0.0156242],[0.0253202,0.0186636],[-0.0074703,0.0131553],[-0.0298641,0.0138231],[0.0364932,0.0123997],[0.0061091,0.012429],[-0.0330179,0.0128836],[0.0130401,0.0114671],[0.0298083,0.0141405],[-0.0208665,0.0142628],[-0.0135115,0.0098776],[0.0175877,0.0140004],[0.6192604,0.133769],[0.3069555,0.0444464],[0.2488776,0.0372691],[0.2876098,0.0452934],[0.249511,0.0363609],[0.2342885,0.0336395],[0.2299637,0.0325588],[0.2107059,0.0327263],[0.1793027,0.0264868],[0.1679369,0.0217305],[0.1486785,0.017423],[0.1448896,0.0171803],[0.1612658,0.0207648],[0.1383959,0.0163587],[0.1197587,0.0112045],[0.1260198,0.013318],[0.5555837,0.3700716],[-0.0217219,0.1851115],[0.6097308,0.1369513],[0.4145891,0.1088801],[0.1159467,0.0850963],[0.2057822,0.0775065],[0.1386254,0.0748795],[-0.0109253,0.0552997],[0.0471162,0.0497282],[0.0727885,0.0497915],[0.0705823,0.0390266],[-0.0821098,0.0345598],[0.0539863,0.0383014],[-0.0240358,0.0300779],[-0.0978671,0.0308495],[-0.0105608,0.0250794],[0.0098334,0.0232182],[-0.0330633,0.0156727],[-0.0300312,0.0156742],[-0.0044378,0.0143468],[-0.0158932,0.0104409],[-0.0212931,0.0071971],[0.0096905,0.0058861],[-0.0064404,0.004723]];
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
    return {compile:compile,size:size,encode:encode,decode:decode,version:1};
}());
