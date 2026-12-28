import * as THREE from 'three';

/**
 * Pooled 3D rigid-body detachable crash parts (bumper slabs, carbon aero shards,
 * wing endplates, and shattered glass panels) that tumble, bounce, and rest on the tarmac.
 */
export class DebrisSystem {
  constructor(scene, maxParts = 42) {
    this.max = maxParts;
    this.scene = scene;
    this.items = [];
    this.cursor = 0;

    this.geos = [
      new THREE.BoxGeometry(0.68, 0.14, 0.24), // bumper strip
      new THREE.BoxGeometry(0.42, 0.06, 0.36), // carbon diffuser / hood shard
      new THREE.BoxGeometry(0.28, 0.24, 0.05), // wing endplate
      new THREE.BoxGeometry(0.22, 0.04, 0.22), // glass chip
    ];

    for (let i = 0; i < maxParts; i++) {
      const geo = this.geos[i % this.geos.length];
      const isGlass = i % 4 === 3;
      const mat = new THREE.MeshStandardMaterial({
        color: isGlass ? 0xbae6fd : 0x1e293b,
        metalness: isGlass ? 0.2 : 0.45,
        roughness: isGlass ? 0.08 : 0.38,
        transparent: isGlass,
        opacity: isGlass ? 0.72 : 1.0,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.castShadow = true;
      mesh.userData.skipVelocity = true;
      scene.add(mesh);
      this.items.push({
        mesh,
        mat,
        active: false,
        x: 0, y: 0, z: 0,
        vx: 0, vy: 0, vz: 0,
        rx: 0, ry: 0, rz: 0,
        groundY: 0,
        age: 0,
        maxAge: 9.0,
        resting: false,
      });
    }
  }

  emitParts(x, y, z, colorHex = 0xdc1e35, count = 4, groundY = 0, glassOnly = false) {
    for (let i = 0; i < count; i++) {
      const it = this.items[this.cursor];
      this.cursor = (this.cursor + 1) % this.max;
      it.active = true;
      it.resting = false;
      it.age = 0;
      it.groundY = groundY;
      it.x = x + (Math.random() - 0.5) * 0.9;
      it.y = y + 0.35 + Math.random() * 0.45;
      it.z = z + (Math.random() - 0.5) * 0.9;
      const ang = Math.random() * Math.PI * 2;
      const spd = 4.5 + Math.random() * 9.5;
      it.vx = Math.cos(ang) * spd;
      it.vy = 4.2 + Math.random() * 6.5;
      it.vz = Math.sin(ang) * spd;
      it.rx = (Math.random() - 0.5) * 14;
      it.ry = (Math.random() - 0.5) * 14;
      it.rz = (Math.random() - 0.5) * 14;
      it.maxAge = glassOnly ? 4.5 : 10.0;
      it.mesh.visible = true;
      it.mesh.position.set(it.x, it.y, it.z);
      it.mesh.scale.setScalar(glassOnly ? 0.8 + Math.random() * 0.6 : 0.75 + Math.random() * 0.55);
      it.mat.color.setHex(glassOnly ? 0x93c5fd : i % 2 === 0 ? colorHex : 0x1e293b);
    }
  }

  update(dt) {
    for (let i = 0; i < this.max; i++) {
      const it = this.items[i];
      if (!it.active) continue;
      it.age += dt;
      if (it.age > it.maxAge) {
        it.active = false;
        it.mesh.visible = false;
        continue;
      }
      if (!it.resting) {
        it.vy -= 24 * dt;
        it.x += it.vx * dt;
        it.y += it.vy * dt;
        it.z += it.vz * dt;
        it.mesh.rotation.x += it.rx * dt;
        it.mesh.rotation.y += it.ry * dt;
        it.mesh.rotation.z += it.rz * dt;
        if (it.y <= it.groundY + 0.08) {
          it.y = it.groundY + 0.08;
          if (Math.abs(it.vy) > 1.8) {
            it.vy *= -0.34;
            it.vx *= 0.68;
            it.vz *= 0.68;
            it.rx *= 0.55;
            it.ry *= 0.55;
            it.rz *= 0.55;
          } else {
            it.vy = 0;
            it.vx = 0;
            it.vz = 0;
            it.resting = true;
          }
        }
        it.mesh.position.set(it.x, it.y, it.z);
      }
    }
  }

  dispose() {
    for (const g of this.geos) g.dispose();
    for (const it of this.items) it.mat.dispose();
  }
}
