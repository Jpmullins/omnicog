import {
  BoxGeometry, Color, CylinderGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, TorusGeometry,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import type { ObservedAgent } from '../shared/observation.js'
import { makeAgentCharacters } from './agent-characters.js'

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
  const characters = makeAgentCharacters()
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

      if (role === 'coordination') {
        const x = -1.33
        const hub = new Mesh(new CylinderGeometry(.53, .64, .18, 8), silver)
        hub.position.set(x, .64, -.49)
        station.add(hub)
        for (const y of [.84, 1.14, 1.44]) {
          const block = new Mesh(new CylinderGeometry(.32, .49, .22, 8), alloy)
          block.position.set(x, y, -.49)
          const rim = new Mesh(new CylinderGeometry(.33, .37, .042, 8), lit)
          rim.position.set(x, y + .133, -.49)
          station.add(block, rim)
        }
        box(.62, .7, .69, 1.37, .9, -.59, alloy, .06)
        box(.46, .09, .42, 1.37, 1.283, -.59, metal, .04)
        box(.29, .082, .036, 1.37, 1.01, -.241, lit)
      } else if (role === 'verification') {
        box(.83, .58, .7, 1.32, .84, -.46, alloy, .082)
        box(.11, .31, .035, 1.32, .84, -.093, lit)
        const ring = new Mesh(new TorusGeometry(.48, .082, 8, 32), metal)
        ring.position.set(1.32, 1.54, -.46)
        ring.rotation.y = -.19
        const inner = new Mesh(new TorusGeometry(.356, .024, 6, 32), lit)
        inner.position.copy(ring.position)
        inner.rotation.copy(ring.rotation)
        station.add(ring, inner)
      } else if (role === 'operator') {
        for (const x of [-1.36, 1.36]) {
          box(.16, .62, .23, x, .9, -.61, silver, .035)
          box(1.15, .7, .14, x, 1.37, -.63, alloy, .05)
          box(.95, .49, .045, x, 1.37, -.549, metal, .033)
          for (const y of [1.29, 1.44]) box(.68, .024, .03, x - .063, y, -.515, lit)
        }
      } else {
        for (const [x, rack] of [[-1.34, 1.23], [1.34, .82]] as const) {
          box(.83, rack, 1.0, x, .55 + rack / 2, -.52, alloy, .077)
          box(.64, .062, .79, x, .56 + rack, -.52, metal, .029)
          for (let bay = 0; bay < 3; bay++) {
            const y = .66 + bay * (rack - .11) / 3
            box(.62, .093, .037, x, y, -.014, graphite)
            box(.25, .032, .024, x - .13, y, .009, lit)
          }
        }
      }
      const lamp = new Mesh(new RoundedBoxGeometry(1.8, .085, .22, 2, .04), new MeshStandardMaterial({ roughness: .36 }))
      lamp.position.set(0, .595, 1.13)
      const character = characters.create(agent.id, roleColor[role])
      station.add(lamp, character.figure)
      station.userData.agent = agent.id
      return { station, base, lamp, character, color: new Color(roleColor[role]) }
    },
    dispose() {
      for (const { metal, lit } of accents.values()) { metal.dispose(); lit.dispose() }
      for (const material of [alloy, graphite, silver]) material.dispose()
      characters.dispose()
    },
  }
}
