.pragma library

// In the support frame the vertical spindle is Y. Prescribe a small cone
// around (Y + Z) / sqrt(2), as for steady, driven precession. Solve both
// bearing angles from that one axle direction. The oblique mounting
// angle lets the viewer see both bearings without a head-on rest.
function frame(precession, spin, cone, mount, rotorUp) {
    const radial = Math.sin(cone);
    const x = radial * Math.cos(precession);
    const y = (Math.cos(cone) - radial * Math.sin(precession)) * Math.SQRT1_2;
    const z = (Math.cos(cone) + radial * Math.sin(precession)) * Math.SQRT1_2;
    const yaw = Math.atan2(x, z) - mount;
    const s = Math.hypot(x, z);
    let outer = Qt.vector3d(Math.sin(yaw), 0, Math.cos(yaw));
    let pivot = Qt.vector3d(outer.z, 0, -outer.x);
    // The inner gimbal can only turn around the carried pivot. Its other
    // diameter is the axle. The wheel spins within its own plane.
    let axle = Qt.vector3d(outer.x * s, y, outer.z * s);
    let cage = Qt.vector3d(outer.x * y, -s, outer.z * y);
    if (rotorUp) {
        // Look down 30 degrees onto a vertical rotor. Rotate the complete
        // frame by the shortest rotation from its axle to camera-space up.
        // For a tangent perpendicular to the axle this reduces to a single
        // projection along the bisector. Rebuild both rings at the same
        // bearing angle so the joints and the rotor phase remain intact.
        const up = Qt.vector3d(0, Math.sqrt(.75), .5);
        const bisector = axle.plus(up);
        pivot = pivot.minus(bisector.times(pivot.dotProduct(up) / (1 + axle.dotProduct(up))));
        axle = up;
        cage = pivot.crossProduct(axle);
        outer = axle.times(s).plus(cage.times(y));
    }
    const mark = pivot.times(Math.cos(spin)).minus(cage.times(Math.sin(spin)));
    return { outer, pivot, axle, cage, mark };
}
