import * as THREE from 'three'

type QualityPreset = {
  stars: number
  dust: number
  infall: number
  accretion: number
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
    return { stars: 3000, dust: 650, infall: 2600, accretion: 700, pixelRatio: 1.2 }
  }

  if (coarse || memory <= 8 || cores <= 8) {
    return { stars: 5200, dust: 1000, infall: 4600, accretion: 1100, pixelRatio: 1.5 }
  }

  return { stars: 8200, dust: 1600, infall: 7600, accretion: 1700, pixelRatio: 1.85 }
}

function makeGlowTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  const gradient = ctx.createRadialGradient(128, 128, 0, 128, 128, 128)
  gradient.addColorStop(0, 'rgba(255,244,220,1)')
  gradient.addColorStop(0.12, 'rgba(255,202,122,.95)')
  gradient.addColorStop(0.28, 'rgba(255,126,42,.58)')
  gradient.addColorStop(0.55, 'rgba(255,74,16,.20)')
  gradient.addColorStop(1, 'rgba(255,42,0,0)')

  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 256, 256)
  return new THREE.CanvasTexture(canvas)
}

export class UniverseEngine {
  private readonly container: HTMLElement
  private readonly quoteNodes = new Map<string, HTMLElement>()
  private readonly quoteAnchors: QuoteAnchor[]
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(54, 1, 0.1, 420)
  private readonly renderer: THREE.WebGLRenderer
  private readonly clock = new THREE.Clock()
  private readonly pointer = new THREE.Vector2()
  private readonly pointerTarget = new THREE.Vector2()
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  private readonly quality = detectQuality()
  private readonly nebulae: THREE.Mesh[] = []
  private readonly singularity = new THREE.Group()
  private readonly diskGroup = new THREE.Group()
  private infallMaterial: THREE.ShaderMaterial | null = null
  private accretionMaterial: THREE.ShaderMaterial | null = null
  private lensMaterial: THREE.ShaderMaterial | null = null
  private coreMesh: THREE.Mesh | null = null
  private coreMaterial: THREE.MeshBasicMaterial | null = null
  private edgeMaterial: THREE.MeshBasicMaterial | null = null
  private haloMaterials: THREE.SpriteMaterial[] = []
  private animationFrame = 0
  private visible = true
  private focusId: string | null = null
  private resizeObserver: ResizeObserver
  private scrollTarget = 0
  private scroll = 0
  private intro = 0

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
    this.scene.fog = new THREE.FogExp2(0x010207, 0.0058)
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

    this.haloMaterials.forEach((material) => material.map?.dispose())
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }

  private buildScene() {
    this.createStarLayer(this.quality.stars, 0.07, 0.58, 17)
    this.createStarLayer(Math.floor(this.quality.stars * 0.26), 0.13, 0.48, 83)
    this.createDustLayer(this.quality.dust, 0.19, 211)
    this.createNebula(new THREE.Vector3(-28, 8, -110), 160, 0.11, 0.08)
    this.createNebula(new THREE.Vector3(34, -16, -150), 190, 0.07, 2.45)
    this.createSingularity()
    this.createInfallField()
  }

  private createStarLayer(count: number, size: number, opacity: number, seed: number) {
    const random = seededRandom(seed)
    const positions = new Float32Array(count * 3)
    const colors = new Float32Array(count * 3)

    for (let i = 0; i < count; i += 1) {
      const spread = 48 + random() * 62
      positions[i * 3] = (random() - 0.5) * spread * 2.15
      positions[i * 3 + 1] = (random() - 0.5) * spread * 1.35
      positions[i * 3 + 2] = -4 - random() * 265

      const tint = random()
      colors[i * 3] = 0.67 + tint * 0.24
      colors[i * 3 + 1] = 0.74 + tint * 0.22
      colors[i * 3 + 2] = 0.88 + tint * 0.12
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
      positions[i * 3] = (random() - 0.5) * 128
      positions[i * 3 + 1] = (random() - 0.5) * 78
      positions[i * 3 + 2] = -20 - random() * 180
    }

    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))

    const material = new THREE.PointsMaterial({
      size,
      color: 0x7d8fb8,
      transparent: true,
      opacity: 0.1,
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
        'float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1,311.7)) + uSeed * 31.7) * 43758.5453); }',
        'float noise(vec2 p) {',
        '  vec2 i = floor(p); vec2 f = fract(p);',
        '  f = f * f * (3.0 - 2.0 * f);',
        '  return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);',
        '}',
        'float fbm(vec2 p) {',
        '  float v = 0.0; float a = 0.5;',
        '  for (int i=0; i<5; i++) { v += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; }',
        '  return v;',
        '}',
        'void main() {',
        '  vec2 p = (vUv - 0.5) * vec2(2.2,1.35);',
        '  float radial = smoothstep(1.05,0.05,length(p));',
        '  float cloud = smoothstep(0.4,0.84,fbm(p*2.35+vec2(uTime*.005,-uTime*.003))) * radial;',
        '  vec3 c = mix(vec3(.05,.09,.21),vec3(.18,.05,.22),smoothstep(-.7,.8,p.x+cloud));',
        '  gl_FragColor = vec4(c,cloud*uOpacity);',
        '}',
      ].join('\n'),
    })

    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size * 0.58), material)
    mesh.position.copy(position)
    mesh.rotation.z = seed * 0.31
    this.nebulae.push(mesh)
    this.scene.add(mesh)
  }

  private createSingularity() {
    const mobile = window.innerWidth <= 700
    this.singularity.position.set(mobile ? 0.9 : 4.9, mobile ? -0.1 : 0.15, mobile ? -22 : -20.5)
    this.singularity.scale.setScalar(mobile ? 0.75 : 1)

    const glowTexture = makeGlowTexture()
    if (glowTexture) {
      const layers = [
        { size: 23, opacity: 0.13, color: 0xff5d17 },
        { size: 16, opacity: 0.17, color: 0xff8b2f },
        { size: 10.5, opacity: 0.2, color: 0xffd18a },
      ]

      layers.forEach((layer, index) => {
        const material = new THREE.SpriteMaterial({
          map: glowTexture,
          color: layer.color,
          transparent: true,
          opacity: layer.opacity,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
        this.haloMaterials.push(material)
        const sprite = new THREE.Sprite(material)
        sprite.scale.set(layer.size, layer.size, 1)
        sprite.position.z = -0.9 - index * 0.06
        sprite.renderOrder = 1 + index
        this.singularity.add(sprite)
      })
    }

    this.lensMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uIntro: { value: 0 },
      },
      vertexShader: [
        'varying vec2 vUv;',
        'void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      ].join('\n'),
      fragmentShader: [
        'varying vec2 vUv;',
        'uniform float uTime;',
        'uniform float uIntro;',
        'float band(float x,float c,float w){ return exp(-abs(x-c)/w); }',
        'void main(){',
        '  vec2 p=vUv-.5;',
        '  float r=length(p);',
        '  float a=atan(p.y,p.x);',
        '  float photon=band(r,.162,.012);',
        '  float outer=band(r,.205,.026)*.34;',
        '  float topArc=band(length(vec2(p.x,(p.y-.055)*1.25)),.215,.018)*smoothstep(-.02,.16,p.y);',
        '  float lowArc=band(length(vec2(p.x,(p.y+.055)*1.35)),.208,.02)*smoothstep(-.16,.01,-p.y)*.55;',
        '  float flicker=.88+.12*sin(a*7.0-uTime*1.2);',
        '  float alpha=(photon*.72+outer+topArc*.58+lowArc*.36)*flicker*uIntro;',
        '  vec3 amber=vec3(1.0,.48,.12);',
        '  vec3 whiteHot=vec3(1.0,.91,.7);',
        '  vec3 color=mix(amber,whiteHot,clamp(photon*1.8+topArc*.45,0.,1.));',
        '  gl_FragColor=vec4(color,alpha);',
        '}',
      ].join('\n'),
    })

    const lensPlane = new THREE.Mesh(new THREE.PlaneGeometry(34, 34), this.lensMaterial)
    lensPlane.position.z = -0.55
    lensPlane.renderOrder = 5
    this.singularity.add(lensPlane)

    this.accretionMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uIntro: { value: 0 },
      },
      vertexShader: [
        'varying vec2 vUv;',
        'varying vec3 vPos;',
        'void main(){ vUv=uv; vPos=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      ].join('\n'),
      fragmentShader: [
        'varying vec2 vUv;',
        'uniform float uTime;',
        'uniform float uIntro;',
        'float hash(vec2 p){ return fract(sin(dot(p,vec2(41.7,289.3)))*43758.5453); }',
        'void main(){',
        '  vec2 p=vUv-.5;',
        '  float r=length(p)*2.0;',
        '  float a=atan(p.y,p.x);',
        '  float inner=smoothstep(.35,.43,r);',
        '  float outer=1.0-smoothstep(.95,1.02,r);',
        '  float env=inner*outer;',
        '  float spiral=.5+.5*sin(a*13.0-uTime*1.85+r*31.0);',
        '  float spiral2=.5+.5*sin(a*31.0+uTime*.7-r*66.0);',
        '  float turbulence=.5+.5*sin(a*5.0+sin(a*9.0-uTime*.4)*1.8-r*18.0);',
        '  float hot=1.0-smoothstep(.42,.64,r);',
        '  float density=env*(.10+spiral*.55+spiral2*.18+turbulence*.14);',
        '  float beam=pow(max(0.0,cos(a-.22)),5.0);',
        '  vec3 ember=vec3(.78,.16,.025);',
        '  vec3 gold=vec3(1.0,.48,.08);',
        '  vec3 whiteHot=vec3(1.0,.95,.77);',
        '  vec3 color=mix(ember,gold,spiral);',
        '  color=mix(color,whiteHot,clamp(hot*.9+beam*.25,0.,1.));',
        '  float alpha=density*(.34+hot*1.45+beam*.18)*uIntro;',
        '  gl_FragColor=vec4(color,alpha);',
        '}',
      ].join('\n'),
    })

    const disk = new THREE.Mesh(new THREE.RingGeometry(3.55, 10.7, 256, 4), this.accretionMaterial)
    this.diskGroup.rotation.x = mobile ? 1.17 : 1.22
    this.diskGroup.rotation.z = -0.12
    disk.renderOrder = 7
    this.diskGroup.add(disk)

    const random = seededRandom(911)
    const positions = new Float32Array(this.quality.accretion * 3)
    const colors = new Float32Array(this.quality.accretion * 3)

    for (let i = 0; i < this.quality.accretion; i += 1) {
      const radius = 3.65 + Math.pow(random(), 1.55) * 6.7
      const angle = random() * TAU
      positions[i * 3] = Math.cos(angle) * radius
      positions[i * 3 + 1] = Math.sin(angle) * radius
      positions[i * 3 + 2] = (random() - 0.5) * 0.16

      const heat = 1 - (radius - 3.65) / 6.7
      colors[i * 3] = 1
      colors[i * 3 + 1] = 0.34 + heat * 0.56
      colors[i * 3 + 2] = 0.06 + heat * 0.48
    }

    const particlesGeometry = new THREE.BufferGeometry()
    particlesGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    particlesGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    const particlesMaterial = new THREE.PointsMaterial({
      size: mobile ? 0.075 : 0.095,
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    const particles = new THREE.Points(particlesGeometry, particlesMaterial)
    particles.renderOrder = 8
    this.diskGroup.add(particles)
    this.singularity.add(this.diskGroup)

    this.coreMaterial = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0,
    })
    this.coreMaterial.fog = false
    this.coreMesh = new THREE.Mesh(new THREE.SphereGeometry(3.28, 64, 48), this.coreMaterial)
    this.coreMesh.scale.setScalar(0.18)
    this.coreMesh.renderOrder = 15
    this.singularity.add(this.coreMesh)

    this.edgeMaterial = new THREE.MeshBasicMaterial({
      color: 0xffc36f,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    this.edgeMaterial.fog = false
    const edge = new THREE.Mesh(new THREE.TorusGeometry(3.52, 0.055, 12, 220), this.edgeMaterial)
    edge.renderOrder = 16
    this.singularity.add(edge)

    this.scene.add(this.singularity)
  }

  private createInfallField() {
    const count = this.quality.infall
    const random = seededRandom(2030)

    const geometry = new THREE.BufferGeometry()
    const base = new Float32Array(count * 3)
    const radii = new Float32Array(count)
    const angles = new Float32Array(count)
    const phases = new Float32Array(count)
    const speeds = new Float32Array(count)
    const heights = new Float32Array(count)
    const sizes = new Float32Array(count)
    const planes = new Float32Array(count)

    for (let i = 0; i < count; i += 1) {
      const radius = 8 + Math.pow(random(), 0.65) * 30
      radii[i] = radius
      angles[i] = random() * TAU
      phases[i] = random()
      speeds[i] = 0.18 + random() * 0.48
      heights[i] = (random() - 0.5) * (4 + radius * 0.42)
      sizes[i] = 0.7 + random() * 1.8
      planes[i] = random()
      base[i * 3] = 0
      base[i * 3 + 1] = 0
      base[i * 3 + 2] = 0
    }

    geometry.setAttribute('position', new THREE.BufferAttribute(base, 3))
    geometry.setAttribute('aRadius', new THREE.BufferAttribute(radii, 1))
    geometry.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1))
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1))
    geometry.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1))
    geometry.setAttribute('aHeight', new THREE.BufferAttribute(heights, 1))
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
    geometry.setAttribute('aPlane', new THREE.BufferAttribute(planes, 1))

    this.infallMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uIntro: { value: 0 },
        uPointer: { value: new THREE.Vector2() },
        uReduced: { value: this.reducedMotion ? 1 : 0 },
      },
      vertexShader: [
        'attribute float aRadius;',
        'attribute float aAngle;',
        'attribute float aPhase;',
        'attribute float aSpeed;',
        'attribute float aHeight;',
        'attribute float aSize;',
        'attribute float aPlane;',
        'uniform float uTime;',
        'uniform float uIntro;',
        'uniform vec2 uPointer;',
        'uniform float uReduced;',
        'varying float vHeat;',
        'varying float vAlpha;',
        'void main(){',
        '  float flowTime = uTime * mix(1.0,.18,uReduced);',
        '  float cycle = fract(aPhase + flowTime * aSpeed * .105);',
        '  float plunge = pow(cycle,1.48);',
        '  float radius = mix(aRadius,3.58,plunge);',
        '  float turns = mix(2.4,7.8,clamp((aRadius-8.0)/30.0,0.0,1.0));',
        '  float angle = aAngle + cycle * 6.2831853 * turns + flowTime * .10;',
        '  float flatten = mix(1.0,.22,smoothstep(.18,.82,cycle));',
        '  float y = sin(angle) * radius * mix(.75,.27,aPlane) + aHeight * (1.0-cycle) * flatten;',
        '  float x = cos(angle) * radius;',
        '  float z = sin(angle*.47+aPlane*6.2831) * radius * .14 + (aPlane-.5)*2.8;',
        '  float scatter = (1.0-uIntro) * (4.0 + aRadius*.7);',
        '  x += cos(aAngle*2.3+aPhase*9.0)*scatter;',
        '  y += sin(aAngle*1.7+aPhase*7.0)*scatter*.72;',
        '  z += sin(aPhase*18.0)*scatter*.34;',
        '  x += uPointer.x * (1.0-cycle) * .28;',
        '  y += uPointer.y * (1.0-cycle) * .18;',
        '  vec4 mv = modelViewMatrix * vec4(x,y,z,1.0);',
        '  gl_Position = projectionMatrix * mv;',
        '  vHeat = smoothstep(.44,.98,cycle);',
        '  float appear = smoothstep(0.0,.09,cycle);',
        '  float disappear = 1.0-smoothstep(.90,1.0,cycle);',
        '  vAlpha = appear*disappear*(.12+.78*smoothstep(.04,.82,cycle))*mix(.65,1.0,uIntro);',
        '  gl_PointSize = aSize * mix(1.1,2.25,vHeat) * (58.0/max(18.0,-mv.z));',
        '}',
      ].join('\n'),
      fragmentShader: [
        'varying float vHeat;',
        'varying float vAlpha;',
        'void main(){',
        '  vec2 p=gl_PointCoord-.5;',
        '  float d=length(p);',
        '  if(d>.5) discard;',
        '  float core=smoothstep(.5,.02,d);',
        '  vec3 cold=vec3(.55,.7,1.0);',
        '  vec3 amber=vec3(1.0,.36,.055);',
        '  vec3 hot=vec3(1.0,.95,.76);',
        '  vec3 color=mix(cold,amber,smoothstep(.2,.72,vHeat));',
        '  color=mix(color,hot,smoothstep(.76,1.0,vHeat));',
        '  gl_FragColor=vec4(color,core*vAlpha);',
        '}',
      ].join('\n'),
    })

    const points = new THREE.Points(geometry, this.infallMaterial)
    points.position.copy(this.singularity.position)
    points.scale.copy(this.singularity.scale)
    points.frustumCulled = false
    points.renderOrder = 6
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
    const motion = this.reducedMotion ? 0.16 : 1

    this.pointer.lerp(this.pointerTarget, 0.022)
    this.scroll += (this.scrollTarget - this.scroll) * 0.04
    this.intro = this.reducedMotion ? 1 : THREE.MathUtils.smoothstep(elapsed, 0.65, 4.2)

    const focused = this.focusId ? this.quoteAnchors.find((item) => item.id === this.focusId) : null
    const focusX = focused ? THREE.MathUtils.clamp(focused.position.x * 0.075, -1.6, 1.6) : 0
    const focusY = focused ? THREE.MathUtils.clamp(focused.position.y * 0.075, -0.9, 0.9) : 0

    this.camera.position.x += ((this.pointer.x * 0.82 + focusX) * motion - this.camera.position.x) * 0.024
    this.camera.position.y += ((-this.pointer.y * 0.5 + focusY) * motion - this.camera.position.y) * 0.024
    this.camera.position.z = 12 - this.scroll * 2.0 + Math.sin(elapsed * 0.11) * 0.17 * motion
    this.camera.lookAt(0, 0, -55)

    this.nebulae.forEach((mesh, index) => {
      const material = mesh.material as THREE.ShaderMaterial
      material.uniforms.uTime.value = elapsed
      mesh.rotation.z += (index === 0 ? 0.000012 : -0.000009) * motion
    })

    if (this.infallMaterial) {
      this.infallMaterial.uniforms.uTime.value = elapsed
      this.infallMaterial.uniforms.uIntro.value = this.intro
      this.infallMaterial.uniforms.uPointer.value.copy(this.pointer)
    }

    if (this.accretionMaterial) {
      this.accretionMaterial.uniforms.uTime.value = elapsed
      this.accretionMaterial.uniforms.uIntro.value = this.intro
    }

    if (this.lensMaterial) {
      this.lensMaterial.uniforms.uTime.value = elapsed
      this.lensMaterial.uniforms.uIntro.value = this.intro
    }

    this.haloMaterials.forEach((material, index) => {
      const base = index === 0 ? 0.13 : index === 1 ? 0.17 : 0.2
      material.opacity = base * this.intro * (0.9 + 0.1 * Math.sin(elapsed * (0.55 + index * 0.09)))
    })

    const coreBirth = THREE.MathUtils.smoothstep(this.intro, 0.22, 0.96)
    if (this.coreMesh) {
      this.coreMesh.scale.setScalar(0.18 + coreBirth * 0.82)
    }
    if (this.coreMaterial) {
      this.coreMaterial.opacity = THREE.MathUtils.smoothstep(this.intro, 0.32, 0.78)
    }
    if (this.edgeMaterial) {
      this.edgeMaterial.opacity = 0.5 * THREE.MathUtils.smoothstep(this.intro, 0.48, 1)
    }

    this.singularity.rotation.y += ((this.pointer.x * 0.035 * motion) - this.singularity.rotation.y) * 0.025
    this.singularity.rotation.x += ((-this.pointer.y * 0.016 * motion) - this.singularity.rotation.x) * 0.025
    this.diskGroup.rotation.z += 0.00115 * motion

    const breathe = 1 + Math.sin(elapsed * 0.8) * 0.006 * motion
    const zoom = 1 + this.scroll * 0.12
    const base = window.innerWidth <= 700 ? 0.75 : 1
    this.singularity.scale.setScalar(base * breathe * zoom)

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
        ? y > height * 0.17 && y < height * 0.72 && x > width * 0.07 && x < width * 0.93
        : y > height * 0.16 && y < height * 0.74 && x > width * 0.08 && x < width * 0.93

      const depthPresence = isFocused
        ? 1
        : mobile
          ? cameraDistance < 42 ? 0.18 : cameraDistance < 72 ? 0.075 : 0.028
          : cameraDistance < 42 ? 0.30 : cameraDistance < 72 ? 0.13 : 0.045

      const blockedPresence = heroBlocked && !isFocused ? 0.01 : 1
      const finalOpacity = opacity * depthPresence * blockedPresence * (isDimmed ? 0.06 : 1)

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
