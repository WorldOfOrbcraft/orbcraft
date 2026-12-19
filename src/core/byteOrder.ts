/** Native typed-array byte order. Atlas files are always little endian. */
export const platformLittleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1
