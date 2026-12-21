import { createGuidedDraft } from '@shared/guided-spec'
import type { GuidedDraft } from '@shared/types'

export const NOW = '2026-12-20T12:00:00Z'

/** Only the required answers. */
export function minimalDraft(overrides: Partial<GuidedDraft> = {}): GuidedDraft {
  const draft = createGuidedDraft(NOW)
  return {
    ...draft,
    title: 'Password reset',
    slug: 'password-reset',
    problem: 'Users who forget their password open support tickets and wait up to 2 days.',
    goal: 'Users reset their password alone; reset tickets drop by 80%.',
    scopeIn: ['Reset by e-mail link'],
    stories: [
      {
        id: 's1',
        role: 'registered user',
        want: 'to reset my password by e-mail',
        benefit: 'I regain access without support',
        criteria: [{ id: 'c1', kind: 'when', condition: 'the user requests a reset', behavior: 'send a link valid for 30 minutes' }]
      }
    ],
    phases: [{ id: 'p1', title: '', tasks: [{ id: 't1', text: 'Implement the reset endpoint' }] }],
    ...overrides
  }
}

export function fullDraft(): GuidedDraft {
  return minimalDraft({
    scopeIn: ['Reset by e-mail link', 'Expiring tokens', ' '],
    scopeOut: ['SMS reset'],
    stories: [
      ...minimalDraft().stories,
      {
        id: 's2',
        role: 'security officer',
        want: 'tokens to be single use',
        benefit: 'leaked links are useless.',
        criteria: [
          { id: 'c2', kind: 'if', condition: 'a token was already used', behavior: 'reject it with an error message.' },
          { id: 'c3', kind: 'when', condition: '', behavior: '' }
        ]
      },
      { id: 's3', role: '', want: '', benefit: '', criteria: [{ id: 'c4', kind: 'when', condition: '', behavior: '' }] }
    ],
    nonFunctional: { performance: 'E-mail sent in under 5 s', security: 'Tokens hashed at rest', accessibility: '' },
    components: 'ResetController → TokenService → Mailer',
    interfaces: 'POST /password-reset\nPOST /password-reset/confirm',
    rules: ['Never log tokens'],
    phases: [
      { id: 'p1', title: 'Phase 1 — Backend', tasks: [{ id: 't1', text: 'Token service' }, { id: 't2', text: '' }] },
      { id: 'p2', title: '', tasks: [{ id: 't3', text: 'Tests for AC-1 and AC-2' }] },
      { id: 'p3', title: 'Empty', tasks: [{ id: 't4', text: '  ' }] }
    ]
  })
}
