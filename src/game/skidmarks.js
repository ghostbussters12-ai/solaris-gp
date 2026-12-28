import * as THREE from 'three';

/**
 * Pooled rubber skidmark trail decal system.
 * Leaves persistent dark semi-transparent tire marks on the asphalt under heavy braking & drifting.
 */
export class SkidmarkSystem {
  constructor(scene, maxMarks = 420) {
    this.max = maxMarks;
    this.cursor = 0;

    const geo = new THREE.PlaneGeometry(0.46, 1.35);
    geo.rotateX(-Math.PI / 2);

    const mat = new THREE.MeshBasicMaterial({
      color: 0x0b0d12,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });

    this.mesh = new THREE.InstancedMesh(geo, mat, maxMarks);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;

    const dummy = new THREE.Object3D();
    dummy.position.set(0, -999, 0);
    dummy.scale.set(0, 0, 0);
    dummy.updateMatrix();
    for (let i = 0; i < maxMarks; i++) {
      this.mesh.setMatrixAt(i, dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    scene.add(this.mesh);
    this._dummy = dummy;
  }

  stamp(x, y, z, yaw, pitch = 0, bank = 0, scaleLen = 1.0) {
    const d = this._dummy;
    d.position.set(x, y + 0.058, z);
    d.rotation.order = 'YXZ';
    d.rotation.set(pitch, yaw, bank);
    d.scale.set(1, 1, scaleLen);
    d.updateMatrix();
    this.mesh.setMatrixAt(this.cursor, d.matrix);
    this.cursor = (this.cursor + 1) % this.max;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
