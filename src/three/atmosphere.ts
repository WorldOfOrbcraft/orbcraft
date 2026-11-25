import * as THREE from 'three'
/** Visual atmosphere shell; no atmospheric scattering or climate simulation. */
export function createAtmosphere(color = '#70b9ef', thickness = .035): THREE.Mesh {
  const material = new THREE.ShaderMaterial({uniforms: {tint: {value: new THREE.Color(color)}}, transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending,
    vertexShader: `varying vec3 normalView;varying vec3 viewPosition;void main(){vec4 p=modelViewMatrix*vec4(position,1.);normalView=normalize(normalMatrix*normal);viewPosition=-p.xyz;gl_Position=projectionMatrix*p;}`,
    fragmentShader: `uniform vec3 tint;varying vec3 normalView;varying vec3 viewPosition;void main(){float rim=pow(1.-abs(dot(normalize(normalView),normalize(viewPosition))),3.);gl_FragColor=vec4(tint,rim*.55);}`})
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1 + thickness, 64, 32), material)
  mesh.name = 'visual-atmosphere'; return mesh
}
