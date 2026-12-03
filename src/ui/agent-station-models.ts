import {
  BoxGeometry, Color, CylinderGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, TorusGeometry,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import type { ObservedAgent } from '../shared/observation.js'

type Role = 'operator' | 'coordination' | 'worker' | 'verification'
const roleColor: Record<Role, string> = {
  operator: '#7dacff', coordination: '#b292ff', worker: '#48dcc6', verification: '#ffc26e',
}

function roleOf(agent: ObservedAgent): Role {
  if (agent.group === 'Operators') return 'operator'
  if (agent.group === 'Coordination') return 'coordination'
  return agent.kind === 'verifier' ? 'verification' : 'worker'
}

export function makeStationModels() {
  const alloy = new MeshStandardMaterial({ color: '#26394e', metalness: .52, roughness: .34 })
  const graphite = new MeshStandardMaterial({ color: '#101a27', metalness: .22, roughness: .48 })
  const silver = new MeshStandardMaterial({ color: '#6b829d', metalness: .56, roughness: .37 })
  const accents = new Map<Role, { metal: MeshStandardMaterial; lit: MeshBasicMaterial }>()
  for (const [role, color] of Object.entries(roleColor) as [Role, string][]) {
    accents.set(role, {
      metal: new MeshStandardMaterial({ color, metalness: .42, roughness: .36, emissive: color, emissiveIntensity: .13 }),
      lit: new MeshBasicMaterial({ color }),
    })
  }

  return {
    create(agent: ObservedAgent) {
      const role = roleOf(agent)
      const { metal, lit } = accents.get(role)!
      const station = new Group()
      const base = new Mesh(new RoundedBoxGeometry(4.5, .28, 3.27, 2, .1), graphite)
      base.position.y = .14
      station.add(base)
      function box(width: number, height: number, depth: number, x: number, y: number, z: number,
        material: MeshStandardMaterial | MeshBasicMaterial = alloy, radius = 0) {
        const geometry = radius ? new RoundedBoxGeometry(width, height, depth, 2, radius) : new BoxGeometry(width, height, depth)
        const mesh = new Mesh(geometry, material)
        mesh.position.set(x, y, z)
        station.add(mesh)
        return mesh
      }
      box(4.1, .3, 2.85, 0, .4, 0, alloy, .12)
      box(3.96, .06, .07, 0, .52, 1.42, lit)
      for (const x of [-1.96, 1.96]) {
        box(.1, .06, 2.7, x, .52, 0, metal)
        box(.32, .11, .32, x, .55, 1.25, silver, .045)
      }

      let height: number
      if (role === 'coordination') {
        const hub = new Mesh(new CylinderGeometry(.94, 1.14, .26, 8), silver)
        hub.position.set(0, .7, -.27)
        station.add(hub)
        for (const y of [.94, 1.39, 1.84, 2.29]) {
          const block = new Mesh(new CylinderGeometry(.51, .76, .29, 8), alloy)
          block.position.set(0, y, -.27)
          const rim = new Mesh(new CylinderGeometry(.55, .58, .07, 8), lit)
          rim.position.set(0, y + .16, -.27)
          station.add(block, rim)
        }
        for (const x of [-1.28, 1.28]) {
          box(.32, 1.22, .48, x, 1.15, -.27, metal, .045)
          box(.1, .83, .025, x, 1.19, -.02, lit)
        }
        height = 2.46
      } else if (role === 'verification') {
        for (const x of [-1.12, 1.12]) {
          box(.64, 1.73, .66, x, 1.38, -.3, alloy, .1)
          box(.11, 1.32, .035, x, 1.42, .04, lit)
          box(.45, .12, .46, x, 2.27, -.3, metal, .045)
        }
        const ring = new Mesh(new TorusGeometry(.69, .105, 8, 32), metal)
        ring.position.set(0, 1.61, -.29)
        const inner = new Mesh(new TorusGeometry(.52, .027, 6, 32), lit)
        inner.position.copy(ring.position)
        station.add(ring, inner)
        height = 2.4
      } else if (role === 'operator') {
        for (const x of [-.71, .71]) {
          box(.17, .58, .22, x, .88, -.52, silver, .04)
          const screen = box(1.32, .78, .14, x, 1.34, -.55, alloy, .055)
          screen.rotation.x = -.24
          const panel = box(1.12, .55, .045, x, 1.34, -.45, metal, .04)
          panel.rotation.x = -.24
          for (const y of [1.25, 1.39]) box(.76, .023, .025, x - .07, y, -.399 + (y - 1.25) * -.24, lit)
        }
        box(2.6, .15, .76, 0, .65, .46, silver, .06)
        for (const z of [.23, .43, .63]) box(2.3, .028, .05, 0, .74, z, graphite)
        height = 1.83
      } else {
        for (const [index, x] of [-1.12, 0, 1.12].entries()) {
          const rack = index === 1 ? 1.65 : 1.28
          box(.83, rack, 1.42, x, .55 + rack / 2, -.34, alloy, .08)
          box(.63, .08, 1.21, x, .56 + rack, -.34, metal, .038)
          for (let bay = 0; bay < 4; bay++) {
            const y = .68 + bay * (rack - .15) / 4
            box(.61, .097, .037, x, y, .378, graphite)
            box(.23, .026, .024, x - .12, y, .401, lit)
          }
        }
        height = 2.33
      }
      const lamp = new Mesh(new RoundedBoxGeometry(1.8, .085, .22, 2, .04), new MeshStandardMaterial({ roughness: .36 }))
      lamp.position.set(0, .595, .99)
      station.add(lamp)
      station.userData.agent = agent.id
      return { station, base, lamp, height, color: new Color(roleColor[role]) }
    },
    dispose() {
      for (const { metal, lit } of accents.values()) { metal.dispose(); lit.dispose() }
      for (const material of [alloy, graphite, silver]) material.dispose()
    },
  }
}
