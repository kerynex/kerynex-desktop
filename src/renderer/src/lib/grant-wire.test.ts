import { fromBinary } from '@bufbuild/protobuf'
import { expect, it } from 'vitest'
import { GrantAgentAccessResponseSchema } from '@gen/api/v1/safety_service_pb'
import { ErrorDetailSchema } from '@gen/shared/v1/error_codes_pb'

const wire = (hex: string) => Uint8Array.from(hex.match(/../g)!, (byte) => parseInt(byte, 16))

it('decodes the protocol grant and both consent errors without losing IDs', () => {
  const { grant } = fromBinary(
    GrantAgentAccessResponseSchema,
    wire('0a22084d102a181b20818080808080801028ffffffffffffffff7f30013880f0cc86a637')
  )
  expect(grant).toMatchObject({
    grantId: 77n,
    ownerId: 42,
    agentId: 27,
    conversationId: 9007199254740993n,
    messageId: 9223372036854775807n,
    includeAttachment: true,
    expiresAt: 1900000000000n
  })
  const denied = fromBinary(ErrorDetailSchema, wire('088f4712124147454e545f4752414e545f44454e494544'))
  const consent = fromBinary(ErrorDetailSchema, wire('089047121b4154544143484d454e545f434f4e53454e545f5245515549524544'))
  expect(denied).toMatchObject({ errorCode: 9103, errorName: 'AGENT_GRANT_DENIED' })
  expect(consent).toMatchObject({ errorCode: 9104, errorName: 'ATTACHMENT_CONSENT_REQUIRED' })
})
