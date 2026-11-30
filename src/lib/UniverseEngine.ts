import * as THREE from 'three'

type QualityPreset = {
  stars: number
  dust: number
  memoryPoints: number
  diskParticles: number
  pixelRatio: number
}

type QuoteAnchor = {
  id: string
  position: THREE.Vector3
  phase: number
}

const TAU = Math.PI * 2

function seededRandom(seed: number) {
  let value = seed >>> 0
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0
    return value / 4294967296
  }
}

function detectQuality(): QualityPreset {
  const nav = navigator as Navigator & { deviceMemory?: number }
  const memory = nav.deviceMemory ?? 8
  const cores = nav.hardwareConcurrency ?? 8
  const coarse = window.matchMedia('(pointer: coarse)').matches
  const shortEdge = Math.min(window.innerWidth, window.innerHeight)

  if (memory <= 4 || cores <= 4 || (coarse && shortEdge < 700)) {
    return { stars: 3500, dust: 700, memoryPoints: 2200, diskParticles: 520, pixelRatio: 1.25 }
  }

  if (coarse || memory <= 8 || cores <= 8) {
    return { stars: 6500, dust: 1200, memoryPoints: 3800, diskParticles: 820, pixelRatio: 1.55 }
  }

  return { stars: 10500, dust: 2100, memoryPoints: 6200, diskParticles: 1300, pixelRatio: 1.9 }
}

export class UniverseEngine {
  private readonly container: HTMLElement
  private readonly quoteNodes = new Map<string, HTMLElement>()
  private readonly quoteAnchors: QuoteAnchor[]
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(58, 1, 0.1, 420)
  private readonly renderer: THREE.WebGLRenderer
  private readonly clock = new THREE.Clock()
  private readonly pointer = new THREE.Vector2()
  private readonly pointerTarget = new THREE.Vector2()
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  private readonly quality = detectQuality()
  private readonly nebulae: THREE.Mesh[] = []
  private readonly blackHoleGroup = new THREE.Group()
  private readonly diskPlane = new THREE.Group()
  private readonly blackHoleCenter = new THREE.Vector3()
  private blackHoleBaseScale = 1
  private memoryMaterial: THREE.ShaderMaterial | null = null
  private diskMaterial: THREE.ShaderMaterial | null = null
  private haloMaterial: THREE.ShaderMaterial | null = null
  private animationFrame = 0
  private visible = true
  private focusId: string | null = null
  private resizeObserver: ResizeObserver
  private scrollTarget = 0
  private scroll = 0

  constructor(container: HTMLElement, quoteIds: string[]) {
    this.container = container
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      alpha: true,
      powerPreference: 'high-performance',
    })

    this.renderer.setClearColor(0x010208, 1)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.quality.pixelRatio))
    this.renderer.domElement.className = 'universe-canvas'
    this.renderer.domElement.setAttribute('aria-hidden', 'true')
    container.prepend(this.renderer.domElement)

    this.scene.background = new THREE.Color(0x010208)
    this.scene.fog = new THREE.FogExp2(0x02030a, 0.0065)
    this.camera.position.set(0, 0, 12)

    this.quoteAnchors = this.createQuoteAnchors(quoteIds)
    this.buildScene()

    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(container)

    this.onPointerMove = this.onPointerMove.bind(this)
    this.onVisibilityChange = this.onVisibilityChange.bind(this)
    this.onScroll = this.onScroll.bind(this)

    window.addEventListener('pointermove', this.onPointerMove, { passive: true })
    window.addEventListener('scroll', this.onScroll, { passive: true })
    document.addEventListener('visibilitychange', this.onVisibilityChange)

    this.resize()
    this.onScroll()
    this.start()
  }

  registerQuote(id: string, node: HTMLElement | null) {
    if (node) this.quoteNodes.set(id, node)
    else this.quoteNodes.delete(id)
  }

  focusQuote(id: string | null) {
    this.focusId = id
  }

  destroy() {
    cancelAnimationFrame(this.animationFrame)
    this.resizeObserver.disconnect()
    window.removeEventListener('pointermove', this.onPointerMove)
    window.removeEventListener('scroll', this.onScroll)
    document.removeEventListener('visibilitychange', this.onVisibilityChange)

    this.scene.traverse((object) => {
      const renderable = object as THREE.Mesh
      if (renderable.geometry) renderable.geometry.dispose()
      const material = renderable.material as THREE.Material | THREE.Material[] | undefined
      if (Array.isArray(material)) material.forEach((item) => item.dispose())
      else material?.dispose()
    })

    this.renderer.dispose()
    this.renderer.domElement.remove()
  }

  private buildScene() {
    this.createStarLayer(this.quality.stars, 0.075, 0.82, 17)
    this.createStarLayer(Math.floor(this.quality.stars * 0.28), 0.145, 0.64, 83)
    this.createDustLayer(this.quality.dust, 0.22, 211)
    this.createNebula(new THREE.Vector3(-22, 7, -95), 145, 0.16, 0.08)
    this.createNebula(new THREE.Vector3(31, -14, -135), 175, 0.1, 2.45)
    this.createBlackHole()
    this.createHumanMemoryField()
  }

  private createStarLayer(count: number, size: number, opacity: number, seed: number) {
    const random = seededRandom(seed)
    const positions = new Float32Array(count * 3)
    const colors = new Float32Array(count * 3)

    for (let i = 0; i < count; i += 1) {
      const spread = 46 + random() * 58
      positions[i * 3] = (random() - 0.5) * spread * 2.1
      positions[i * 3 + 1] = (random() - 0.5) * spread * 1.25
      positions[i * 3 + 2] = -4 - random() * 250

      const tint = random()
      colors[i * 3] = 0.72 + tint * 0.28
      colors[i * 3 + 1] = 0.78 + tint * 0.2
      colors[i * 3 + 2] = 0.92 + tint * 0.08
    }

    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))

    const material = new THREE.PointsMaterial({
      size,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })

    this.scene.add(new THREE.Points(geometry, material))
  }

  private createDustLayer(count: number, size: number, seed: number) {
    const random = seededRandom(seed)
    const positions = new Float32Array(count * 3)

    for (let i = 0; i < count; i += 1) {
      positions[i * 3] = (random() - 0.5) * 115
      positions[i * 3 + 1] = (random() - 0.5) * 68
      positions[i * 3 + 2] = -18 - random() * 165
    }

    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))

    const material = new THREE.PointsMaterial({
      size,
      color: 0x7d8fb8,
      transparent: true,
      opacity: 0.13,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })

    const points = new THREE.Points(geometry, material)
    points.rotation.z = -0.08
    this.scene.add(points)
  }

  private createNebula(position: THREE.Vector3, size: number, opacity: number, seed: number) {
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uOpacity: { value: opacity },
        uSeed: { value: seed },
        uTime: { value: 0 },
      },
      vertexShader: [
        'varying vec2 vUv;',
        'void main() {',
        '  vUv = uv;',
        '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
        '}',
      ].join('\n'),
      fragmentShader: [
        'varying vec2 vUv;',
        'uniform float uOpacity;',
        'uniform float uSeed;',
        'uniform float uTime;',
        'float hash(vec2 p) {',
        '  return fract(sin(dot(p, vec2(127.1, 311.7)) + uSeed * 31.7) * 43758.5453);',
        '}',
        'float noise(vec2 p) {',
        '  vec2 i = floor(p);',
        '  vec2 f = fract(p);',
        '  f = f * f * (3.0 - 2.0 * f);',
        '  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);',
        '}',
        'float fbm(vec2 p) {',
        '  float value = 0.0;',
        '  float amplitude = 0.5;',
        '  for (int i = 0; i < 5; i++) {',
        '    value += amplitude * noise(p);',
        '    p = p * 2.03 + 17.1;',
        '    amplitude *= 0.5;',
        '  }',
        '  return value;',
        '}',
        'void main() {',
        '  vec2 p = (vUv - 0.5) * vec2(2.2, 1.35);',
        '  float radial = smoothstep(1.05, 0.05, length(p));',
        '  float cloud = fbm(p * 2.4 + vec2(uTime * 0.006, -uTime * 0.004));',
        '  cloud = smoothstep(0.38, 0.82, cloud) * radial;',
        '  vec3 cold = vec3(0.08, 0.14, 0.31);',
        '  vec3 violet = vec3(0.23, 0.08, 0.28);',
        '  vec3 color = mix(cold, violet, smoothstep(-0.6, 0.8, p.x + cloud));',
        '  gl_FragColor = vec4(color, cloud * uOpacity);',
        '}',
      ].join('\n'),
    })

    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size * 0.58), material)
    mesh.position.copy(position)
    mesh.rotation.z = seed * 0.31
    this.nebulae.push(mesh)
    this.scene.add(mesh)
  }

  private createBlackHole() {
    const mobile = window.innerWidth <= 700
    this.blackHoleCenter.set(mobile ? 1.6 : 5.2, mobile ? 0.25 : -0.15, mobile ? -25 : -22)
    this.blackHoleBaseScale = mobile ? 0.72 : 1
    this.blackHoleGroup.position.copy(this.blackHoleCenter)
    this.blackHoleGroup.scale.setScalar(this.blackHoleBaseScale)
    this.blackHoleGroup.rotation.z = mobile ? -0.04 : -0.08

    const halo = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
      },
      vertexShader: [
        'varying vec2 vUv;',
        'void main() {',
        '  vUv = uv;',
        '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
        '}',
      ].join('\n'),
      fragmentShader: [
        'varying vec2 vUv;',
        'uniform float uTime;',
        'void main() {',
        '  vec2 p = vUv - 0.5;',
        '  float r = length(p) * 2.0;',
        '  float pulse = 0.92 + 0.08 * sin(uTime * 0.7);',
        '  float outer = smoothstep(1.0, 0.22, r) * smoothstep(0.18, 0.56, r);',
        '  float inner = exp(-24.0 * abs(r - 0.31));',
        '  vec3 amber = vec3(1.0, 0.58, 0.23);',
        '  vec3 pearl = vec3(1.0, 0.91, 0.72);',
        '  vec3 color = mix(amber, pearl, inner);',
        '  float alpha = (outer * 0.07 + inner * 0.19) * pulse;',
        '  gl_FragColor = vec4(color, alpha);',
        '}',
      ].join('\n'),
    })
    this.haloMaterial = halo
    const haloMesh = new THREE.Mesh(new THREE.PlaneGeometry(27, 27), halo)
    haloMesh.position.z = -0.75
    haloMesh.renderOrder = 1
    this.blackHoleGroup.add(haloMesh)

    this.diskMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
      },
      vertexShader: [
        'varying vec2 vUv;',
        'void main() {',
        '  vUv = uv;',
        '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
        '}',
      ].join('\n'),
      fragmentShader: [
        'varying vec2 vUv;',
        'uniform float uTime;',
        'float hash(vec2 p) { return fract(sin(dot(p, vec2(41.7, 289.3))) * 43758.5453); }',
        'void main() {',
        '  vec2 p = vUv - 0.5;',
        '  float r = length(p) * 2.0;',
        '  float a = atan(p.y, p.x);',
        '  float edgeIn = smoothstep(0.39, 0.46, r);',
        '  float edgeOut = 1.0 - smoothstep(0.93, 1.02, r);',
        '  float envelope = edgeIn * edgeOut;',
        '  float spiral = 0.5 + 0.5 * sin(a * 11.0 - uTime * 1.15 + r * 25.0);',
        '  float fine = 0.5 + 0.5 * sin(a * 29.0 + uTime * 0.52 - r * 48.0);',
        '  float grain = hash(floor((p + 0.5) * 180.0 + uTime * 0.6));',
        '  float innerHeat = 1.0 - smoothstep(0.45, 0.72, r);',
        '  float density = envelope * (0.18 + spiral * 0.58 + fine * 0.17 + grain * 0.08);',
        '  vec3 ember = vec3(0.78, 0.27, 0.08);',
        '  vec3 gold = vec3(1.0, 0.61, 0.22);',
        '  vec3 whiteHot = vec3(1.0, 0.95, 0.78);',
        '  vec3 color = mix(ember, gold, smoothstep(0.55, 0.9, spiral));',
        '  color = mix(color, whiteHot, innerHeat * 0.8);',
        '  float alpha = density * (0.34 + innerHeat * 1.15);',
        '  gl_FragColor = vec4(color, alpha);',
        '}',
      ].join('\n'),
    })

    const disk = new THREE.Mesh(new THREE.RingGeometry(4.25, 10.8, 224, 2), this.diskMaterial)
    disk.renderOrder = 4
    this.diskPlane.rotation.x = mobile ? 1.12 : 1.18
    this.diskPlane.rotation.z = 0.16
    this.diskPlane.add(disk)

    const random = seededRandom(911)
    const diskPositions = new Float32Array(this.quality.diskParticles * 3)
    for (let i = 0; i < this.quality.diskParticles; i += 1) {
      const radius = 4.35 + Math.pow(random(), 1.65) * 6.2
      const angle = random() * TAU
      diskPositions[i * 3] = Math.cos(angle) * radius
      diskPositions[i * 3 + 1] = Math.sin(angle) * radius
      diskPositions[i * 3 + 2] = (random() - 0.5) * 0.2
    }
    const diskGeometry = new THREE.BufferGeometry()
    diskGeometry.setAttribute('position', new THREE.BufferAttribute(diskPositions, 3))
    const diskPointsMaterial = new THREE.PointsMaterial({
      size: mobile ? 0.07 : 0.085,
      color: 0xffc37b,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    const diskPoints = new THREE.Points(diskGeometry, diskPointsMaterial)
    diskPoints.renderOrder = 5
    this.diskPlane.add(diskPoints)
    this.blackHoleGroup.add(this.diskPlane)

    const horizonMaterial = new THREE.MeshBasicMaterial({ color: 0x000000 })
    horizonMaterial.fog = false
    const horizon = new THREE.Mesh(new THREE.SphereGeometry(3.38, 56, 38), horizonMaterial)
    horizon.renderOrder = 10
    this.blackHoleGroup.add(horizon)

    const photonMaterial = new THREE.MeshBasicMaterial({
      color: 0xffd49a,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    photonMaterial.fog = false
    const photonRing = new THREE.Mesh(new THREE.TorusGeometry(3.6, 0.065, 10, 180), photonMaterial)
    photonRing.renderOrder = 12
    this.blackHoleGroup.add(photonRing)

    const lensMaterial = new THREE.MeshBasicMaterial({
      color: 0xffe6bd,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    lensMaterial.fog = false
    const lens = new THREE.Mesh(new THREE.TorusGeometry(4.08, 0.11, 12, 180), lensMaterial)
    lens.scale.y = 0.52
    lens.position.y = 0.48
    lens.position.z = 0.35
    lens.renderOrder = 11
    this.blackHoleGroup.add(lens)

    const lensLower = lens.clone()
    lensLower.scale.y = 0.36
    lensLower.position.y = -0.4
    lensLower.material = lensMaterial.clone()
    ;(lensLower.material as THREE.MeshBasicMaterial).opacity = 0.13
    this.blackHoleGroup.add(lensLower)

    this.scene.add(this.blackHoleGroup)
  }

  private createHumanMemoryField() {
    const count = this.quality.memoryPoints
    const random = seededRandom(2030)
    const mobile = window.innerWidth <= 700
    const faceCenterX = mobile ? -0.9 : -3.6
    const faceCenterY = mobile ? 0.4 : 0.25
    const faceCenterZ = mobile ? -18.5 : -17.5

    const base = new Float32Array(count * 3)
    const scatter = new Float32Array(count * 3)
    const face = new Float32Array(count * 3)
    const ring = new Float32Array(count * 3)
    const seeds = new Float32Array(count)

    for (let i = 0; i < count; i += 1) {
      const seed = random()
      seeds[i] = seed

      const sx = (random() - 0.5) * (mobile ? 20 : 32)
      const sy = (random() - 0.5) * (mobile ? 24 : 20)
      const sz = -13 - random() * 34
      scatter[i * 3] = sx
      scatter[i * 3 + 1] = sy
      scatter[i * 3 + 2] = sz
      base[i * 3] = sx
      base[i * 3 + 1] = sy
      base[i * 3 + 2] = sz

      let fx = 0
      let fy = 0
      let fz = faceCenterZ

      if (i % 31 === 0) {
        const eyeSide = i % 62 === 0 ? -1 : 1
        const angle = random() * TAU
        fx = faceCenterX + eyeSide * 1.05 + Math.cos(angle) * 0.5
        fy = faceCenterY + 0.92 + Math.sin(angle) * 0.16
        fz = faceCenterZ + 1.65
      } else if (i % 43 === 0) {
        const t = random() * 2 - 1
        fx = faceCenterX + t * 1.18
        fy = faceCenterY - 1.18 + (1 - t * t) * 0.18
        fz = faceCenterZ + 1.58
      } else if (i % 53 === 0) {
        const t = random()
        fx = faceCenterX + (random() - 0.5) * 0.12
        fy = faceCenterY + 0.58 - t * 1.15
        fz = faceCenterZ + 1.72 + (1 - t) * 0.55
      } else {
        let localX = 0
        let localY = 0
        let accepted = false
        while (!accepted) {
          localX = (random() - 0.5) * 6.0
          localY = (random() - 0.5) * 8.0
          const ellipse = (localX * localX) / 9.0 + (localY * localY) / 16.0
          const eyeLeft = ((localX + 1.05) * (localX + 1.05)) / 0.48 + ((localY - 0.92) * (localY - 0.92)) / 0.09
          const eyeRight = ((localX - 1.05) * (localX - 1.05)) / 0.48 + ((localY - 0.92) * (localY - 0.92)) / 0.09
          accepted = ellipse <= 1 && eyeLeft > 1 && eyeRight > 1
        }

        const nx = localX / 3.0
        const ny = localY / 4.0
        const faceDepth = Math.max(0, 1 - nx * nx - ny * ny)
        const nose = Math.exp(-(localX * localX * 3.4 + (localY - 0.1) * (localY - 0.1) * 1.25)) * 0.9
        const cheeks =
          Math.exp(-((localX - 1.15) * (localX - 1.15) + (localY + 0.15) * (localY + 0.15)) * 1.2) * 0.28 +
          Math.exp(-((localX + 1.15) * (localX + 1.15) + (localY + 0.15) * (localY + 0.15)) * 1.2) * 0.28

        fx = faceCenterX + localX
        fy = faceCenterY + localY
        fz = faceCenterZ + faceDepth * 1.25 + nose + cheeks
      }

      face[i * 3] = fx
      face[i * 3 + 1] = fy
      face[i * 3 + 2] = fz

      const radius = 3.8 + Math.pow(random(), 1.7) * (mobile ? 5.5 : 8.0)
      const angle = random() * TAU + radius * 0.33
      ring[i * 3] = this.blackHoleCenter.x + Math.cos(angle) * radius
      ring[i * 3 + 1] = this.blackHoleCenter.y + Math.sin(angle) * radius * 0.34
      ring[i * 3 + 2] = this.blackHoleCenter.z + Math.sin(angle * 0.7) * radius * 0.24 + (random() - 0.5) * 1.2
    }

    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(base, 3))
    geometry.setAttribute('aScatter', new THREE.BufferAttribute(scatter, 3))
    geometry.setAttribute('aFace', new THREE.BufferAttribute(face, 3))
    geometry.setAttribute('aRing', new THREE.BufferAttribute(ring, 3))
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1))

    this.memoryMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPointer: { value: new THREE.Vector2() },
        uBlackHole: { value: this.blackHoleCenter.clone() },
        uReducedMotion: { value: this.reducedMotion ? 1 : 0 },
      },
      vertexShader: [
        'attribute vec3 aScatter;',
        'attribute vec3 aFace;',
        'attribute vec3 aRing;',
        'attribute float aSeed;',
        'uniform float uTime;',
        'uniform vec2 uPointer;',
        'uniform vec3 uBlackHole;',
        'uniform float uReducedMotion;',
        'varying float vAlpha;',
        'varying float vHeat;',
        'void main() {',
        '  float cycle = uReducedMotion > 0.5 ? 7.0 : mod(uTime, 20.0);',
        '  float faceIn = smoothstep(2.0, 5.3, cycle);',
        '  float swallow = smoothstep(9.5, 14.0, cycle);',
        '  vec3 pos = mix(aScatter, aFace, faceIn);',
        '  pos = mix(pos, aRing, swallow);',
        '  float driftMask = 1.0 - swallow;',
        '  pos.x += sin(uTime * 0.17 + aSeed * 31.0) * 0.16 * driftMask;',
        '  pos.y += cos(uTime * 0.13 + aSeed * 27.0) * 0.11 * driftMask;',
        '  if (cycle > 13.0 && uReducedMotion < 0.5) {',
        '    vec3 delta = pos - uBlackHole;',
        '    float spin = (cycle - 13.0) * 0.42 + aSeed * 0.9;',
        '    float c = cos(spin);',
        '    float s = sin(spin);',
        '    delta.xy = mat2(c, -s, s, c) * delta.xy;',
        '    float collapse = smoothstep(15.0, 19.0, cycle);',
        '    delta *= mix(1.0, 0.23, collapse);',
        '    pos = uBlackHole + delta;',
        '  }',
        '  pos.xy += uPointer * (0.08 + aSeed * 0.09) * (1.0 - swallow * 0.72);',
        '  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);',
        '  gl_Position = projectionMatrix * mvPosition;',
        '  float facePresence = smoothstep(2.0, 6.0, cycle) * (1.0 - smoothstep(9.2, 12.5, cycle));',
        '  vHeat = swallow;',
        '  vAlpha = 0.18 + facePresence * 0.68 + swallow * 0.28;',
        '  if (cycle > 17.4 && uReducedMotion < 0.5) vAlpha *= 1.0 - smoothstep(17.4, 19.8, cycle);',
        '  gl_PointSize = (1.0 + aSeed * 1.65 + facePresence * 0.45) * (54.0 / max(18.0, -mvPosition.z));',
        '}',
      ].join('\n'),
      fragmentShader: [
        'varying float vAlpha;',
        'varying float vHeat;',
        'void main() {',
        '  vec2 p = gl_PointCoord - 0.5;',
        '  float d = length(p);',
        '  if (d > 0.5) discard;',
        '  float core = smoothstep(0.5, 0.0, d);',
        '  vec3 cold = vec3(0.72, 0.82, 1.0);',
        '  vec3 warm = vec3(1.0, 0.58, 0.22);',
        '  vec3 color = mix(cold, warm, smoothstep(0.15, 0.92, vHeat));',
        '  gl_FragColor = vec4(color, core * vAlpha);',
        '}',
      ].join('\n'),
    })

    const points = new THREE.Points(geometry, this.memoryMaterial)
    points.frustumCulled = false
    points.renderOrder = 3
    this.scene.add(points)
  }

  private createQuoteAnchors(ids: string[]): QuoteAnchor[] {
    const random = seededRandom(731)
    return ids.map((id, index) => {
      const ring = index % 12
      const layer = Math.floor(index / 12)
      const angle = index * 2.399963229728653
      const radius = 7.5 + (ring % 5) * 2.6 + layer * 2.2
      const x = Math.sin(angle) * radius + (random() - 0.5) * 5
      const y = Math.cos(angle * 1.31) * (4.2 + (ring % 4) * 1.5) + (random() - 0.5) * 3
      const z = -10 - ring * 7.25 - layer * 4.5
      return { id, position: new THREE.Vector3(x, y, z), phase: random() * TAU }
    })
  }

  private onPointerMove(event: PointerEvent) {
    this.pointerTarget.x = (event.clientX / window.innerWidth - 0.5) * 2
    this.pointerTarget.y = (event.clientY / window.innerHeight - 0.5) * 2
  }

  private onScroll() {
    const height = Math.max(this.container.clientHeight, 1)
    this.scrollTarget = THREE.MathUtils.clamp(window.scrollY / height, 0, 1)
  }

  private onVisibilityChange() {
    this.visible = document.visibilityState === 'visible'
    if (this.visible) {
      this.clock.start()
      this.start()
    } else {
      cancelAnimationFrame(this.animationFrame)
    }
  }

  private resize() {
    const width = Math.max(this.container.clientWidth, 1)
    const height = Math.max(this.container.clientHeight, 1)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(width, height, false)
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.quality.pixelRatio))
  }

  private start() {
    cancelAnimationFrame(this.animationFrame)
    const tick = () => {
      if (!this.visible) return
      this.renderFrame()
      this.animationFrame = requestAnimationFrame(tick)
    }
    this.animationFrame = requestAnimationFrame(tick)
  }

  private renderFrame() {
    const elapsed = this.clock.getElapsedTime()
    const motion = this.reducedMotion ? 0.15 : 1

    this.pointer.lerp(this.pointerTarget, 0.024)
    this.scroll += (this.scrollTarget - this.scroll) * 0.045

    const focused = this.focusId ? this.quoteAnchors.find((item) => item.id === this.focusId) : null
    const focusX = focused ? THREE.MathUtils.clamp(focused.position.x * 0.075, -1.6, 1.6) : 0
    const focusY = focused ? THREE.MathUtils.clamp(focused.position.y * 0.075, -0.9, 0.9) : 0

    this.camera.position.x += ((this.pointer.x * 1.02 + focusX) * motion - this.camera.position.x) * 0.025
    this.camera.position.y += ((-this.pointer.y * 0.64 + focusY) * motion - this.camera.position.y) * 0.025
    this.camera.position.z = 12 - this.scroll * 2.9 + Math.sin(elapsed * 0.12) * 0.24 * motion
    this.camera.rotation.z = Math.sin(elapsed * 0.075) * 0.0025 * motion
    this.camera.lookAt(0, 0, -58)

    this.nebulae.forEach((mesh, index) => {
      const material = mesh.material as THREE.ShaderMaterial
      material.uniforms.uTime.value = elapsed
      mesh.rotation.z += (index === 0 ? 0.000018 : -0.000013) * motion
    })

    if (this.diskMaterial) this.diskMaterial.uniforms.uTime.value = elapsed
    if (this.haloMaterial) this.haloMaterial.uniforms.uTime.value = elapsed
    if (this.memoryMaterial) {
      this.memoryMaterial.uniforms.uTime.value = elapsed
      this.memoryMaterial.uniforms.uPointer.value.copy(this.pointer)
    }

    const blackHoleScale = this.blackHoleBaseScale * (1 + this.scroll * 0.22)
    this.blackHoleGroup.scale.setScalar(blackHoleScale)
    this.blackHoleGroup.rotation.y += ((this.pointer.x * 0.045 * motion) - this.blackHoleGroup.rotation.y) * 0.025
    this.blackHoleGroup.rotation.x += ((-this.pointer.y * 0.022 * motion) - this.blackHoleGroup.rotation.x) * 0.025
    this.diskPlane.rotation.z += 0.00065 * motion

    this.updateQuotes(elapsed, motion)
    this.renderer.render(this.scene, this.camera)
  }

  private updateQuotes(elapsed: number, motion: number) {
    const width = this.container.clientWidth
    const height = this.container.clientHeight
    const projected = new THREE.Vector3()
    const world = new THREE.Vector3()

    this.quoteAnchors.forEach((anchor) => {
      const node = this.quoteNodes.get(anchor.id)
      if (!node) return

      const driftX = Math.sin(elapsed * 0.11 + anchor.phase) * 0.42 * motion
      const driftY = Math.cos(elapsed * 0.09 + anchor.phase * 1.7) * 0.24 * motion
      world.set(anchor.position.x + driftX, anchor.position.y + driftY, anchor.position.z)
      projected.copy(world).project(this.camera)

      const inFront = projected.z > -1 && projected.z < 1
      const inFrame = Math.abs(projected.x) < 1.18 && Math.abs(projected.y) < 1.18
      if (!inFront || !inFrame) {
        node.style.opacity = '0'
        node.style.pointerEvents = 'none'
        return
      }

      const cameraDistance = this.camera.position.distanceTo(world)
      const depthFade = THREE.MathUtils.smoothstep(115 - cameraDistance, 0, 88)
      const nearFade = THREE.MathUtils.smoothstep(cameraDistance, 8, 24)
      const opacity = Math.max(0, Math.min(1, depthFade * nearFade))
      const isFocused = this.focusId === anchor.id
      const isDimmed = Boolean(this.focusId && !isFocused)
      const scale = THREE.MathUtils.clamp(1.62 - cameraDistance / 110, 0.54, 1.12) * (isFocused ? 1.08 : 1)
      const blur = isFocused ? 0 : THREE.MathUtils.clamp((cameraDistance - 55) / 35, 0, 1.8)
      const x = (projected.x * 0.5 + 0.5) * width
      const y = (-projected.y * 0.5 + 0.5) * height
      const mobile = width <= 620

      const heroBlocked = mobile
        ? y > height * 0.18 && y < height * 0.69 && x > width * 0.08 && x < width * 0.92
        : y > height * 0.18 && y < height * 0.68 && x > width * 0.12 && x < width * 0.88

      const depthPresence = isFocused
        ? 1
        : mobile
          ? cameraDistance < 42 ? 0.26 : cameraDistance < 72 ? 0.11 : 0.04
          : cameraDistance < 42 ? 0.46 : cameraDistance < 72 ? 0.21 : 0.08

      const blockedPresence = heroBlocked && !isFocused ? 0.018 : 1
      const finalOpacity = opacity * depthPresence * blockedPresence * (isDimmed ? 0.08 : 1)

      node.style.transform =
        'translate3d(' + x + 'px, ' + y + 'px, 0) translate(-50%, -50%) scale(' + scale + ')'
      node.style.opacity = String(finalOpacity)
      node.style.filter = 'blur(' + blur + 'px)'
      node.style.zIndex = String(Math.round(1000 - cameraDistance))
      node.style.pointerEvents = isFocused || (finalOpacity > 0.16 && cameraDistance < 68) ? 'auto' : 'none'
      node.dataset.depth = cameraDistance < 42 ? 'near' : cameraDistance < 72 ? 'mid' : 'far'
      node.dataset.focused = String(isFocused)
    })
  }
}
