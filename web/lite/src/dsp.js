/* Captain's source-filter synthesizer. Predicted cepstra define minimum-phase
   filters. Each pulse carries a short block of breath or frication noise.
   Both the source and filter use the same complex FFT. */
function renderWave(features,frames,pitch) {
    var n=512, mid=n/2, hop=300, stride=101, rate=24000;
    var length=frames*hop, audio=new Float32Array(length), seed=9741;
    var tau=2*Math.PI, hz=120*Math.pow(2,pitch/12);
    var re=new Float64Array(n), im=new Float64Array(n);
    var cos=new Float64Array(mid), sin=new Float64Array(mid), bitrev=new Int32Array(n);
    var q=new Float64Array(stride), noise=new Float64Array(5), i,k,z,t;

    for (i=0;i<n;i++) {
        z=0; k=i;
        for(t=1;t<n;t*=2){z=2*z+(k&1);k>>=1;}
        bitrev[i]=z;
        if(i<mid){cos[i]=Math.cos(i*tau/n);sin[i]=Math.sin(i*tau/n);}
    }
    function fft(sign) {
        var step,half,base,p,u,j,c,s,x,y,w;
        for(half=1;half<n;half*=2) {
            step=2*half;
            w=n/step;
            for(base=0;base<n;base+=step) {
                for(p=base,u=0;p<base+half;p++,u+=w){
                    j=p+half; c=cos[u]; s=sign*sin[u];
                    x=c*re[j]-s*im[j]; y=s*re[j]+c*im[j];
                    re[j]=re[p]-x; im[j]=im[p]-y;
                    re[p]+=x; im[p]+=y;
                }
            }
        }
    }
    var start=0, end, point=0, row, next, mu, pulse, period, hzNow, gain, shift;
    var j,a,b,c,d,xr,xi,cr,ci,s,h,amp,band,r,v;
    while(start<length) {
        row=Math.min(frames-1,Math.floor(point/hop)); mu=point/hop-row;
        next=Math.min(row+1,frames-1)*stride;
        row*=stride;
        for(i=0;i<stride;i++) q[i]=features[row+i]*(1-mu)+features[next+i]*mu;
        // Sharpen speech formants blurred by regression while controlling gain.
        var tonal=q[1]>.5?1:.75, scale, delta=0;
        for(k=2;k<96;k++){
            scale=.42*Math.min(1,(k-1)/9)*tonal;
            delta+=q[k+5]*q[k+5]*scale;
            q[5+k]*=1+scale;
        }
        q[5]-=Math.min(.95,delta*.7);
        q[6]-=.26; q[7]-=.125; q[8]-=.096;
        q[0]=q[0]*1.075+.018;
        hzNow=Math.min(390,Math.max(60,hz*Math.exp(q[0])));
        period=rate/hzNow;
        end=Math.floor(point+period);
        pulse=Math.sqrt(period);
        shift=(point-start)*tau/n;
        noise[0]=-6.907755; noise[4]=0;
        noise[1]=q[2]; noise[2]=q[3]; noise[3]=q[4];
        re.fill(0); im.fill(0);
        for(i=0;i<96;i++) im[bitrev[i]]=q[i+5];
        for(i=0;i<end-start;i++){
            seed=(1664525*seed+1013904223)>>>0;
            re[bitrev[i]]=(seed/4294967296-.5)*3.464101615;
        }
        fft(-1);
        for(k=0;k<=mid;k++){
            t=(-k)&(n-1);
            xr=.5*(re[k]+re[t]); xi=.5*(im[k]-im[t]);
            cr=.5*(im[k]+im[t]); ci=.5*(re[t]-re[k]);
            band=Math.min(3,k>>6); r=k/64-band;
            v=q[1]>.74?Math.min(1,Math.exp(noise[band]*(1-r)+noise[band+1]*r)):1;
            amp=pulse*Math.sqrt(1-v*v);
            xr=xr*v+amp*Math.cos(k*shift);
            xi=xi*v-amp*Math.sin(k*shift);
            gain=Math.exp(Math.max(-14,Math.min(4,cr)));
            s=gain*Math.sin(ci); h=gain*Math.cos(ci);
            a=xr*h-xi*s; b=xr*s+xi*h;
            re[k]=a; re[t]=a; im[k]=b; im[t]=-b;
        }
        re[0]=im[0]=im[mid]=0;
        for(k=1;k<n;k++) {
            t=bitrev[k];
            if(t>k){z=re[k];re[k]=re[t];re[t]=z;z=im[k];im[k]=im[t];im[t]=z;}
        }
        fft(1);
        for(k=Math.max(-36,-start);k<n-36&&start+k<length;k++) audio[start+k]+=re[k&(n-1)]/n;
        point+=period; start=end;
    }
    return audio;
}

function master(pcm) {
    var i, peak = 0, energy = 0, previous = 0, filtered = 0, x;
    for (i = 0; i < pcm.length; i++) {
        x = pcm[i];
        filtered = x - previous + 0.985 * filtered;
        previous = x;
        pcm[i] = filtered;
        peak = Math.max(peak, Math.abs(filtered));
        energy += filtered * filtered;
    }
    if (!(peak > 0.00001) || !(peak < 1000)) throw new Error("Unstable speech signal.");
    var gain = Math.min(1.35 / peak, 0.14 * Math.sqrt(pcm.length / energy));
    var out = new Int16Array(pcm.length), edge;
    for (i = 0; i < pcm.length; i++) {
        edge = Math.min(1, i / 120, (pcm.length - i - 1) / 240);
        x = pcm[i] * gain;
        out[i] = Math.round(edge * 32000 * x / Math.sqrt(1 + x * x));
    }
    return out;
}
