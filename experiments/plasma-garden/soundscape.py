"""Synthesize a seamless 24 second stereo field. All sounds are original."""
import json
from pathlib import Path
import sys
import wave
import numpy as np

rate = 48000
length = 24
n = rate * length
rng = np.random.default_rng(157)
tau = 2 * np.pi
t = np.arange(n) / rate
w = t * tau / length
f = np.fft.rfftfreq(n, 1 / rate)
mix = np.zeros((2,n))


def band(lo, hi):
    taper = np.minimum(1, (f / lo) ** 2) * np.exp(-((f/hi)**2))
    x = np.fft.irfft(np.fft.rfft(rng.normal(size=n)) * taper)
    return x / np.std(x)


def place(x, start=0, pan=0):
    for i,side in enumerate((-1,1)):
        # Interaural time and level differences.
        k = (round(rate * (start - .00029*side*pan))) % n
        chunk = min(n-k,len(x))
        y = x * np.sqrt(.5 + side*pan*.46)
        mix[i,k:k+chunk] += y[:chunk]
        mix[i,:len(x)-chunk] += y[chunk:]


def grain(seconds):
    return np.arange(int(rate*seconds)) / rate


def soft(z):
    return np.exp(-z*z)


# Keep the original preview intact. Export the natural sources separately
# so Home can change the balance without synthesizing sound on the UI thread.
folder = Path(sys.argv[1]).parent
def layer(name, samples):
    signal = samples - samples.mean(axis=1, keepdims=True)
    # A short reflection wraps around the loop. Bound the sum even at full gain.
    signal += .16 * np.roll(signal[::-1], int(.093*rate), axis=1)
    signal *= min(.18/np.max(np.abs(signal)), .038/np.sqrt(np.mean(signal**2)))
    with wave.open(str(folder / (name + ".wav")), "wb") as output:
        output.setparams((2, 2, rate, n, "NONE", "PCM"))
        output.writeframes((32767*signal.T).astype("<i2").tobytes())


# Low air under the valley, passing winds in reeds and fine spray close by.
breath = soft((t-7.7)/1.55)+.78*soft((t-18.75)/1.7)
ripple = np.sin(4*w+.55*np.sin(3*w))
place(.017*band(44,132)*(.78+.13*np.cos(2*w)+.33*breath))
foliage = np.zeros_like(mix)
for side in (-1,1):
    wind = .5+.16*np.sin(3*w+side*1.2)+.14*np.cos(7*w+side)+.22*breath
    place(.015*band(100,440)*wind,pan=.89*side)
    place(.006*band(510,2450)*wind*(.91+.14*np.cos(24*w)),pan=.78*side)
    place(.0017*band(1860,8900)*(.92+.24*ripple+.19*np.cos(13*w+side)),pan=.97*side)
    before = mix.copy()
    # Waves of wind pass through either side of the canopy.
    for i in range(8):
        a = (3*i+rng.uniform(-.61,.61)+.52*side) % length
        level = soft((((t-a+12)%24)-12)/rng.uniform(.29,.67))
        place(.005*level*band(440,3450),pan=.69*side)

    foliage += mix - before
layer("leaves", foliage)
layer("air", mix - foliage)
before = mix.copy()

# Several sizes of small resonating air bubbles in the flowing water.
for i in range(185):
    start = rng.uniform(0,length)
    hz = np.exp(rng.uniform(np.log(280),np.log(3700)))
    size = rng.uniform(.004,.027)*(1100/hz)**.44
    x = grain(6*size)
    wavelet = np.sin(tau*hz*(x+.03*x*x/size))
    env = np.exp(-x/size)*(1-np.exp(-x*2100))
    level = rng.uniform(.0004,.003)*(1.25+.62*np.cos(4*tau*start/length))
    place(level*wavelet*env,start,rng.uniform(-.9,.75))

# An occasional close drop and its much smaller satellites.
for a,pitch,pan in [(1.64,440,-.36),(5.22,715,.6),(8.13,330,-.3),
                    (10.91,610,-.78),(15.7,470,.46),(19.23,380,.52),(22.6,540,-.62)]:
    for j in range(4):
        x = grain(.6)
        rise = pitch*(1+j*.41)
        z = np.sin(tau*rise*(x-.021*(1-np.exp(-x*29))))
        env = np.exp(-x*(21+j*12))*(1-np.exp(-x*650))
        place(.018*z*env/(1+j),a+j*.066,pan)

layer("water", mix - before)
before = mix.copy()

# Insect trills, two distant answering calls from different parts of the garden.
for a,pan in [(1.18,-.7),(4.41,.75),(11.9,-.44),(16.52,.69),(21.19,-.79)]:
    x = grain(1.42)
    trill = np.sin(tau*(3840*x+3*np.sin(15*x)))
    env = soft((x-.71)/.31)*(.5+.5*np.cos(118*x))**2
    place(.0028*trill*env, a,pan)
for a,pitch,pan in [(2.82,1420,-.71),(4.02,1060,.65),(12.35,1280,.71),(21.53,1130,-.47)]:
    for j in range(3):
        x = grain(.41)
        hz = pitch*(1-.13*j)*(1+.24*soft((x-.093)/.069)+.018*np.sin(56*x))
        phase = np.cumsum(hz)*tau/rate
        env = soft((x-.122)/.067)*np.sin(np.pi*x/.41)
        place(.0055*(1.-.22*j)*env*(np.sin(phase)+.11*np.sin(2*phase)),a+j*.196,pan)

layer("wildlife", mix - before)
# Unscheduled rain has no thunder or lightning. Use a separate generator
# to leave the storm and preview repeatable.
preview = mix.copy()
mix.fill(0)
rain_rng = np.random.default_rng(329)
for side in (-1, 1):
    shower = rain_rng.standard_normal(n)
    shower = np.fft.irfft(np.fft.rfft(shower) * np.minimum(1, f/500) * np.exp(-(f/5200)**2))
    place(.022*shower*(.9+.1*np.sin(w*3+side)), pan=.8*side)
for _ in range(740):
    x = grain(.08)
    pitch = rain_rng.uniform(680, 3820)
    drop = np.sin(tau*pitch*x*(1+2*x))*np.exp(-98*x)*(1-np.exp(-680*x))
    place(.024*drop, rain_rng.uniform(0,length), rain_rng.uniform(-1,1))
layer("rain", mix)
mix = preview

# Flowering resonates in the deep forest. No backing music.
for peak,side,level in [(8,-1,1),(19,1,.78)]:
    x = grain(7.5)
    for i in range(6):
        phase = np.cumsum((80+2.21*i)*(1+.07*np.tanh((x-2.5)*1.7)))*tau/rate
        swell = soft((x-2.6)/1.15)*(1-np.exp(-x*2))
        place(level*.0105*swell*np.sin(phase),peak-2.5,side*(i-2.5)*.31)
    for i in range(31):
        a = rng.normal(.06,.44)
        freq = rng.uniform(610,3650)
        y = grain(1.8)
        env = np.exp(-y*rng.uniform(4,11))*(1-np.exp(-y*100))
        glint = np.sin(tau*freq*(y+.0002*np.sin(16*y)))
        place(level*.0068*glint*env,peak+a,side*np.tanh(a*1.92))

# Pressure in the canopy changes as the pearl moves through it.
for i in range(7):
    carrier = round(length * (137.25+2.7*i+.07*i*i))
    drift = 2.1*np.sin(3*w+i)+1.3*np.cos(4*w+.8*i)
    envelope = .27+.08*np.sin(w+i)+.15*np.sin(4*w+.74*i)+.28*breath
    place(.006*np.sin(carrier*w+drift)*envelope,pan=(i-3)*.245)
for a,pan in [(1.92,.54),(6.68,-.27),(14.4,-.49),(18.15,.52)]:
    x = grain(4.6)
    for j in range(6):
        env = soft((x-1.75-.07*j)/(.58+.068*j))
        motion = np.cumsum(340-3.61*j+39*np.sin(1.26*x+j*.036))*tau/rate
        place(.0017*env*np.sin(motion),a+.024*j,pan)
# Diffuse stereo reflections, periodic convolution carries tails across the seam.
wet = np.zeros_like(mix)
for c in range(2):
    for seconds,weight in [(.061,.18),(.138,.12),(.274,.079)]:
        wet[c] += weight*np.roll(mix[1-c],int(rate*(seconds+.009*c)))
    ir = band(120,4400)*np.exp(-t*3.3)*(1-np.exp(-t*20))
    ir *= .28/np.linalg.norm(ir)
    wet[c] += np.fft.irfft(np.fft.rfft(mix.mean(axis=0))*np.fft.rfft(ir))
mix += wet
mix -= mix.mean(axis=1,keepdims=True)
mix = np.tanh(mix * (.083/np.sqrt(np.mean(mix**2)))) * .9
with wave.open(sys.argv[1],"wb") as file:
    file.setparams((2,2,rate,n,"NONE","PCM"))
    file.writeframes((32767*mix.T).astype("<i2").tobytes())

# Wind, rain and the diffuse glow of sheet lightning share the exact same
# timeline as the shader. Only the preview accelerates daylight.
folder = Path(sys.argv[1]).parent
def ease(start, end):
    u = np.clip((t-start)/(end-start),0,1)
    return u*u*(3-2*u)

gust = (ease(3,8)-ease(15,22))*(.49+.51*soft((t-7.3)/1.24)
        +.45*soft((t-11.8)/1.44)+.36*soft((t-16.1)/1.04))
rain = (ease(7.1,11.3)-ease(15.7,21))*(.9+.10*np.sin(t*2.24))
light = .89*soft((t-11.8)/.41)+.56*soft((t-15.47)/.59)
profile = np.stack([gust,rain,light],axis=1)[::rate//30]
(folder/"weather.json").write_text(json.dumps(profile.round(6).tolist()))

base = mix.copy()
mix.fill(0)
for side in (-1,1):
    air = np.roll(gust,round(side*.27*rate))
    place(.024*band(69,364)*air,pan=.77*side)
    place(.009*band(330,1760)*air**2,pan=.89*side)
    place(.013*band(520,8700)*rain,pan=.93*side)
    place(.008*band(210,2600)*rain,pan=.56*side)

# Transients patter on thin and thick leaves at different depths.
for i in range(2450):
    at = rng.uniform(7,21)
    x = grain(.041)
    hz = rng.uniform(560,5400)
    level = rain[int(rate*at)] * rng.uniform(.004,.034)
    tap = .56*rng.normal(size=x.size)+np.sin(tau*hz*x*(1+3*x))
    place(level*tap*np.exp(-x*rng.uniform(170,560)),at,rng.uniform(-1,1))

# Distant rolls reach the listener after the glow. Keep energy above 45 Hz
# so the motion travels across small speakers as well as a subwoofer.
for start,side,gain in [(12.61,.66,1),(16.69,-.7,.63)]:
    for delay,hi,level,pan in [(0,270,.039,side),(.22,125,.065,.14),(.72,88,.042,-side)]:
        x=t-start-delay
        body = ease(start+delay,start+delay+.16+delay)*np.exp(-np.maximum(x,0)/1.38)
        roll = body*(.81+.16*np.sin(x*10)+.17*np.cos(x*17.3))
        place(gain*level*roll*band(47,hi),pan=pan)
# Gate the one-shot tail that the stereo delay would wrap to its start.
mix *= ease(1,2)-ease(21,23.8)
assert not mix[:,:rate].any() and not mix[:,-rate//10:].any()
mix = np.tanh(mix*1.62)
# The preview is the same two sources at the same relative levels as Qt.
for name, samples in [('storm',mix),('preview',.68*base+.80*mix)]:
    assert np.max(np.abs(samples)) < 1
    with wave.open(str(folder/(name+".wav")),"wb") as file:
        file.setparams((2,2,rate,n,"NONE","PCM"))
        file.writeframes((32767*samples.T).astype("<i2").tobytes())
