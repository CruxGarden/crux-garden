.pragma library

// In the support frame the vertical spindle is Y. Prescribe a small cone
// around (Y + Z) / sqrt(2), as for steady, driven precession. Solve both
// bearing angles from that one axle direction. The oblique mounting
// angle lets the viewer see both bearings without a head-on rest.
function frame(precession, spin, cone, mount) {
    const radial = Math.sin(cone);
    const x = radial * Math.cos(precession);
    const y = (Math.cos(cone) - radial * Math.sin(precession)) * Math.SQRT1_2;
    const z = (Math.cos(cone) + radial * Math.sin(precession)) * Math.SQRT1_2;
    const yaw = Math.atan2(x, z) - mount;
    const s = Math.hypot(x, z);
    const outer = Qt.vector3d(Math.sin(yaw), 0, Math.cos(yaw));
    const pivot = Qt.vector3d(outer.z, 0, -outer.x);
    // The inner gimbal can only turn around the carried pivot. Its other
    // diameter is the axle. The wheel spins within its own plane.
    const axle = Qt.vector3d(outer.x * s, y, outer.z * s);
    const cage = Qt.vector3d(outer.x * y, -s, outer.z * y);
    const mark = pivot.times(Math.cos(spin)).minus(cage.times(Math.sin(spin)));
    return { outer, pivot, axle, cage, mark };
}
