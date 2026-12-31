# The moths' squeaks, made here from nothing (numpy, then ffmpeg): python3 tools/moth-sound.py writes audio/squeak1.mp3, squeak2.mp3 and squeakfar.mp3.
# A real one (the death's-head hawkmoth; Brehm and others, 2015) takes about 0.2 s: air drawn in, some 50 pulses that slow down; a short pause; air let out, a cleaner tone.
import numpy as np, subprocess, os
R = 44100; TAU = 2 * np.pi; rng = np.random.default_rng(3); out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'audio')
def room(x,wet=0.45,T=2.6):   # a soft hall: a few hundred echoes that die away
    n=int(T*R); h=np.zeros(n); t=np.arange(n)/R
    k=rng.integers(int(0.02*R),n,1400); h[k]+=rng.choice([-1,1],1400)*np.exp(-3.2*k/R/T*1.6)
    f=np.fft.rfftfreq(len(x)+n,1/R); lp=1/(1+(f/2600)**2)
    y=np.fft.irfft(np.fft.rfft(x,len(x)+n)*np.fft.rfft(h,len(x)+n)*lp,len(x)+n)[:len(x)]
    return x+wet*y/np.abs(y).max()*np.abs(x).max()
def squeak(p=1,a=1,real=1.0,T1=0.095,T2=0.10,gap=0.018):
    def part(f0,f1,T,form,bow,n=14):
        t=np.arange(int(T*R))/R; u=t/T; g=(f0+(f1-f0)*u)*(1+bow*np.sin(np.pi*u)); ph=np.cumsum(g)/R*TAU; y=np.zeros(len(t)); gm=g.mean()
        for h in range(1,n+1):
            if h*gm*p<15000: y+=sum(b*np.exp(-0.5*((h*gm-c)/(c*0.3))**2) for c,b in form)*np.sin(h*ph+h*h*0.4)
        return y*np.clip(u/0.12,0,1)*np.clip((1-u)/0.25,0,1)**0.8
    p0=p; lo=part(700*p,430*p,T1,[(1500*p,0.5+0.2*real),(3600*p,0.9*real)],0.0); hi=part(1250*p,1500*p,T2,[(1400*p,1.0),(2900*p,0.45+0.3*real),(5400*p,0.35*real)],0.22,6)
    lo/=np.abs(lo).max(); hi/=np.abs(hi).max(); return a*np.concatenate([0.7*lo,np.zeros(int(gap*R)),hi])
def save(x, name, peak=0.7):
    n = len(x); t = np.arange(n) / R; x = x - x.mean(); x = x / np.abs(x).max() * peak * np.clip((n / R - t) / 0.3, 0, 1)
    p = subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'f32le', '-ar', str(R), '-ac', '1', '-i', '-', '-b:a', '80k', os.path.join(out, name)], stdin=subprocess.PIPE); p.communicate(x.astype('<f4').tobytes()); assert p.returncode == 0
def one(T, *a): x = np.zeros(int(T * R)); y = squeak(*a); x[:len(y)] = y; return x
# The owner, of seven samples: "I like your F and maybe a touch slower". F was the low, round, soft one (pitch 0.58 to 0.7, real 0.25, 0.095 + 0.1 s): this is it, a quarter slower.
save(room(one(1.3, 0.62, 1, 0.25, 0.12, 0.13, 0.024), 0.22, 1.1), 'squeak1.mp3')
save(room(one(1.3, 0.66, 1, 0.22, 0.10, 0.165, 0.024), 0.22, 1.1), 'squeak2.mp3')
f = room(one(1.9, 0.72, 1, 0.15, 0.12, 0.14, 0.024), 1.1, 1.8); save(f, 'squeakfar.mp3')   # one of those far below, mostly echo
