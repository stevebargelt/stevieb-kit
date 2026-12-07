import { describe, it, expect } from 'vitest'
import { parseRoute, compareVersions, pickAliases, envFor, applyPicks, displayName } from './aliases.js'

describe('parseRoute', () => {
  it('reads family and version from real route ids', () => {
    expect(parseRoute('us.anthropic.claude-sonnet-5-5')).toMatchObject({ family: 'sonnet', version: [5, 5] })
    expect(parseRoute('global.anthropic.claude-haiku-5-5')).toMatchObject({ family: 'haiku', version: [5, 5] })
    expect(parseRoute('us.anthropic.claude-sonnet-5')).toMatchObject({ family: 'sonnet', version: [5] })
    expect(parseRoute('anthropic.claude-fable-5-2')).toMatchObject({ family: 'fable', version: [5, 2] })
  })
  it('ignores date stamps and the v1:0 suffix', () => {
    expect(parseRoute('us.anthropic.claude-sonnet-4-5-20250929-v1:0')?.version).toEqual([4, 5])
    expect(parseRoute('us.anthropic.claude-haiku-4-5-20251001-v1:0')?.version).toEqual([4, 5])
  })
  it('rejects non-Claude and unknown-family ids', () => {
    expect(parseRoute('us.amazon.nova-pro-v1:0')).toBeNull()
    expect(parseRoute('us.anthropic.claude-instant-v1')).toBeNull()
  })
})

describe('compareVersions', () => {
  it('orders numerically, not as text', () => {
    expect(compareVersions([5, 5], [5])).toBeGreaterThan(0)
    expect(compareVersions([4, 10], [4, 9])).toBeGreaterThan(0)
    expect(compareVersions([5], [5, 0])).toBe(0)
  })
})

describe('pickAliases', () => {
  const usable = [
    'us.anthropic.claude-sonnet-5-5',
    'us.anthropic.claude-sonnet-5',
    'us.anthropic.claude-sonnet-4-6',
    'us.anthropic.claude-haiku-5-5',
    'us.anthropic.claude-haiku-4-5-20251001-v1:0',
  ]
  it('picks the highest usable version per family', () => {
    const picks = pickAliases(usable)
    expect(picks.find((p) => p.alias === 'sonnet')).toMatchObject({ routeId: 'us.anthropic.claude-sonnet-5-5', fallback: false })
    expect(picks.find((p) => p.alias === 'haiku')).toMatchObject({ routeId: 'us.anthropic.claude-haiku-5-5', fallback: false })
  })
  it('falls opus and fable back to the best sonnet when their own family is unusable', () => {
    const picks = pickAliases(usable)
    expect(picks.find((p) => p.alias === 'opus')).toMatchObject({ routeId: 'us.anthropic.claude-sonnet-5-5', family: 'sonnet', fallback: true })
    expect(picks.find((p) => p.alias === 'fable')).toMatchObject({ routeId: 'us.anthropic.claude-sonnet-5-5', fallback: true })
  })
  it('uses the real family when it is usable, and fable falls back to opus first', () => {
    const picks = pickAliases([...usable, 'us.anthropic.claude-opus-5-5'])
    expect(picks.find((p) => p.alias === 'opus')).toMatchObject({ routeId: 'us.anthropic.claude-opus-5-5', fallback: false })
    expect(picks.find((p) => p.alias === 'fable')).toMatchObject({ routeId: 'us.anthropic.claude-opus-5-5', fallback: true })
  })
  it('omits an alias with nothing usable and never invents a route', () => {
    expect(pickAliases(['us.anthropic.claude-haiku-5-5']).map((p) => p.alias)).toEqual(['haiku'])
    expect(pickAliases([])).toEqual([])
  })
})

describe('envFor', () => {
  it('writes model and name, and a description only for a fallback', () => {
    const [opus] = pickAliases(['us.anthropic.claude-sonnet-5-5']).filter((p) => p.alias === 'opus')
    expect(envFor(opus)).toEqual({
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'us.anthropic.claude-sonnet-5-5',
      ANTHROPIC_DEFAULT_OPUS_MODEL_NAME: 'Sonnet 5.5',
      ANTHROPIC_DEFAULT_OPUS_MODEL_DESCRIPTION: 'Opus unavailable — using Sonnet 5.5',
    })
    const [sonnet] = pickAliases(['us.anthropic.claude-sonnet-5-5']).filter((p) => p.alias === 'sonnet')
    expect(Object.keys(envFor(sonnet))).toEqual(['ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL_NAME'])
  })
  it('names versions with one dot', () => {
    expect(displayName('sonnet', [5, 5])).toBe('Sonnet 5.5')
    expect(displayName('sonnet', [5])).toBe('Sonnet 5')
  })
})

describe('applyPicks', () => {
  const picks = pickAliases(['us.anthropic.claude-sonnet-5-5', 'us.anthropic.claude-haiku-5-5'])

  it('changes only the alias keys and leaves every other setting untouched', () => {
    const before = {
      model: 'us.anthropic.claude-sonnet-5-5',
      permissions: { allow: ['x'] },
      env: { AWS_PROFILE: 'p', SOME_TOKEN: 'keep-me' },
    }
    const { settings, changes } = applyPicks(before, picks)
    const env = settings.env as Record<string, string>
    expect(env.AWS_PROFILE).toBe('p')
    expect(env.SOME_TOKEN).toBe('keep-me')
    expect(settings.model).toBe(before.model)
    expect(settings.permissions).toEqual(before.permissions)
    expect(env.ANTHROPIC_DEFAULT_OPUS_MODEL).toBe('us.anthropic.claude-sonnet-5-5')
    expect(changes.every((c) => c.key.startsWith('ANTHROPIC_DEFAULT_'))).toBe(true)
    expect(before.env).toEqual({ AWS_PROFILE: 'p', SOME_TOKEN: 'keep-me' }) // input not mutated
  })

  it('reports no changes when settings already match', () => {
    const once = applyPicks({ env: {} }, picks).settings
    expect(applyPicks(once, picks).changes).toEqual([])
  })

  it('creates env when missing and removes a stale description once an alias is no longer a fallback', () => {
    const created = applyPicks({}, picks).settings
    expect((created.env as Record<string, string>).ANTHROPIC_DEFAULT_HAIKU_MODEL).toBe('us.anthropic.claude-haiku-5-5')
    const stale = { env: { ANTHROPIC_DEFAULT_SONNET_MODEL_DESCRIPTION: 'old' } }
    const { settings, changes } = applyPicks(stale, picks)
    expect((settings.env as Record<string, string>).ANTHROPIC_DEFAULT_SONNET_MODEL_DESCRIPTION).toBeUndefined()
    expect(changes.some((c) => c.key === 'ANTHROPIC_DEFAULT_SONNET_MODEL_DESCRIPTION' && c.to === undefined)).toBe(true)
  })

  it('leaves an alias alone when nothing usable was found for it', () => {
    const { settings } = applyPicks({ env: { ANTHROPIC_DEFAULT_HAIKU_MODEL: 'kept' } }, pickAliases(['us.anthropic.claude-sonnet-5-5']))
    expect((settings.env as Record<string, string>).ANTHROPIC_DEFAULT_HAIKU_MODEL).toBe('kept')
  })
})
