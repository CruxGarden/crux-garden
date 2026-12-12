.pragma library

// Drive all three bearings directly. The outer frame carries the middle
// hinge. The middle frame carries the axle, and the wheel spins around it.
// Never recover a bearing angle from the apparent width of a projected hoop.
function frame(turn, tilt, spin, rotorUp) {
    const a = turn - .61;
    const b = tilt + .61 + Math.PI / 4;
    // Elevate the view so an edge-on outer ring cannot hide both inner rings.
    const elevation = rotorUp ? Math.PI / 6 : .8;
    const up = Qt.vector3d(0, Math.cos(elevation), Math.sin(elevation));
    const forward = Qt.vector3d(0, -up.z, up.y);
    const pivot = Qt.vector3d(Math.cos(a), 0, 0).minus(forward.times(Math.sin(a)));
    const across = pivot.crossProduct(up);
    const s = Math.sin(b), c = Math.cos(b);
    let outer, cage, axle;
    if (rotorUp) {
        // The support moves around the fixed axle in this view. Construct
        // its basis directly so even a pole crossing needs no axis flip.
        axle = up;
        cage = across;
        outer = axle.times(s).plus(cage.times(c));
    } else {
        outer = across;
        axle = up.times(c).plus(outer.times(s));
        cage = outer.times(c).minus(up.times(s));
    }
    const mark = pivot.times(Math.cos(spin)).minus(cage.times(Math.sin(spin)));
    return { outer, pivot, axle, cage, mark };
}
