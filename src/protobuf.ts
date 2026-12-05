/**
 * A minimal protobuf wire-format reader and writer. It covers just enough of the format
 * to handle Google Authenticator migration payloads (varints and length-delimited fields).
 * @internal
 */

export interface ProtoField {
  field: number;
  wireType: number;
  /** The value of a varint field. */
  varint?: bigint;
  /** The bytes of a length-delimited field. */
  bytes?: Uint8Array;
}

export class ProtoDecodeError extends Error {}

export const readFields = (buf: Uint8Array): ProtoField[] => {
  const fields: ProtoField[] = [];
  let pos = 0;

  const varint = (): bigint => {
    let result = 0n;
    let shift = 0n;
    while (true) {
      if (pos >= buf.length) throw new ProtoDecodeError("Truncated varint");
      // biome-ignore lint/style/noNonNullAssertion: bounds checked above.
      const byte = buf[pos++]!;
      result |= BigInt(byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) return result;
      shift += 7n;
      if (shift > 63n) throw new ProtoDecodeError("Varint too long");
    }
  };

  const skip = (n: number) => {
    if (pos + n > buf.length) throw new ProtoDecodeError("Truncated field");
    pos += n;
  };

  while (pos < buf.length) {
    const tag = varint();
    const field = Number(tag >> 3n);
    const wireType = Number(tag & 7n);
    if (field === 0) throw new ProtoDecodeError("Invalid field number 0");
    switch (wireType) {
      case 0:
        fields.push({ field, wireType, varint: varint() });
        break;
      case 1:
        skip(8);
        break;
      case 2: {
        const length = Number(varint());
        const start = pos;
        skip(length);
        fields.push({ field, wireType, bytes: buf.subarray(start, pos) });
        break;
      }
      case 5:
        skip(4);
        break;
      default:
        throw new ProtoDecodeError(`Unsupported wire type ${wireType}`);
    }
  }
  return fields;
};

const encodeVarint = (value: bigint): number[] => {
  const out: number[] = [];
  let v = BigInt.asUintN(64, value);
  do {
    let byte = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) byte |= 0x80;
    out.push(byte);
  } while (v > 0n);
  return out;
};

export class ProtoWriter {
  readonly #bytes: number[] = [];

  varint(field: number, value: number | bigint): this {
    this.#bytes.push(...encodeVarint(BigInt((field << 3) | 0)), ...encodeVarint(BigInt(value)));
    return this;
  }

  bytes(field: number, value: Uint8Array): this {
    this.#bytes.push(
      ...encodeVarint(BigInt((field << 3) | 2)),
      ...encodeVarint(BigInt(value.length)),
    );
    for (const b of value) this.#bytes.push(b);
    return this;
  }

  string(field: number, value: string): this {
    return this.bytes(field, new TextEncoder().encode(value));
  }

  finish(): Uint8Array {
    return Uint8Array.from(this.#bytes);
  }
}
