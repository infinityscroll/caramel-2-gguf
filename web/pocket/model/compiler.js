/* A shared acoustic model with speaker-conditioned normalization.
   Load data from a trusted package. No JavaScript is read from a voice. */
var VoiceTransfer = (function () {
    "use strict";
    var size = /*SIZE*/, base = 745776;
    var layers = /*LAYERS*/;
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
        var mu=/*MEAN*/, sigma=/*STD*/;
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
/*QUANT*/
    return {compile:compile,size:size,encode:encode,decode:decode,version:1};
}());
