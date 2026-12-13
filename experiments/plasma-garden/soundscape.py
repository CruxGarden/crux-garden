"""Synthesize a seamless 24 second stereo field. All sounds are original."""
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


# Low air under the valley, passing winds in reeds and fine spray close by.
breath = soft((t-7.7)/1.55)+.78*soft((t-18.75)/1.7)
ripple = np.sin(4*w+.55*np.sin(3*w))
place(.017*band(44,132)*(.78+.13*np.cos(2*w)+.33*breath))
for side in (-1,1):
    wind = .5+.16*np.sin(3*w+side*1.2)+.14*np.cos(7*w+side)+.22*breath
    place(.015*band(100,440)*wind,pan=.89*side)
    place(.006*band(510,2450)*wind*(.91+.14*np.cos(24*w)),pan=.78*side)
    place(.0017*band(1860,8900)*(.92+.24*ripple+.19*np.cos(13*w+side)),pan=.97*side)
    # Waves of wind pass through either side of the canopy.
    for i in range(8):
        a = (3*i+rng.uniform(-.61,.61)+.52*side) % length
        level = soft((((t-a+12)%24)-12)/rng.uniform(.29,.67))
        place(.005*level*band(440,3450),pan=.69*side)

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
