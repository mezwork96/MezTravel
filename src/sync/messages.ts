import type { Dictionary } from '../i18n'
import { CloudFailure, type CloudError } from './cloud'

const keys: Record<CloudError, keyof Dictionary> = {
  offline: 'cloudOffline',
  wrongLogin: 'cloudWrongLogin',
  emailUsed: 'cloudEmailUsed',
  weakPassword: 'cloudWeakPassword',
  badEmail: 'cloudBadEmail',
  tooMany: 'cloudTooMany',
  signedOut: 'cloudSignedOut',
  noAccess: 'cloudNoAccess',
  conflict: 'cloudConflict',
  tooBig: 'cloudTooBig',
  invalidContent: 'cloudInvalid',
  failed: 'cloudFailed',
}

export const cloudMessage = (t: Dictionary, code: CloudError) => t[keys[code]] as string

export const failureMessage = (t: Dictionary, error: unknown) =>
  cloudMessage(t, error instanceof CloudFailure ? error.code : 'failed')
