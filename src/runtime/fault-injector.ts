export type ChaosFaultKind =
  | 'timeout'
  | 'rate_limit_429'
  | 'malicious_sycophant'
  | 'oracle_tamper'
  | 'toctou_drift'

export type ChaosFaultRule = {
  id: string
  roleId: string
  phaseId?: string
  faultKind: ChaosFaultKind
  detail: string
  remainingTriggers?: number
}

export class ChaosFaultInjector {
  private readonly rules: ChaosFaultRule[]

  constructor(initialRules: readonly ChaosFaultRule[] = []) {
    this.rules = initialRules.map(r => ({ ...r }))
  }

  addRule(rule: ChaosFaultRule): void {
    this.rules.push({ ...rule })
  }

  listRules(): ChaosFaultRule[] {
    return this.rules.map(r => ({ ...r }))
  }

  clear(): void {
    this.rules.length = 0
  }

  /**
   * Checks whether a fault should fire for (roleId, phaseId) and decrements remainingTriggers.
   */
  consume(roleId: string, phaseId: string): ChaosFaultRule | undefined {
    for (const rule of this.rules) {
      if (rule.roleId !== roleId && rule.roleId !== '*') continue
      if (rule.phaseId && rule.phaseId !== phaseId) continue
      const remaining = rule.remainingTriggers ?? 1
      if (remaining <= 0) continue
      rule.remainingTriggers = remaining - 1
      return { ...rule }
    }
    return undefined
  }
}
