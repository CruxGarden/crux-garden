p="Main.qml"
s=open(p).read().replace('readonly property int storyDuration: statesMovie','''readonly property int timbre: catalog.studio.voices.indexOf(mood.personaVoice)
    property int editionIndex: 0
    property int nextEdition: -1
    readonly property int storyDuration: collectionMovie ? 80 : statesMovie''').replace('readonly property var story: statesMovie','''readonly property var story: collectionMovie ? [[0,"idle"],[4,"listening"],[7,"thinking"],[10,"speaking"],[13,"idle"]] : statesMovie''')
s=s.replace('    function sound(cue) {','''    function applyEdition(i, transition) {
        if (i < 0 || i >= catalog.studio.editions.length) return;
        if (transition && !soul.still && !soul.paused) {
            nextEdition = i;
            return;
        }
        nextEdition = -1;
        editionIndex = i;
        mood = Object.assign({}, mood, catalog.studio.editions[i]);
        if (controlled && !collectionMovie) soul.reset();
        sound(false);
    }
    function pluck(i) {
        if (!soul.still) soul.touch = 1;
        if (!controlled && !muted && !soul.paused) audio.pluck(i);
    }
    function sound(cue) {
        if (controlled) return;''').replace('if (!controlled && !muted)','if (!muted && !soul.paused && !soul.asleep)').replace('cues && cue, false);','cues && cue, timbre, Number(mood.personaSignature), Number(mood.personaResonance));')
s=s.replace('        if (e.state === undefined', '''        if (typeof e.sleep === "boolean") soul.asleep = e.sleep;
        if (typeof e.light === "number") soul.lightInput = Math.min(1,Math.max(0,e.light));
        if (typeof e.phase === "number") soul.sync(e.phase);
        if (Number.isInteger(e.ring) && e.ring>=0 && e.ring<3) pluck(e.ring);
        if (typeof e.edition === "string") applyEdition(catalog.studio.editions.findIndex(item=>item.personaEdition===e.edition),true);
        if (e.state === undefined''')
s=s.replace('            let scene = story[0];','''            const local = collectionMovie ? position % 16 : position;
            if(collectionMovie) {
                const i = Math.floor(position/16);
                if(i !== editionIndex) applyEdition(i,false);
                soul.melt = Math.max(0,1-Math.min(local,16-local)/1.1);
            }
            let scene = story[0];''').replace('item[0] <= position','item[0] <= local').replace('const x = position - scene','const x = local - scene')
s=s.replace('        soul.advance(dt);','''        if (!collectionMovie) {
            soul.melt = soul.still ? 0 : Math.min(1, Math.max(0, soul.melt+(nextEdition>=0?1:-1)*dt*1.7));
            if (nextEdition>=0 && (soul.melt>=1 || soul.still)) applyEdition(nextEdition,false);
        }
        soul.advance(dt);
        if (collectionMovie || !muted) audio.orbit(soul.phases.x,soul.phases.y,soul.phases.z);''')
s=s.replace('        reduced: systemStill','''        reduced: systemStill
        onPausedChanged: win.sound(false)
        onAsleepChanged: win.sound(false)''')
s=s.replace('            property point origin','''            property point origin
            onClicked: mouse => {
                const r = Math.hypot(mouse.x-width/2,mouse.y-height/2)/(Math.min(width,height)*large.viewport.w);
                if (r<=1.1) win.pluck(r<.50?0:r<.85?1:2);
            }''')
s=s.replace('            text: win.caption','''            text: collectionMovie ? win.mood.personaEdition + "   ·   " + win.mood.personaVoice : win.caption
            font.family: win.family(collectionMovie ? win.mood.fontDisplay : win.mood.fontBody)''').replace('font.pixelSize: 17 * Number','font.pixelSize: (collectionMovie ? 24 : 17) * Number')
s=s.replace('        mood = next;', '''        mood = next;
        if (["personaVoice","personaSignature","personaResonance"].includes(k)) sound(false);''').replace('                                win.mood = catalog.mood;', '                                win.mood = catalog.mood; win.sound(false);').replace('                win.mood = data;', '                win.mood = data; win.sound(false);')
open(p,'w').write(s)
p="Presence.qml"
s=open(p).read().replace('    property real daylight: 0','''    property bool asleep: false
    property real lightInput: -1
    property real daylight: 0
    property real ritualTime: 0
    readonly property int temperament: catalog.studio.personalities.indexOf(mood.personaTemperament)
    function sync(seconds){
        if(still || paused || !isFinite(seconds)) return;
        elapsed = (seconds % 32 + 32) % 32;
        const a = elapsed * Math.PI/16;
        phases = {x:a, y:-a, z:a};
    }''')
s=s.replace('        elapsed = 0;','''        elapsed = 0;
        eclipse = sleeping = touch = melt = ritualTime = 0;''')
s=s.replace('        const tempo = Math.max(.12, Math.min(3, Number(mood.motionScale)));','''        sleeping += ((asleep?1:0)-sleeping)*(1-Math.exp(-dt*1.6));
        touch *= Math.exp(-dt*2.8);
        ritualTime += dt;
        if (mood.personaDaylight==="on") {
            const date = new Date();
            const light = lightInput >= 0 ? lightInput : .5-.5*Math.cos((date.getHours()+date.getMinutes()/60)*Math.PI/12);
            daylight += (light-daylight)*(1-Math.exp(-dt*.8));
        } else daylight = 0;
        const ritual = (ritualTime + Number(mood.personaSignature))%97;
        const align = mood.personaRituals==="on" && mode==="idle" ? Math.exp(-Math.pow((ritual-48)/2.6,2)) : 0;
        eclipse += (align-eclipse)*(1-Math.exp(-dt*2.5));
        const tempo = Math.max(.12, Math.min(3, Number(mood.motionScale))) * [1,1.08,.76,1.27,.69][temperament];''')
s=s.replace('            const dest = target[key];','''            let dest = target[key];
            if (key==="incline" && temperament===1) dest += .095*Math.sin(elapsed*Math.PI/8);
            if (key==="roll" && temperament===3) dest += .13*Math.sin(elapsed*Math.PI/4);
            if (key==="roll" && temperament===4) dest -= .09*Math.sin(elapsed*Math.PI/16);''')
s=s.replace('const delta = dt * tempo','const delta = (1-.94*sleeping) * dt * tempo')
open(p,'w').write(s)
