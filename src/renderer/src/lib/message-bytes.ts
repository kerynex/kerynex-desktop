export type MessageBodyBytes = Uint8Array | number[]

export function toMessageBytes(body: MessageBodyBytes): Uint8Array {
  return body instanceof Uint8Array ? body : new Uint8Array(body)
}
