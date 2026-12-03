import { CylinderGeometry, Group, Mesh, MeshStandardMaterial, SphereGeometry, Vector3 } from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

const portraits = [
  { skin: '#e6a77d', hair: '#412925' },
  { skin: '#a86c4d', hair: '#29222f' },
  { skin: '#f0bd96', hair: '#833d28' },
  { skin: '#be805a', hair: '#222e3d' },
  { skin: '#8c543f', hair: '#33201e' },
]

export function makeAgentCharacters() {
  const materials = new Map<string, MeshStandardMaterial>()
  function matte(color: string) {
    let material = materials.get(color)
    if (!material) {
      material = new MeshStandardMaterial({ color, roughness: .82 })
      materials.set(color, material)
    }
    return material
  }

  function create(id: string, color: string) {
    let variation = 0
    for (const letter of id) variation = (Math.imul(31, variation) + letter.codePointAt(0)!) >>> 0
    const portrait = portraits[variation % portraits.length]!
    const skin = matte(portrait.skin)
    const hair = matte(portrait.hair)
    const jacket = matte(color)
    const dark = matte('#24354c')
    const boot = matte('#202939')
    const seam = matte('#d6e5ee')
    const eyes = matte('#22242c')
    const figure = new Group()
    figure.position.set(0, .55, .3)
    figure.rotation.y = -.12

    function oval(parent: Group, material: MeshStandardMaterial, x: number, y: number, z: number,
      width: number, height: number, depth: number, theta = Math.PI) {
      const mesh = new Mesh(new SphereGeometry(1, 16, 12, 0, 2 * Math.PI, 0, theta), material)
      mesh.position.set(x, y, z)
      mesh.scale.set(width, height, depth)
      parent.add(mesh)
      return mesh
    }

    function taper(parent: Group, material: MeshStandardMaterial, x: number, y: number, z: number,
      top: number, bottom: number, height: number, depth = 1) {
      const mesh = new Mesh(new CylinderGeometry(top, bottom, height, 16), material)
      mesh.position.set(x, y, z)
      mesh.scale.z = depth
      parent.add(mesh)
    }

    for (const side of [-1, 1]) {
      const x = .213 * side
      oval(figure, boot, x, .135, .104, .174, .131, .284)
      taper(figure, dark, x, .42, 0, .141, .117, .65, .92)
      taper(figure, dark, x, 1.022, -.014, .174, .136, .635, .95)
      oval(figure, dark, x, .72, 0, .143, .13, .132)
    }
    oval(figure, dark, 0, 1.297, -.012, .383, .278, .23)

    const upper = new Group()
    upper.position.y = 1.43
    figure.add(upper)
    taper(upper, jacket, 0, .335, 0, .432, .323, .715, .65)
    oval(upper, jacket, 0, .645, 0, .43, .199, .268)
    taper(upper, seam, 0, .045, 0, .332, .329, .051, .68)
    taper(upper, skin, 0, .821, .012, .133, .152, .289)
    const badge = new Mesh(new RoundedBoxGeometry(.134, .105, .025, 2, .011), seam)
    badge.position.set(-.192, .566, .234)
    upper.add(badge)

    const head = new Group()
    head.position.set(0, 1.039, .021)
    upper.add(head)
    oval(head, skin, 0, 0, 0, .298, .372, .269)
    oval(head, hair, 0, .042, -.023, .318, .35, .292, [1.32, 1.45, 1.24][variation % 3])
    const swept = oval(head, hair, variation % 2 === 0 ? -.065 : .069, .247, .117, .261, .136, .207)
    swept.rotation.z = variation % 2 === 0 ? -.25 : .3
    if (variation % 3 === 1) oval(head, hair, 0, .22, -.258, .222, .224, .178)
    for (const x of [-.115, .115]) {
      oval(head, skin, x < 0 ? -.294 : .294, -.017, -.007, .067, .099, .055)
      oval(head, eyes, x, -.008, .249, .034, .04, .03)
    }
    oval(head, skin, 0, -.079, .266, .057, .078, .063)
    oval(head, matte('#773f3a'), 0, -.17, .241, .061, .015, .014)

    const arms = [-1, 1].map(side => {
      const shoulder = new Group()
      shoulder.position.set(side * .402, .639, 0)
      upper.add(shoulder)
      oval(shoulder, jacket, 0, -.061, 0, .17, .19, .162)
      taper(shoulder, jacket, 0, -.276, 0, .155, .117, .47)
      const elbow = new Group()
      elbow.position.y = -.50
      shoulder.add(elbow)
      oval(elbow, jacket, 0, -.019, 0, .119, .127, .119)
      taper(elbow, jacket, 0, -.192, 0, .115, .083, .369)
      oval(elbow, seam, 0, -.372, 0, .089, .041, .089)
      const hand = oval(elbow, skin, 0, -.449, .014, .091, .131, .075)
      return { shoulder, elbow, hand, side }
    })

    function reach(amount: number, direction: number, receiving: boolean) {
      figure.rotation.y = -.12 * (1 - amount) + direction * amount
      upper.rotation.x = .10 * amount
      head.rotation.x = -.13 * amount
      for (const { side, shoulder, elbow } of arms) {
        shoulder.rotation.z = side * (.12 + amount * (side > 0 ? .18 : .035))
        shoulder.rotation.x = side > 0 ? -(receiving ? .92 : 1.18) * amount : -.16 * amount
        elbow.rotation.x = side > 0 ? -.15 - (receiving ? .64 : .41) * amount : -.2
      }
    }

    reach(0, 0, false)
    return { figure, reach, handAt(direction: number, receiving: boolean) {
      reach(1, direction, receiving)
      const point = arms[1]!.hand.getWorldPosition(new Vector3())
      reach(0, 0, false)
      return point
    } }
  }

  return { create, dispose: () => { for (const material of materials.values()) material.dispose() } }
}
